/**
 * Module Homography 3x3 thuần TypeScript (Zero-Dependency, v3.2):
 * - Tự động phát hiện 4 góc hình tứ giác tờ giấy A4 trên nền bàn tối:
 *   Otsu + Separable 1D MorphClose O(w*h) + Chấm điểm Top-K Component (rectangularity * edgeContrast)
 *   + Andrew's Convex Hull + Max-Area Quad + Tinh chỉnh 4 cạnh Sub-Pixel trên gradient ảnh gốc.
 * - Giải ma trận Homography 3x3 với Hartley Isotropic Normalization + Gaussian Partial Pivoting.
 * - Perspective Warp song tuyến an toàn (chặn tứ giác lõm & w <= 0).
 */

import type { Point2D } from './inkPipeline';

export type QuadCorners = [Point2D, Point2D, Point2D, Point2D];

/** Ma trận Homography 3x3 lưu theo thứ tự từng hàng (row-major), h[8] = 1 */
export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number
];

export interface ImageLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface PaperQuadDetection {
  found: boolean;
  corners: QuadCorners;
  areaRatio: number;
  confidence: number;
  processingMs: number;
  isPortrait: boolean;
}

export interface QuadDetectOptions {
  /** Chiều rộng tối đa lưới phân tích để giữ tốc độ < 15ms */
  maxGridWidth?: number;
  /** Tỷ lệ diện tích tối thiểu của tờ giấy trên khung hình (mặc định 0.12) */
  minAreaRatio?: number;
  /** Tỷ lệ diện tích tối đa (nếu >= 0.96 coi như đã là ảnh phẳng toàn khung) */
  maxAreaRatio?: number;
  /** Độ chênh độ sáng tối thiểu giữa nền bàn và giấy (mặc định 34) */
  minContrast?: number;
  /** Bật tinh chỉnh 4 góc mức sub-pixel trên ảnh gốc (mặc định true) */
  subpixelRefine?: boolean;
}

export function createFullFrameCorners(width: number, height: number): QuadCorners {
  return [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 }
  ];
}

/**
 * Sắp xếp 4 đỉnh tứ giác theo thứ tự chuẩn: [Top-Left, Top-Right, Bottom-Right, Bottom-Left].
 */
export function orderQuadCorners(points: Point2D[]): QuadCorners {
  if (points.length !== 4) {
    throw new Error('orderQuadCorners yêu cầu đúng 4 điểm.');
  }

  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;

  // Sắp xếp theo chiều kim đồng hồ trên hệ tọa độ màn hình (+X sang phải, +Y xuống dưới)
  const cw = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const sum = cw[i].x + cw[i].y;
    if (sum < minSum) {
      minSum = sum;
      tlIdx = i;
    }
  }

  return [
    { ...cw[tlIdx] },
    { ...cw[(tlIdx + 1) % 4] },
    { ...cw[(tlIdx + 2) % 4] },
    { ...cw[(tlIdx + 3) % 4] }
  ];
}

/**
 * Kiểm tra tứ giác có đặt dọc (Portrait) rõ rệt hay không.
 */
export function isPortraitQuad(quad: QuadCorners): boolean {
  const topW = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const botW = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
  const leftH = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
  const rightH = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);
  const avgW = (topW + botW) * 0.5;
  const avgH = (leftH + rightH) * 0.5;
  return avgH > avgW * 1.18;
}

/**
 * Xoay 4 đỉnh tứ giác dọc 90° sang ngang (Landscape).
 * Mặc định xoay 90° CCW ổn định để tránh nhiễu phối cảnh 2px làm đảo lộn 180° trên giấy đặt thẳng;
 * chỉ chọn CW khi tờ giấy nghiêng rõ về phía phải (chênh đỉnh trên > 12% chiều cao).
 */
export function rotateQuadToLandscape(quad: QuadCorners): QuadCorners {
  if (!isPortraitQuad(quad)) return quad;
  const ccw: QuadCorners = [{ ...quad[1] }, { ...quad[2] }, { ...quad[3] }, { ...quad[0] }];
  const cw: QuadCorners = [{ ...quad[3] }, { ...quad[0] }, { ...quad[1] }, { ...quad[2] }];
  const height = Math.max(
    1,
    Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y),
    Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y)
  );
  const ccwTopY = (ccw[0].y + ccw[1].y) * 0.5;
  const cwTopY = (cw[0].y + cw[1].y) * 0.5;
  return cwTopY + height * 0.12 < ccwTopY ? cw : ccw;
}

function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(a[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }

    if (maxAbs < 1e-11) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }

    const pivot = a[col][col];
    for (let c = col; c <= n; c++) {
      a[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      if (Math.abs(factor) < 1e-13) continue;
      for (let c = col; c <= n; c++) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }

  return a.map((row) => row[n]);
}

function multiplyMat3(a: HomographyMatrix, b: HomographyMatrix): HomographyMatrix {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8]
  ];
}

/**
 * Hartley Isotropic Normalization: tịnh tiến tâm về (0,0) và co giãn khoảng cách trung bình về sqrt(2)
 * giúp cải thiện mạnh độ ổn định số học khi giải hệ DLT 8x8.
 */
function hartleyNormalize(pts: QuadCorners): {
  normPts: QuadCorners;
  T: HomographyMatrix;
  Tinv: HomographyMatrix;
} {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= 4;
  my /= 4;

  let distSum = 0;
  for (const p of pts) {
    distSum += Math.hypot(p.x - mx, p.y - my);
  }
  const avgDist = distSum / 4;
  const s = avgDist > 1e-6 ? Math.SQRT2 / avgDist : 1;
  const invS = 1 / s;

  const normPts: QuadCorners = [
    { x: (pts[0].x - mx) * s, y: (pts[0].y - my) * s },
    { x: (pts[1].x - mx) * s, y: (pts[1].y - my) * s },
    { x: (pts[2].x - mx) * s, y: (pts[2].y - my) * s },
    { x: (pts[3].x - mx) * s, y: (pts[3].y - my) * s }
  ];

  const T: HomographyMatrix = [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
  const Tinv: HomographyMatrix = [invS, 0, mx, 0, invS, my, 0, 0, 1];
  return { normPts, T, Tinv };
}

/**
 * Tính ma trận Homography 3x3 ánh xạ từ tứ giác `src` sang tứ giác `dst`
 * (dùng Hartley Normalization + DLT).
 */
export function computeHomography(
  src: QuadCorners,
  dst: QuadCorners
): HomographyMatrix | null {
  const nSrc = hartleyNormalize(src);
  const nDst = hartleyNormalize(dst);

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const x = nSrc.normPts[i].x;
    const y = nSrc.normPts[i].y;
    const u = nDst.normPts[i].x;
    const v = nDst.normPts[i].y;

    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);

    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;

  const Hnorm: HomographyMatrix = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const Hraw = multiplyMat3(nDst.Tinv, multiplyMat3(Hnorm, nSrc.T));
  const scale = Math.abs(Hraw[8]) > 1e-9 ? Hraw[8] : 1;

  return [
    Hraw[0] / scale,
    Hraw[1] / scale,
    Hraw[2] / scale,
    Hraw[3] / scale,
    Hraw[4] / scale,
    Hraw[5] / scale,
    Hraw[6] / scale,
    Hraw[7] / scale,
    Hraw[8] / scale
  ];
}

/**
 * Biến đổi một điểm 2D qua ma trận Homography 3x3.
 */
export function applyHomography(H: HomographyMatrix, p: Point2D): Point2D {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < 1e-9) {
    return { x: p.x, y: p.y };
  }
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w
  };
}

function isConvexQuad(quad: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-4) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

/**
 * Thực hiện Perspective Warp từ 4 góc `srcCorners` trên ảnh nguồn sang ảnh phẳng `dstWidth x dstHeight`
 * sử dụng ánh xạ ngược (Inverse Mapping) + nội suy song tuyến (Bilinear Interpolation).
 */
export function warpPerspectiveImageData(
  src: ImageLike,
  srcCorners: QuadCorners,
  dstWidth: number,
  dstHeight: number,
  options?: { autoRotatePortrait?: boolean; preserveCornerOrder?: boolean }
): ImageLike {
  const dstCorners: QuadCorners = [
    { x: 0, y: 0 },
    { x: dstWidth - 1, y: 0 },
    { x: dstWidth - 1, y: dstHeight - 1 },
    { x: 0, y: dstHeight - 1 }
  ];

  let orderedSrc: QuadCorners = options?.preserveCornerOrder
    ? [{ ...srcCorners[0] }, { ...srcCorners[1] }, { ...srcCorners[2] }, { ...srcCorners[3] }]
    : orderQuadCorners(srcCorners);
  if (
    !options?.preserveCornerOrder &&
    options?.autoRotatePortrait &&
    dstWidth > dstHeight &&
    isPortraitQuad(orderedSrc)
  ) {
    orderedSrc = rotateQuadToLandscape(orderedSrc);
  }
  const Hinv = isConvexQuad(orderedSrc) ? computeHomography(dstCorners, orderedSrc) : null;
  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);

  const srcW = src.width;
  const srcH = src.height;
  const srcData = src.data;

  if (!Hinv) {
    for (let y = 0; y < dstHeight; y++) {
      const sy = Math.min(srcH - 1, Math.floor((y / dstHeight) * srcH));
      for (let x = 0; x < dstWidth; x++) {
        const sx = Math.min(srcW - 1, Math.floor((x / dstWidth) * srcW));
        const sIdx = (sy * srcW + sx) * 4;
        const dIdx = (y * dstWidth + x) * 4;
        out[dIdx] = srcData[sIdx];
        out[dIdx + 1] = srcData[sIdx + 1];
        out[dIdx + 2] = srcData[sIdx + 2];
        out[dIdx + 3] = 255;
      }
    }
    return { data: out, width: dstWidth, height: dstHeight };
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hinv;
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let v = 0; v < dstHeight; v++) {
    const rowBaseU = h1 * v + h2;
    const rowBaseV = h4 * v + h5;
    const rowBaseW = h7 * v + h8;
    const dstRowOffset = v * dstWidth;

    for (let u = 0; u < dstWidth; u++) {
      const w = h6 * u + rowBaseW;
      const dIdx = (dstRowOffset + u) * 4;

      // Chặn w <= 0 (điểm nằm sau đường chân trời phối cảnh gây ảnh đảo ngược)
      if (w <= 1e-6) {
        out[dIdx] = 250;
        out[dIdx + 1] = 249;
        out[dIdx + 2] = 245;
        out[dIdx + 3] = 255;
        continue;
      }

      const sx = (h0 * u + rowBaseU) / w;
      const sy = (h3 * u + rowBaseV) / w;

      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY || !Number.isFinite(sx) || !Number.isFinite(sy)) {
        out[dIdx] = 250;
        out[dIdx + 1] = 249;
        out[dIdx + 2] = 245;
        out[dIdx + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const y1 = y0 < maxY ? y0 + 1 : maxY;
      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      out[dIdx] =
        srcData[i00] * w00 +
        srcData[i10] * w10 +
        srcData[i01] * w01 +
        srcData[i11] * w11;
      out[dIdx + 1] =
        srcData[i00 + 1] * w00 +
        srcData[i10 + 1] * w10 +
        srcData[i01 + 1] * w01 +
        srcData[i11 + 1] * w11;
      out[dIdx + 2] =
        srcData[i00 + 2] * w00 +
        srcData[i10 + 2] * w10 +
        srcData[i01 + 2] * w01 +
        srcData[i11 + 2] * w11;
      out[dIdx + 3] = 255;
    }
  }

  return { data: out, width: dstWidth, height: dstHeight };
}

/**
 * Thuật toán Otsu phân ngưỡng tự động nền bàn tối vs tờ giấy sáng (tính lại contrast trên ngưỡng đã kẹp).
 */
function computeOtsuThreshold(lumaGrid: Uint8Array): {
  threshold: number;
  contrast: number;
} {
  const hist = new Uint32Array(256);
  const total = lumaGrid.length;
  let totalSum = 0;

  for (let i = 0; i < total; i++) {
    const v = lumaGrid[i];
    hist[v]++;
    totalSum += v;
  }

  let wB = 0;
  let sumB = 0;
  let bestVar = -1;
  let bestTStart = 135;
  let bestTEnd = 135;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (totalSum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);

    // Ghi nhận toàn bộ thung lũng plateau để lấy đúng trung điểm giữa bàn và giấy (khắc phục lỗi off-by-one trên bàn gỗ/xám)
    if (betweenVar > bestVar + 1e-6) {
      bestVar = betweenVar;
      bestTStart = t;
      bestTEnd = t;
    } else if (Math.abs(betweenVar - bestVar) <= 1e-6) {
      bestTEnd = t;
    }
  }

  // Lớp tối là <= t, lớp sáng là >= t + 1; trung điểm thung lũng + 1 khớp tuyệt đối với điều kiện lumaGrid[i] >= threshold
  const midThreshold = Math.round((bestTStart + bestTEnd) * 0.5) + 1;
  const threshold = Math.max(50, Math.min(226, midThreshold));

  // Tính lại mean thực tế trên ngưỡng đã kẹp để tránh sai lệch contrast
  let darkCnt = 0;
  let darkSum = 0;
  let brightCnt = 0;
  let brightSum = 0;
  for (let t = 0; t < 256; t++) {
    if (t < threshold) {
      darkCnt += hist[t];
      darkSum += t * hist[t];
    } else {
      brightCnt += hist[t];
      brightSum += t * hist[t];
    }
  }
  const contrast =
    darkCnt > 0 && brightCnt > 0 ? brightSum / brightCnt - darkSum / darkCnt : 0;

  return { threshold, contrast };
}

/**
 * Separable 1D Morphological Dilation / Erosion O(w * h) — nhanh gấp 3–5× so với 2D lồng nhau.
 */
function morphOp1D(
  src: Uint8Array,
  w: number,
  h: number,
  radius: number,
  dilate: boolean
): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);

  // Pass ngang
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    const initEnd = Math.min(w - 1, radius);
    for (let x = 0; x <= initEnd; x++) count += src[row + x];

    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(w - 1, x + radius);
      const winLen = right - left + 1;
      tmp[row + x] = dilate ? (count > 0 ? 1 : 0) : count === winLen ? 1 : 0;

      if (x - radius >= 0) count -= src[row + x - radius];
      if (x + radius + 1 < w) count += src[row + x + radius + 1];
    }
  }

  // Pass dọc
  for (let x = 0; x < w; x++) {
    let count = 0;
    const initEnd = Math.min(h - 1, radius);
    for (let y = 0; y <= initEnd; y++) count += tmp[y * w + x];

    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - radius);
      const bot = Math.min(h - 1, y + radius);
      const winLen = bot - top + 1;
      out[y * w + x] = dilate ? (count > 0 ? 1 : 0) : count === winLen ? 1 : 0;

      if (y - radius >= 0) count -= tmp[(y - radius) * w + x];
      if (y + radius + 1 < h) count += tmp[(y + radius + 1) * w + x];
    }
  }

  return out;
}

function morphClose(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const dilated = morphOp1D(mask, w, h, radius, true);
  return morphOp1D(dilated, w, h, radius, false);
}

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function polygonArea(poly: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

function triangleArea(a: Point2D, b: Point2D, c: Point2D): number {
  return Math.abs(cross2D(a, b, c)) * 0.5;
}

function pruneHullToMaxVertices(hull: Point2D[], maxVertices: number): Point2D[] {
  const pts = [...hull];
  while (pts.length > maxVertices) {
    let minLoss = Infinity;
    let minIdx = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const cur = pts[i];
      const next = pts[(i + 1) % n];
      const loss = triangleArea(prev, cur, next);
      if (loss < minLoss) {
        minLoss = loss;
        minIdx = i;
      }
    }
    pts.splice(minIdx, 1);
  }
  return pts;
}

function findMaxAreaInscribedQuad(hull: Point2D[]): QuadCorners | null {
  if (hull.length < 4) return null;
  const pts = hull.length > 28 ? pruneHullToMaxVertices(hull, 28) : hull;
  const k = pts.length;
  if (k === 4) {
    return orderQuadCorners(pts);
  }

  let bestArea = -1;
  let bestQuad: Point2D[] | null = null;

  for (let i = 0; i < k - 2; i++) {
    for (let m = i + 2; m < k; m++) {
      if (i === 0 && m === k - 1) continue;

      let bestJArea = -1;
      let bestJ = i + 1;
      for (let j = i + 1; j < m; j++) {
        const a = triangleArea(pts[i], pts[j], pts[m]);
        if (a > bestJArea) {
          bestJArea = a;
          bestJ = j;
        }
      }

      let bestLArea = -1;
      let bestL = (m + 1) % k;
      for (let step = 1; step < k - (m - i); step++) {
        const l = (m + step) % k;
        const a = triangleArea(pts[m], pts[l], pts[i]);
        if (a > bestLArea) {
          bestLArea = a;
          bestL = l;
        }
      }

      const total = bestJArea + bestLArea;
      if (total > bestArea) {
        bestArea = total;
        bestQuad = [pts[i], pts[bestJ], pts[m], pts[bestL]];
      }
    }
  }

  return bestQuad ? orderQuadCorners(bestQuad) : null;
}

function validateQuad(
  quad: QuadCorners,
  hullArea: number,
  srcW: number,
  srcH: number
): { valid: boolean; confidence: number } {
  const quadArea = polygonArea(quad);
  const minDim = Math.min(srcW, srcH);

  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    if (Math.hypot(b.x - a.x, b.y - a.y) < minDim * 0.14) {
      return { valid: false, confidence: 0 };
    }
  }

  let sign = 0;
  let anglePenalty = 0;
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4];
    const cur = quad[i];
    const next = quad[(i + 1) % 4];
    const v1x = prev.x - cur.x;
    const v1y = prev.y - cur.y;
    const v2x = next.x - cur.x;
    const v2y = next.y - cur.y;
    const cross = v1x * v2y - v1y * v2x;
    if (Math.abs(cross) < 1e-4) return { valid: false, confidence: 0 };
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return { valid: false, confidence: 0 };

    const dot = v1x * v2x + v1y * v2y;
    const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    const cosA = Math.max(-1, Math.min(1, dot / mag));
    const deg = (Math.acos(cosA) * 180) / Math.PI;
    if (deg < 35 || deg > 145) {
      return { valid: false, confidence: 0 };
    }
    anglePenalty += Math.abs(90 - deg) / 90;
  }

  const quadFitRatio = hullArea > 1 ? Math.min(1, quadArea / hullArea) : 0;
  if (quadFitRatio < 0.78) {
    return { valid: false, confidence: 0 };
  }

  const angleScore = Math.max(0, 1 - anglePenalty / 4);
  const confidence = Math.round((quadFitRatio * 0.7 + angleScore * 0.3) * 100) / 100;
  return { valid: true, confidence };
}

function isNearFullFrame(quad: QuadCorners, srcW: number, srcH: number): boolean {
  const full = createFullFrameCorners(srcW, srcH);
  const tol = Math.max(6, Math.min(srcW, srcH) * 0.028);
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(quad[i].x - full[i].x, quad[i].y - full[i].y) > tol * 1.45) {
      return false;
    }
  }
  return polygonArea(quad) / (srcW * srcH) > 0.91;
}

function sampleLumaAt(src: ImageLike, x: number, y: number): number {
  const ix = Math.max(0, Math.min(src.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(src.height - 1, Math.round(y)));
  const idx = (iy * src.width + ix) * 4;
  return 0.299 * src.data[idx] + 0.587 * src.data[idx + 1] + 0.114 * src.data[idx + 2];
}

interface Line2D {
  a: number;
  b: number;
  c: number; // ax + by + c = 0
}

function fitLineFromPoints(pts: Point2D[]): Line2D | null {
  if (pts.length < 2) return null;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  // Vectơ riêng ứng với trị riêng nhỏ nhất của ma trận hiệp phương sai = pháp tuyến đường thẳng
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  return { a: nx, b: ny, c: -(nx * mx + ny * my) };
}

function intersectLines(l1: Line2D, l2: Line2D): Point2D | null {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (l1.b * l2.c - l2.b * l1.c) / det,
    y: (l2.a * l1.c - l1.a * l2.c) / det
  };
}

/**
 * Tinh chỉnh 4 đỉnh tứ giác ở mức sub-pixel: lấy mẫu thanh pháp tuyến trên ảnh gốc dọc theo 4 cạnh,
 * tìm đỉnh gradient biên giấy (sáng -> tối) rồi giao 4 đường thẳng hồi quy.
 */
function refineQuadSubpixel(src: ImageLike, coarse: QuadCorners): QuadCorners {
  const lines: (Line2D | null)[] = [];
  const searchRadius = Math.max(6, Math.min(12, Math.round(Math.min(src.width, src.height) * 0.03)));
  const grads = new Float32Array(searchRadius * 2 + 1);

  for (let side = 0; side < 4; side++) {
    const p1 = coarse[side];
    const p2 = coarse[(side + 1) % 4];
    const edgeLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (edgeLen < 20) {
      lines.push(null);
      continue;
    }

    const tx = (p2.x - p1.x) / edgeLen;
    const ty = (p2.y - p1.y) / edgeLen;
    const outX = ty;
    const outY = -tx;

    const edgePts: Point2D[] = [];
    const samples = 18;

    for (let s = 1; s < samples; s++) {
      const frac = 0.14 + (0.72 * s) / samples;
      const bx = p1.x + (p2.x - p1.x) * frac;
      const by = p1.y + (p2.y - p1.y) * frac;

      // Ưu tiên đỉnh chuyển sáng->tối nằm gần đường biên thô `coarse` (trọng số giảm theo |t|)
      // để tránh bị hút ngược vào nét mực đen vẽ sát bên trong mép giấy
      let bestScore = 18;
      let bestT = 0;
      let found = false;

      for (let t = -searchRadius; t <= searchRadius; t++) {
        const lIn = sampleLumaAt(src, bx + outX * (t - 1.5), by + outY * (t - 1.5));
        const lOut = sampleLumaAt(src, bx + outX * (t + 1.5), by + outY * (t + 1.5));
        const g = lIn - lOut;
        grads[t + searchRadius] = g;
        const proximityWeight = 1 - (Math.abs(t) / (searchRadius + 1)) * 0.35;
        const outwardBias = t >= -2 ? 1.0 : 0.72;
        const score = g * proximityWeight * outwardBias;
        if (g > 18 && score > bestScore) {
          bestScore = score;
          bestT = t;
          found = true;
        }
      }

      if (!found) continue;

      let subT = bestT;
      const idx = bestT + searchRadius;
      if (idx > 0 && idx < grads.length - 1) {
        const gL = grads[idx - 1];
        const gC = grads[idx];
        const gR = grads[idx + 1];
        const denom = gL - 2 * gC + gR;
        if (Math.abs(denom) > 1e-4) {
          const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (gL - gR)) / denom));
          subT = bestT + delta;
        }
      }

      edgePts.push({
        x: bx + outX * subT,
        y: by + outY * subT
      });
    }

    if (edgePts.length < 6) {
      lines.push(null);
      continue;
    }

    const l0 = fitLineFromPoints(edgePts);
    if (!l0) {
      lines.push(null);
      continue;
    }
    const inliers = edgePts.filter((pt) => Math.abs(l0.a * pt.x + l0.b * pt.y + l0.c) <= 2.5);
    lines.push(inliers.length >= 4 ? fitLineFromPoints(inliers) : l0);
  }

  const refined: Point2D[] = [];
  const maxShift = Math.max(8, Math.min(src.width, src.height) * 0.045);

  for (let i = 0; i < 4; i++) {
    const prevLine = lines[(i + 3) % 4];
    const nextLine = lines[i];
    if (prevLine && nextLine) {
      const inter = intersectLines(prevLine, nextLine);
      if (
        inter &&
        inter.x >= -2 &&
        inter.y >= -2 &&
        inter.x <= src.width + 1 &&
        inter.y <= src.height + 1 &&
        Math.hypot(inter.x - coarse[i].x, inter.y - coarse[i].y) <= maxShift
      ) {
        refined.push({
          x: Math.max(0, Math.min(src.width - 1, inter.x)),
          y: Math.max(0, Math.min(src.height - 1, inter.y))
        });
        continue;
      }
    }
    refined.push({ ...coarse[i] });
  }

  const candidate: QuadCorners = [refined[0], refined[1], refined[2], refined[3]];
  return isConvexQuad(candidate) ? candidate : coarse;
}

/**
 * Đo độ sắc nét biên trung bình của tứ giác trên lưới luma (phân biệt tờ A4 sắc nét với mảng tường mờ).
 */
function measureQuadEdgeContrast(
  lumaGrid: Uint8Array,
  gw: number,
  gh: number,
  quad: QuadCorners,
  scaleX: number,
  scaleY: number
): number {
  let sum = 0;
  let count = 0;
  for (let side = 0; side < 4; side++) {
    const p1 = quad[side];
    const p2 = quad[(side + 1) % 4];
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (len < 10) continue;
    const outX = (p2.y - p1.y) / len;
    const outY = -(p2.x - p1.x) / len;

    for (let s = 1; s <= 8; s++) {
      const f = s / 9;
      const x = p1.x + (p2.x - p1.x) * f;
      const y = p1.y + (p2.y - p1.y) * f;
      const gxIn = Math.max(0, Math.min(gw - 1, Math.round((x - outX * scaleX * 1.6) / scaleX)));
      const gyIn = Math.max(0, Math.min(gh - 1, Math.round((y - outY * scaleY * 1.6) / scaleY)));
      const gxOut = Math.max(0, Math.min(gw - 1, Math.round((x + outX * scaleX * 1.6) / scaleX)));
      const gyOut = Math.max(0, Math.min(gh - 1, Math.round((y + outY * scaleY * 1.6) / scaleY)));
      const diff = lumaGrid[gyIn * gw + gxIn] - lumaGrid[gyOut * gw + gxOut];
      sum += Math.max(0, diff);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Tự động phát hiện 4 góc tờ giấy A4 sáng trên nền bàn tối (Multi-Candidate + Sub-Pixel Refine).
 */
export function detectPaperQuad(
  imageData: ImageLike,
  options?: QuadDetectOptions
): PaperQuadDetection {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const srcW = imageData.width;
  const srcH = imageData.height;
  const fallback = createFullFrameCorners(srcW, srcH);

  const maxGridWidth = options?.maxGridWidth ?? 200;
  const minAreaRatio = options?.minAreaRatio ?? 0.12;
  const maxAreaRatio = options?.maxAreaRatio ?? 0.96;
  const minContrast = options?.minContrast ?? 34;
  const subpixelRefine = options?.subpixelRefine ?? true;

  const gw = Math.min(maxGridWidth, srcW);
  const gh = Math.max(24, Math.round((srcH / srcW) * gw));
  const scaleX = srcW / gw;
  const scaleY = srcH / gh;

  const lumaGrid = new Uint8Array(gw * gh);
  const satGrid = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(srcH - 1, Math.floor((gy + 0.5) * scaleY));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(srcW - 1, Math.floor((gx + 0.5) * scaleX));
      const pIdx = (sy * srcW + sx) * 4;
      const r = imageData.data[pIdx];
      const g = imageData.data[pIdx + 1];
      const b = imageData.data[pIdx + 2];
      const idx = gy * gw + gx;
      lumaGrid[idx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      satGrid[idx] = maxC === 0 ? 0 : (maxC - minC) / maxC;
    }
  }

  const { threshold, contrast } = computeOtsuThreshold(lumaGrid);

  const finish = (
    found: boolean,
    corners: QuadCorners,
    areaRatio: number,
    confidence: number
  ): PaperQuadDetection => {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      found,
      corners,
      areaRatio: Math.round(areaRatio * 1000) / 1000,
      confidence,
      processingMs: Math.round((t1 - t0) * 10) / 10,
      isPortrait: found ? isPortraitQuad(corners) : false
    };
  };

  if (contrast < minContrast) {
    return finish(false, fallback, 1, 0);
  }

  const totalCells = gw * gh;

  const findQuadAtThreshold = (
    thr: number
  ): {
    quad: QuadCorners;
    confidence: number;
    areaRatio: number;
    pixels: number[];
  } | null => {
    const rawMask = new Uint8Array(totalCells);
    for (let i = 0; i < totalCells; i++) {
      // Nới sat < 0.62 để tờ A4 dưới đèn vàng 2700K (sat ~ 0.52) vẫn nhận diện ổn định
      if (lumaGrid[i] >= thr && satGrid[i] < 0.62) {
        rawMask[i] = 1;
      }
    }

    const closedMask = morphClose(rawMask, gw, gh, 2);
    const compIds = new Int32Array(totalCells);
    const queue = new Int32Array(totalCells);
    const candidates: { id: number; pixels: number[] }[] = [];
    let nextCompId = 1;

    for (let i = 0; i < totalCells; i++) {
      if (!closedMask[i] || compIds[i] !== 0) continue;
      const cid = nextCompId++;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      compIds[i] = cid;
      const pixels: number[] = [];

      while (head < tail) {
        const cur = queue[head++];
        pixels.push(cur);
        const x = cur % gw;
        const y = (cur - x) / gw;
        if (x > 0 && compIds[cur - 1] === 0 && closedMask[cur - 1]) {
          compIds[cur - 1] = cid;
          queue[tail++] = cur - 1;
        }
        if (x + 1 < gw && compIds[cur + 1] === 0 && closedMask[cur + 1]) {
          compIds[cur + 1] = cid;
          queue[tail++] = cur + 1;
        }
        if (y > 0 && compIds[cur - gw] === 0 && closedMask[cur - gw]) {
          compIds[cur - gw] = cid;
          queue[tail++] = cur - gw;
        }
        if (y + 1 < gh && compIds[cur + gw] === 0 && closedMask[cur + gw]) {
          compIds[cur + gw] = cid;
          queue[tail++] = cur + gw;
        }
      }

      const ratio = pixels.length / totalCells;
      if (ratio >= minAreaRatio && ratio <= maxAreaRatio) {
        candidates.push({ id: cid, pixels });
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => b.pixels.length - a.pixels.length);
    const topCandidates = candidates.slice(0, 4);

    let best: {
      quad: QuadCorners;
      confidence: number;
      areaRatio: number;
      pixels: number[];
      score: number;
    } | null = null;

    for (const cand of topCandidates) {
      const cid = cand.id;
      const pixels = cand.pixels;
      const boundaryPts: Point2D[] = [];
      for (let p = 0; p < pixels.length; p++) {
        const idx = pixels[p];
        const x = idx % gw;
        const y = (idx - x) / gw;
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === gw - 1 ||
          y === gh - 1 ||
          compIds[idx - 1] !== cid ||
          compIds[idx + 1] !== cid ||
          compIds[idx - gw] !== cid ||
          compIds[idx + gw] !== cid;
        if (isEdge) {
          boundaryPts.push({
            x: Math.min(srcW - 1, Math.max(0, (x + 0.5) * scaleX)),
            y: Math.min(srcH - 1, Math.max(0, (y + 0.5) * scaleY))
          });
        }
      }

      if (boundaryPts.length < 4) continue;
      const hull = convexHull(boundaryPts);
      const hullArea = polygonArea(hull);
      // Chặn khung viền rỗng (vd: lề trắng máy in quanh khung đen) bằng kiểm tra độ đặc solidity >= 0.60
      const solidity = hullArea > 1 ? Math.min(1, (pixels.length * scaleX * scaleY) / hullArea) : 0;
      if (solidity < 0.6) continue;

      const coarseQuad = findMaxAreaInscribedQuad(hull);
      if (!coarseQuad) continue;

      const { valid, confidence } = validateQuad(coarseQuad, hullArea, srcW, srcH);
      if (!valid || isNearFullFrame(coarseQuad, srcW, srcH)) continue;

      const edgeContrast = measureQuadEdgeContrast(lumaGrid, gw, gh, coarseQuad, scaleX, scaleY);
      const areaRatio = pixels.length / totalCells;
      const score =
        confidence *
        solidity *
        Math.sqrt(areaRatio) *
        (0.4 + Math.min(1, edgeContrast / 70));

      if (!best || score > best.score) {
        best = { quad: coarseQuad, confidence, areaRatio, pixels, score };
      }
    }

    return best
      ? {
          quad: best.quad,
          confidence: best.confidence,
          areaRatio: best.areaRatio,
          pixels: best.pixels
        }
      : null;
  };

  let picked = findQuadAtThreshold(threshold);

  // Cảnh 3 chế độ (nền tối + bàn gỗ sáng + giấy A4 trắng): nếu pass 1 gộp bàn gỗ với giấy hoặc fail full-frame,
  // chạy pass Otsu thứ 2 chỉ trên vùng sáng (>= threshold) để tách sắc nét tờ A4 khỏi mặt bàn gỗ.
  let shouldRunBrightSubpass = !picked;
  if (picked && picked.pixels.length > 40) {
    const subHist = new Uint32Array(256);
    for (let i = 0; i < picked.pixels.length; i++) subHist[lumaGrid[picked.pixels[i]]]++;
    let acc = 0;
    let p35 = 0;
    let p95 = 255;
    const t35 = picked.pixels.length * 0.35;
    const t95 = picked.pixels.length * 0.95;
    for (let b = 0; b < 256; b++) {
      acc += subHist[b];
      if (p35 === 0 && acc >= t35) p35 = b;
      if (acc >= t95) {
        p95 = b;
        break;
      }
    }
    if (p95 - p35 >= 42) {
      shouldRunBrightSubpass = true;
    }
  }

  if (shouldRunBrightSubpass) {
    const brightVals: number[] = [];
    for (let i = 0; i < totalCells; i++) {
      if (lumaGrid[i] >= threshold) brightVals.push(lumaGrid[i]);
    }
    if (brightVals.length >= totalCells * 0.2) {
      const subOtsu = computeOtsuThreshold(Uint8Array.from(brightVals));
      if (subOtsu.contrast >= minContrast * 0.85 && subOtsu.threshold > threshold + 12) {
        const refinedPick = findQuadAtThreshold(subOtsu.threshold);
        if (refinedPick) {
          picked = refinedPick;
        }
      }
    }
  }

  if (!picked) {
    return finish(false, fallback, 0, 0);
  }

  const finalQuad = subpixelRefine ? refineQuadSubpixel(imageData, picked.quad) : picked.quad;
  return finish(true, finalQuad, picked.areaRatio, picked.confidence);
}

/**
 * Làm mượt tọa độ 4 góc giữa các khung hình Live-AR:
 * - Tự khớp hoán vị xoay vòng gần `prev` nhất để tránh xoay giật 90° khi giấy nghiêng qua 45°.
 * - Ngưỡng bám nhanh tỷ lệ theo kích thước cạnh tứ giác thay vì cố định pixel.
 */
export function smoothQuadCorners(
  prev: QuadCorners | null,
  next: QuadCorners,
  alpha = 0.35
): QuadCorners {
  const orderedNext = orderQuadCorners(next);
  if (!prev) return orderedNext;

  // Chọn phép xoay vòng của orderedNext khớp gần prev nhất
  let bestRot = orderedNext;
  let bestDistSum = Infinity;
  for (let shift = 0; shift < 4; shift++) {
    let distSum = 0;
    for (let i = 0; i < 4; i++) {
      const p = orderedNext[(i + shift) % 4];
      distSum += Math.hypot(p.x - prev[i].x, p.y - prev[i].y);
    }
    if (distSum < bestDistSum) {
      bestDistSum = distSum;
      bestRot = [
        orderedNext[shift % 4],
        orderedNext[(shift + 1) % 4],
        orderedNext[(shift + 2) % 4],
        orderedNext[(shift + 3) % 4]
      ];
    }
  }

  const avgSide =
    (Math.hypot(prev[1].x - prev[0].x, prev[1].y - prev[0].y) +
      Math.hypot(prev[2].x - prev[1].x, prev[2].y - prev[1].y) +
      Math.hypot(prev[3].x - prev[2].x, prev[3].y - prev[2].y) +
      Math.hypot(prev[0].x - prev[3].x, prev[0].y - prev[3].y)) *
    0.25;
  const jumpThreshold = Math.max(45, avgSide * 0.42);

  let maxJump = 0;
  for (let i = 0; i < 4; i++) {
    maxJump = Math.max(maxJump, Math.hypot(bestRot[i].x - prev[i].x, bestRot[i].y - prev[i].y));
  }
  // Khi tờ giấy chuyển vị trí hoàn toàn, đặt lại thứ tự chuẩn canonical để không giữ hoán vị xoay cũ
  if (maxJump > jumpThreshold) return orderedNext;

  return [
    { x: prev[0].x + (bestRot[0].x - prev[0].x) * alpha, y: prev[0].y + (bestRot[0].y - prev[0].y) * alpha },
    { x: prev[1].x + (bestRot[1].x - prev[1].x) * alpha, y: prev[1].y + (bestRot[1].y - prev[1].y) * alpha },
    { x: prev[2].x + (bestRot[2].x - prev[2].x) * alpha, y: prev[2].y + (bestRot[2].y - prev[2].y) * alpha },
    { x: prev[3].x + (bestRot[3].x - prev[3].x) * alpha, y: prev[3].y + (bestRot[3].y - prev[3].y) * alpha }
  ];
}
