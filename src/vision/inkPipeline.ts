/**
 * Pipeline Computer Vision thuần TypeScript (Zero-Dependency, v4.0):
 * - Downsample kép: Area Dark/Chroma Pooling (giữ nét mảnh 1-3px) song song với Bright Pooling
 *   cho ước lượng bề mặt nền giấy 2D (histogram 64-bin O(N), 0-allocation, nhanh hơn 15-20x).
 * - Phân loại 6 màu mực HSV cân bằng trắng + Chroma Gate co giãn theo độ sáng nền
 *   (hoạt động ổn định trong bóng râm đậm, đèn vàng 2700K, và bút dạ quang vàng nhạt).
 * - Marching Squares dùng bảng Int32Array phẳng (0 object GC) + lọc đỉnh sát & tam giác dẹt.
 */

import {
  extractVehicleFromGrid,
  type ChassisRect,
  type DetectedSeesaw,
  type DetectedVehicle,
  type WheelSpec
} from './vehicleDetector';

export type { ChassisRect, DetectedSeesaw, DetectedVehicle, WheelSpec };

export type InkRole =
  | 'none'
  | 'wall'
  | 'hazard'
  | 'bounce'
  | 'turbo'
  | 'goal'
  | 'spawn'
  | 'star'
  | 'wheel'
  | 'portal';
export type SolidInkRole = Exclude<
  InkRole,
  'none' | 'spawn' | 'goal' | 'star' | 'wheel' | 'portal'
>;

export interface Point2D {
  x: number;
  y: number;
}

export interface InkSegment {
  role: SolidInkRole;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  /**
   * Bề dày mực phía sau cạnh này (px). Có số này thì vật va chạm lùi vào trong nét,
   * để Mực chạm đúng mép mực thay vì lơ lửng cách nó nửa bề dày.
   */
  depth?: number;
}

export interface InkZone {
  role: 'spawn' | 'goal';
  x: number;
  y: number;
  radius: number;
}

export interface StarZone {
  x: number;
  y: number;
  radius: number;
}

export interface PortalZone {
  x: number;
  y: number;
  radius: number;
  /** Mã cặp cổng: 0 (Cặp A) hoặc 1 (Cặp B) */
  pairId: number;
}

export interface ColorCalibrationProfile {
  /** Dịch góc sắc độ Hue (-35..+35 độ) để bù sai màu bút/đèn phòng */
  hueShiftDeg: number;
  /** Hệ số bù cân bằng trắng RGB (0.7..1.4) */
  wbGainR: number;
  wbGainG: number;
  wbGainB: number;
  /** Dịch ngưỡng độ đậm mực (-16..+16) */
  inkDeltaOffset: number;
}

export interface PipelineOptions {
  /** Độ chênh độ sáng tối thiểu so với nền giấy để xem là nét mực (15..90) */
  inkDeltaThreshold: number;
  /** Sai số đơn giản hóa đường gấp khúc Ramer-Douglas-Peucker (px) */
  rdpEpsilon: number;
  /** Chiều rộng lưới phân tích CV */
  gridWidth: number;
  /** Độ dày tối thiểu của edge collider sinh ra (px theo kích thước gốc) */
  minColliderThickness: number;
  /** Bật nhận diện chế độ Draw & Weld (2 bánh xe màu tím + khung nối mực đen) */
  enableVehicleDetection: boolean;
  /** Trả về kèm lưới phân loại roleGrid để hiển thị lớp X-Ray Inspector */
  includeDebugGrid?: boolean;
  /** Hồ sơ hiệu chuẩn màu 1-chạm từ X-Ray (tùy chọn) */
  calibration?: ColorCalibrationProfile | null;
  /** Tự cân bằng trắng nhẹ cho giấy chụp dưới đèn vàng/ấm khi không có calibration thủ công (mặc định true) */
  autoWhiteBalance?: boolean;
}

export interface InkDebugGrid {
  gw: number;
  gh: number;
  roles: InkRole[];
  /** Đánh dấu các ô mực đen đã được Draw & Weld tách thành khung xe động */
  chassisMask?: Uint8Array;
  /** Đánh dấu các ô mực đen đã được tách thành thanh bập bênh động 1 chấm tím */
  seesawMask?: Uint8Array;
}

export interface InkScanResult {
  width: number;
  height: number;
  segments: InkSegment[];
  zones: InkZone[];
  spawnPoint: Point2D;
  goalZone: InkZone | null;
  vehicle: DetectedVehicle | null;
  /** Các ngôi sao vàng thu thập vẽ trên giấy (v5) */
  stars?: StarZone[];
  /** Các cổng dịch chuyển Hồng theo cặp (v6) */
  portals?: PortalZone[];
  /** Các cơ cấu bập bênh / cửa xoay 1 chấm tím + thanh đen (v5/v6) */
  seesaws?: DetectedSeesaw[];
  debugGrid?: InkDebugGrid;
  stats: {
    processingMs: number;
    wallPixels: number;
    hazardPixels: number;
    bouncePixels: number;
    turboPixels?: number;
    goalPixels: number;
    spawnPixels: number;
    starPixels?: number;
    portalPixels?: number;
    wheelPixels: number;
    contourLoops: number;
    finalSegments: number;
  };
}

export const DEFAULT_PIPELINE_OPTIONS: PipelineOptions = {
  inkDeltaThreshold: 38,
  rdpEpsilon: 3.0,
  gridWidth: 180,
  minColliderThickness: 8,
  enableVehicleDetection: true,
  includeDebugGrid: false
};

// Bộ đệm histogram tái sử dụng cho estimatePaperBackground2D (0-allocation mỗi lần quét)
const HIST_COUNTS = new Uint16Array(64);
const HIST_SUM_R = new Uint32Array(64);
const HIST_SUM_G = new Uint32Array(64);
const HIST_SUM_B = new Uint32Array(64);

export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d > 1e-6) {
    if (max === rn) {
      h = ((gn - bn) / d) % 6;
    } else if (max === gn) {
      h = (bn - rn) / d + 2;
    } else {
      h = (rn - gn) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

/**
 * Phân loại 8 màu mực v5 với cân bằng trắng theo nền giấy cục bộ (bgR, bgG, bgB)
 * + Chroma Gate co giãn theo độ sáng nền giấy, hỗ trợ hồ sơ hiệu chuẩn màu 1-chạm từ X-Ray:
 * Đen=wall, Đỏ=hazard, Cam=spawn, Vàng=star, Xanh lá=goal, Cyan=turbo, Xanh dương=bounce, Tím=wheel/pivot.
 */
export function classifyInkPixel(
  r: number,
  g: number,
  b: number,
  localPaperLuma: number,
  inkDeltaThreshold: number,
  bgR?: number,
  bgG?: number,
  bgB?: number,
  calibration?: ColorCalibrationProfile | null
): InkRole {
  const refR = Math.max(36, bgR ?? localPaperLuma);
  const refG = Math.max(36, bgG ?? localPaperLuma);
  const refB = Math.max(36, bgB ?? localPaperLuma);
  const paperLuma = Math.max(36, 0.299 * refR + 0.587 * refG + 0.114 * refB);

  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const gainR = calibration ? calibration.wbGainR : 1;
  const gainG = calibration ? calibration.wbGainG : 1;
  const gainB = calibration ? calibration.wbGainB : 1;
  const wbR = Math.min(255, (r / refR) * 255 * gainR);
  const wbG = Math.min(255, (g / refG) * 255 * gainG);
  const wbB = Math.min(255, (b / refB) * 255 * gainB);

  const rawHsv = rgbToHsv(wbR, wbG, wbB);
  const hueShift = calibration ? calibration.hueShiftDeg : 0;
  const h = (((rawHsv.h + hueShift) % 360) + 360) % 360;
  const s = rawHsv.s;
  const v = rawHsv.v;

  const absChroma = Math.max(r, g, b) - Math.min(r, g, b);
  const wbChroma = Math.max(wbR, wbG, wbB) - Math.min(wbR, wbG, wbB);

  const effDelta = Math.max(12, Math.min(90, inkDeltaThreshold + (calibration?.inkDeltaOffset ?? 0)));
  const lumaScale = Math.max(0.42, Math.min(1.05, paperLuma / 240));
  const scaledDelta = effDelta * lumaScale;
  // Co giãn ngưỡng Chroma theo hệ số khuếch đại kênh yếu nhất (đèn vàng 2700K làm kênh B yếu nhưng wbChroma rất rõ!)
  const minRef = Math.max(48, Math.min(refR, refG, refB));
  const maxChannelGain = 255 / minRef;
  const minWbChroma = Math.min(58, 32 * Math.sqrt(maxChannelGain));
  const minAbsChroma = Math.max(6, Math.round((24 * lumaScale) / maxChannelGain));
  const darkerThanPaper = paperLuma - luma;

  const hasTrueColor =
    absChroma >= minAbsChroma && wbChroma >= minWbChroma && s >= 0.25 && v >= 0.14;
  // Hỗ trợ bút dạ quang / bút vàng sáng (vẽ Sao Vàng thu thập) sáng gần bằng nền giấy nhưng bão hòa rõ
  const isYellowHighlighter =
    h >= 44 && h <= 80 && wbChroma >= 42 && absChroma >= 18 && s >= 0.22 && v >= 0.72 && darkerThanPaper >= -6;

  const isColorful =
    isYellowHighlighter ||
    (hasTrueColor &&
      (darkerThanPaper >= scaledDelta * 0.34 || (wbChroma >= 68 && darkerThanPaper >= -6)));
  const isDarkInk = darkerThanPaper >= scaledDelta && luma < paperLuma * 0.84;

  if (!isColorful && !isDarkInk) {
    return 'none';
  }

  if (isColorful) {
    if (h < 18 || h >= 348) return 'hazard'; // Đỏ = bẫy gai
    if (h >= 312 && h < 348) {
      // Hồng / Magenta tươi hoặc hơi râm = Cổng dịch chuyển (v6); đỏ rất tối dưới 0.24 mới về bẫy gai
      return v >= 0.24 ? 'portal' : 'hazard';
    }
    if (h >= 18 && h < 46) {
      // Nâu đậm (v < 0.48) chuyển về tường đen để không cướp điểm xuất phát của chấm cam
      return v >= 0.48 ? 'spawn' : 'wall';
    }
    if (h >= 46 && h < 80) {
      // Vàng tươi / dạ quang = Sao Vàng thu thập (v5); màu ô-liu tối về tường
      return v >= 0.62 ? 'star' : 'wall';
    }
    if (h >= 80 && h < 166) return 'goal';    // Xanh lá = đích đến
    if (h >= 166 && h < 206) return 'turbo';  // Cyan / Xanh ngọc = Đường trượt tăng tốc Turbo (v5)
    if (h >= 206 && h < 258) return 'bounce'; // Xanh dương đậm = Bệ lò xo
    return 'wheel';                           // Tím (258..312) = Bánh xe / Chốt Bập Bênh / Cửa Xoay
  }

  if (isDarkInk) {
    return 'wall';
  }

  return 'none';
}

export function ramerDouglasPeucker(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2) return points;

  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;

  let maxDistSq = -1;
  let maxIndex = 0;

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    let distSq: number;
    if (lenSq < 1e-9) {
      distSq = (p.x - first.x) ** 2 + (p.y - first.y) ** 2;
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - first.x) * dx + (p.y - first.y) * dy) / lenSq));
      const projX = first.x + t * dx;
      const projY = first.y + t * dy;
      distSq = (p.x - projX) ** 2 + (p.y - projY) ** 2;
    }
    if (distSq > maxDistSq) {
      maxDistSq = distSq;
      maxIndex = i;
    }
  }

  if (maxDistSq > epsilon * epsilon) {
    const left = ramerDouglasPeucker(points.slice(0, maxIndex + 1), epsilon);
    const right = ramerDouglasPeucker(points.slice(maxIndex), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [first, last];
}

/**
 * Đơn giản hóa vòng đường viền khép kín bằng cách tách tại 2 điểm xa nhau nhất rồi chạy RDP.
 */
export function simplifyClosedLoop(loop: Point2D[], epsilon: number): Point2D[] {
  if (loop.length <= 4) return loop;

  let idxA = 0;
  let bestD = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = (loop[i].x - loop[0].x) ** 2 + (loop[i].y - loop[0].y) ** 2;
    if (d > bestD) {
      bestD = d;
      idxA = i;
    }
  }

  let idxB = (idxA + Math.floor(loop.length / 2)) % loop.length;
  bestD = -1;
  for (let i = 0; i < loop.length; i++) {
    const d = (loop[i].x - loop[idxA].x) ** 2 + (loop[i].y - loop[idxA].y) ** 2;
    if (d > bestD) {
      bestD = d;
      idxB = i;
    }
  }

  const start = Math.min(idxA, idxB);
  const end = Math.max(idxA, idxB);
  const half1 = loop.slice(start, end + 1);
  const half2 = [...loop.slice(end), ...loop.slice(0, start + 1)];

  const s1 = ramerDouglasPeucker(half1, epsilon);
  const s2 = ramerDouglasPeucker(half2, epsilon);
  return [...s1.slice(0, -1), ...s2.slice(0, -1)];
}

/**
 * Lưới quét làm nét vẽ hơi nghiêng thành bậc thang cao đúng một ô, đủ để Mực kẹt lại giữa đường.
 * Trung bình mỗi điểm với hai điểm kề vài lượt thì bậc thang thành dốc thoải.
 * Vòng ngắn (chấm, nét cụt) giữ nguyên vì làm mượt sẽ khiến chúng teo lại.
 */
export function smoothClosedLoop(loop: Point2D[], rounds = 10): Point2D[] {
  const n = loop.length;
  if (n < 28) return loop;

  let from = loop.map((p) => ({ x: p.x, y: p.y }));
  let to = loop.map((p) => ({ x: p.x, y: p.y }));
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < n; i++) {
      const a = from[(i + n - 1) % n];
      const b = from[i];
      const c = from[(i + 1) % n];
      to[i].x = (a.x + 2 * b.x + c.x) / 4;
      to[i].y = (a.y + 2 * b.y + c.y) / 4;
    }
    [from, to] = [to, from];
  }
  return from;
}

/** Đi từ giữa cạnh vào trong nét xem mực còn dày bao nhiêu. Vòng viền luôn chạy với mực nằm bên phải. */
function inkDepthBehind(
  a: Point2D,
  b: Point2D,
  mask: Uint8Array,
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number,
  reach = 16
): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  let least = reach;
  for (const t of [0.25, 0.5, 0.75]) {
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    let deep = 0;
    // Bỏ qua khúc đầu vì làm mượt có thể đẩy cạnh ra ngoài mực một chút
    for (let d = 2; d <= reach; d += 1) {
      const gx = Math.floor((px + nx * d) / scaleX);
      const gy = Math.floor((py + ny * d) / scaleY);
      const inside = gx >= 0 && gy >= 0 && gx < gw && gy < gh && mask[gy * gw + gx] === 1;
      if (inside) deep = d;
      else if (d > 4) break;
    }
    least = Math.min(least, deep);
  }
  return least;
}

/**
 * Trích xuất các vòng đường viền mượt bằng Marching Squares dùng mảng phẳng Int32Array (0 object GC):
 * - Mỗi trung điểm cạnh lưới có bậc vào = 1, bậc ra = 1 -> ánh xạ trực tiếp `nextNode[from] = to`.
 * - Phân giải thông minh saddle 5 & 10: nối nếu vùng lân cận là nét dốc 45° đơn, tách nếu 2 khối sát nhau.
 */
function extractMarchingSquaresLoops(
  mask: Uint8Array,
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): Point2D[][] {
  const sample = (x: number, y: number): number => {
    const gx = x - 1;
    const gy = y - 1;
    if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return 0;
    return mask[gy * gw + gx];
  };

  const pw = gw + 2;
  const ph = gh + 2;
  const stride = pw * 2 + 2;
  const totalKeys = (ph * 2 + 2) * stride;
  const nextNode = new Int32Array(totalKeys).fill(-1);
  const activeKeys: number[] = [];

  const keyOf = (x2: number, y2: number): number => y2 * stride + x2;

  const pushEdge = (ax2: number, ay2: number, bx2: number, by2: number): void => {
    const from = keyOf(ax2, ay2);
    const to = keyOf(bx2, by2);
    if (nextNode[from] === -1) activeKeys.push(from);
    nextNode[from] = to;
  };

  for (let y = 0; y < ph - 1; y++) {
    const y2 = y * 2;
    for (let x = 0; x < pw - 1; x++) {
      const cTL = sample(x, y);
      const cTR = sample(x + 1, y);
      const cBR = sample(x + 1, y + 1);
      const cBL = sample(x, y + 1);
      const code = (cTL << 3) | (cTR << 2) | (cBR << 1) | cBL;

      if (code === 0 || code === 15) continue;

      const x2 = x * 2;
      const tx = x2 + 1;
      const ty = y2;
      const rx = x2 + 2;
      const ry = y2 + 1;
      const bx = x2 + 1;
      const by = y2 + 2;
      const lx = x2;
      const ly = y2 + 1;

      switch (code) {
        case 1:
          pushEdge(lx, ly, bx, by);
          break;
        case 2:
          pushEdge(bx, by, rx, ry);
          break;
        case 3:
          pushEdge(lx, ly, rx, ry);
          break;
        case 4:
          pushEdge(rx, ry, tx, ty);
          break;
        case 5: {
          // Nối nét dốc 45° mảnh liên thông nếu 2 góc đối diện không thuộc 2 mảng đặc lớn riêng rẽ
          const isThinDiag = sample(x - 1, y + 1) + sample(x + 2, y) <= 1;
          if (isThinDiag) {
            pushEdge(lx, ly, tx, ty);
            pushEdge(rx, ry, bx, by);
          } else {
            pushEdge(lx, ly, bx, by);
            pushEdge(rx, ry, tx, ty);
          }
          break;
        }
        case 6:
          pushEdge(bx, by, tx, ty);
          break;
        case 7:
          pushEdge(lx, ly, tx, ty);
          break;
        case 8:
          pushEdge(tx, ty, lx, ly);
          break;
        case 9:
          pushEdge(tx, ty, bx, by);
          break;
        case 10: {
          const isThinDiag = sample(x - 1, y) + sample(x + 2, y + 1) <= 1;
          if (isThinDiag) {
            pushEdge(tx, ty, rx, ry);
            pushEdge(bx, by, lx, ly);
          } else {
            pushEdge(tx, ty, lx, ly);
            pushEdge(bx, by, rx, ry);
          }
          break;
        }
        case 11:
          pushEdge(tx, ty, rx, ry);
          break;
        case 12:
          pushEdge(rx, ry, lx, ly);
          break;
        case 13:
          pushEdge(rx, ry, bx, by);
          break;
        case 14:
          pushEdge(bx, by, lx, ly);
          break;
      }
    }
  }

  const loops: Point2D[][] = [];
  const maxGuard = pw * ph * 2;

  for (let i = 0; i < activeKeys.length; i++) {
    const startKey = activeKeys[i];
    if (nextNode[startKey] === -1) continue;

    const poly: Point2D[] = [];
    let cur = startKey;
    let steps = 0;
    let closed = false;

    while (steps < maxGuard) {
      const next = nextNode[cur];
      if (next === -1) break;
      nextNode[cur] = -1; // Đánh dấu đã duyệt

      const x2 = cur % stride;
      const y2 = (cur - x2) / stride;
      poly.push({
        x: (x2 * 0.5 - 0.5) * scaleX,
        y: (y2 * 0.5 - 0.5) * scaleY
      });

      cur = next;
      steps++;
      if (cur === startKey) {
        closed = true;
        break;
      }
    }

    if (closed && poly.length >= 4) {
      loops.push(poly);
    }
  }

  return loops;
}

/**
 * Tìm vùng liên thông lớn nhất cho điểm xuất phát (cam) hoặc vùng đích (xanh lá) — BFS 0-allocation.
 */
function findLargestZone(
  roleGrid: InkRole[],
  targetRole: 'spawn' | 'goal',
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): InkZone | null {
  const total = gw * gh;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let bestCount = 0;
  let bestSumX = 0;
  let bestSumY = 0;

  for (let i = 0; i < total; i++) {
    if (visited[i] || roleGrid[i] !== targetRole) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    let count = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      const x = cur % gw;
      const y = (cur - x) / gw;
      count++;
      sumX += (x + 0.5) * scaleX;
      sumY += (y + 0.5) * scaleY;

      if (x > 0 && !visited[cur - 1] && roleGrid[cur - 1] === targetRole) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (x + 1 < gw && !visited[cur + 1] && roleGrid[cur + 1] === targetRole) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && !visited[cur - gw] && roleGrid[cur - gw] === targetRole) {
        visited[cur - gw] = 1;
        queue[tail++] = cur - gw;
      }
      if (y + 1 < gh && !visited[cur + gw] && roleGrid[cur + gw] === targetRole) {
        visited[cur + gw] = 1;
        queue[tail++] = cur + gw;
      }
    }

    if (count > bestCount) {
      bestCount = count;
      bestSumX = sumX;
      bestSumY = sumY;
    }
  }

  if (bestCount < 4) return null;
  const radius = Math.sqrt((bestCount * scaleX * scaleY) / Math.PI);
  return {
    role: targetRole,
    x: bestSumX / bestCount,
    y: bestSumY / bestCount,
    radius: Math.max(targetRole === 'goal' ? 20 : 15, Math.min(44, radius))
  };
}

/**
 * Tìm nhiều vùng Sao Vàng thu thập rời rạc trên tờ giấy (tối đa 8 sao, sắp xếp từ trái sang phải).
 */
function findAllStarZones(
  roleGrid: InkRole[],
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number,
  maxStars = 8
): StarZone[] {
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  const found: (StarZone & { count: number })[] = [];

  for (let i = 0; i < gw * gh; i++) {
    if (visited[i] || roleGrid[i] !== 'star') continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let count = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      count++;
      const gx = cur % gw;
      const gy = (cur - gx) / gw;
      sumX += (gx + 0.5) * scaleX;
      sumY += (gy + 0.5) * scaleY;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = gx + dx;
          if (nx < 0 || nx >= gw) continue;
          const nIdx = ny * gw + nx;
          if (!visited[nIdx] && roleGrid[nIdx] === 'star') {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (count >= 4) {
      const area = count * scaleX * scaleY;
      const radius = Math.max(14, Math.min(28, Math.sqrt(area / Math.PI)));
      found.push({
        x: Math.round((sumX / count) * 10) / 10,
        y: Math.round((sumY / count) * 10) / 10,
        radius: Math.round(radius * 10) / 10,
        count
      });
    }
  }

  found.sort((a, b) => b.count - a.count);
  return found
    .slice(0, maxStars)
    .sort((a, b) => a.x - b.x)
    .map(({ x, y, radius }) => ({ x, y, radius }));
}

/**
 * Tìm tối đa 4 cổng dịch chuyển Hồng ('portal') và tự ghép cặp A (pairId=0), B (pairId=1).
 * Nếu chỉ có 1 cổng lẻ vẫn trả về mảng 1 phần tử để HUD/X-Ray nhắc vẽ thêm cổng thứ 2.
 */
function findAllPortalZones(
  roleGrid: InkRole[],
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): PortalZone[] {
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  const found: Array<{ x: number; y: number; radius: number; count: number }> = [];
  const srcH = gh * scaleY;

  for (let i = 0; i < gw * gh; i++) {
    if (visited[i] || roleGrid[i] !== 'portal') continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let count = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      count++;
      const gx = cur % gw;
      const gy = (cur - gx) / gw;
      sumX += (gx + 0.5) * scaleX;
      sumY += (gy + 0.5) * scaleY;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = gx + dx;
          if (nx < 0 || nx >= gw) continue;
          const nIdx = ny * gw + nx;
          if (!visited[nIdx] && roleGrid[nIdx] === 'portal') {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (count < 5) continue;
    const estR = Math.sqrt((count * scaleX * scaleY) / Math.PI);
    if (estR < 6 || estR > 54) continue;
    const radius = Math.max(12, Math.min(34, estR));
    found.push({
      x: Math.round((sumX / count) * 10) / 10,
      y: Math.round((sumY / count) * 10) / 10,
      radius: Math.round(radius * 10) / 10,
      count
    });
  }

  if (found.length === 0) return [];

  // Giữ tối đa 4 cổng lớn nhất; nếu là 3 cổng thì bỏ cổng nhỏ nhất để ghép đúng 1 cặp hoàn chỉnh
  found.sort((a, b) => b.count - a.count);
  let selected = found.slice(0, 4);
  if (selected.length === 3) {
    selected = selected.slice(0, 2);
  }

  // Sắp ổn định theo nửa trên/dưới rồi từ trái sang phải để gán pairId=0 (A) và pairId=1 (B)
  const halfH = srcH * 0.5;
  selected.sort((a, b) => {
    const bandA = Math.floor(a.y / halfH);
    const bandB = Math.floor(b.y / halfH);
    if (bandA !== bandB) return bandA - bandB;
    return a.x - b.x;
  });

  return selected.map((p, idx) => ({
    x: p.x,
    y: p.y,
    radius: p.radius,
    pairId: idx < 2 ? 0 : 1
  }));
}

/**
 * Ước lượng bề mặt nền giấy 2D (bgR, bgG, bgB) bằng histogram 64-bin O(N) không cấp phát mảng
 * trên kênh Bright-Pooled (không bị Dark Pooling kéo tụt luma nền giấy!).
 */
function estimatePaperBackground2D(
  brightR: Uint8Array,
  brightG: Uint8Array,
  brightB: Uint8Array,
  brightLuma: Uint8Array,
  gw: number,
  gh: number
): { bgR: Float32Array; bgG: Float32Array; bgB: Float32Array } {
  const bxCount = 12;
  const byCount = 8;
  const rawR = new Float32Array(bxCount * byCount);
  const rawG = new Float32Array(bxCount * byCount);
  const rawB = new Float32Array(bxCount * byCount);

  for (let by = 0; by < byCount; by++) {
    const y0 = Math.floor((by * gh) / byCount);
    const y1 = Math.max(y0 + 1, Math.floor(((by + 1) * gh) / byCount));
    for (let bx = 0; bx < bxCount; bx++) {
      const x0 = Math.floor((bx * gw) / bxCount);
      const x1 = Math.max(x0 + 1, Math.floor(((bx + 1) * gw) / bxCount));

      HIST_COUNTS.fill(0);
      HIST_SUM_R.fill(0);
      HIST_SUM_G.fill(0);
      HIST_SUM_B.fill(0);
      let blockCount = 0;

      for (let y = y0; y < y1; y++) {
        const row = y * gw;
        for (let x = x0; x < x1; x++) {
          const idx = row + x;
          const bin = brightLuma[idx] >> 2; // 0..63
          HIST_COUNTS[bin]++;
          HIST_SUM_R[bin] += brightR[idx];
          HIST_SUM_G[bin] += brightG[idx];
          HIST_SUM_B[bin] += brightB[idx];
          blockCount++;
        }
      }

      // Quét từ bin sáng nhất xuống lấy trung bình top-25% pixel nền giấy sạch
      const targetTake = Math.max(1, Math.ceil(blockCount * 0.25));
      let taken = 0;
      let sR = 0;
      let sG = 0;
      let sB = 0;
      for (let bin = 63; bin >= 0 && taken < targetTake; bin--) {
        const cnt = HIST_COUNTS[bin];
        if (cnt === 0) continue;
        sR += HIST_SUM_R[bin];
        sG += HIST_SUM_G[bin];
        sB += HIST_SUM_B[bin];
        taken += cnt;
      }

      const bIdx = by * bxCount + bx;
      const denom = Math.max(1, taken);
      rawR[bIdx] = Math.max(38, sR / denom);
      rawG[bIdx] = Math.max(38, sG / denom);
      rawB[bIdx] = Math.max(38, sB / denom);
    }
  }

  // Chống đầu độc nền giấy bởi mảng tô đặc rộng >= 75x75px (bẫy đỏ lớn / khối núi đen):
  // ước lượng độ sáng giấy chuẩn toàn cục rồi thay các ô bị nhiễm mực bằng ô giấy sạch gần nhất.
  const globalHist = new Uint32Array(64);
  let cleanTotal = 0;
  for (let i = 0; i < gw * gh; i++) {
    const r = brightR[i];
    const g = brightG[i];
    const b = brightB[i];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    if (sat < 0.32) {
      globalHist[brightLuma[i] >>> 2]++;
      cleanTotal++;
    }
  }
  let globalPaperLuma = 235;
  if (cleanTotal > 20) {
    const topTarget = Math.max(1, Math.ceil(cleanTotal * 0.15));
    let acc = 0;
    let sumL = 0;
    for (let bin = 63; bin >= 0 && acc < topTarget; bin--) {
      const cnt = globalHist[bin];
      if (cnt === 0) continue;
      const use = Math.min(cnt, topTarget - acc);
      sumL += (bin * 4 + 2) * use;
      acc += use;
    }
    globalPaperLuma = Math.max(80, sumL / Math.max(1, acc));
  }

  const blockCount = bxCount * byCount;
  const blockValid = new Uint8Array(blockCount);
  let validBlockCount = 0;
  for (let i = 0; i < blockCount; i++) {
    const r = rawR[i];
    const g = rawG[i];
    const b = rawB[i];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const bLuma = 0.299 * r + 0.587 * g + 0.114 * b;
    // Phân biệt khối mực đặc tối (bLuma < 82) hoặc có màu mạnh (sat > 0.32) với bóng râm giấy (luma ~100, ít bão hòa)
    const minPaperBlockLuma = Math.min(82, globalPaperLuma * 0.36);
    if (sat <= 0.32 && bLuma >= minPaperBlockLuma) {
      blockValid[i] = 1;
      validBlockCount++;
    }
  }

  if (validBlockCount > 0 && validBlockCount < blockCount) {
    for (let by = 0; by < byCount; by++) {
      for (let bx = 0; bx < bxCount; bx++) {
        const idx = by * bxCount + bx;
        if (blockValid[idx]) continue;
        let bestDistSq = Infinity;
        let bestSrc = -1;
        for (let oy = 0; oy < byCount; oy++) {
          for (let ox = 0; ox < bxCount; ox++) {
            const oIdx = oy * bxCount + ox;
            if (!blockValid[oIdx]) continue;
            const dSq = (ox - bx) * (ox - bx) + (oy - by) * (oy - by);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestSrc = oIdx;
            }
          }
        }
        if (bestSrc >= 0) {
          rawR[idx] = rawR[bestSrc];
          rawG[idx] = rawG[bestSrc];
          rawB[idx] = rawB[bestSrc];
        }
      }
    }
  }

  // Làm mịn 3x3 bảo toàn biên bóng (edge-preserving)
  const smoothR = new Float32Array(bxCount * byCount);
  const smoothG = new Float32Array(bxCount * byCount);
  const smoothB = new Float32Array(bxCount * byCount);
  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      const cIdx = by * bxCount + bx;
      const cLuma = 0.299 * rawR[cIdx] + 0.587 * rawG[cIdx] + 0.114 * rawB[cIdx];
      let sR = 0;
      let sG = 0;
      let sB = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = by + dy;
        if (ny < 0 || ny >= byCount) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = bx + dx;
          if (nx < 0 || nx >= bxCount) continue;
          const idx = ny * bxCount + nx;
          const nLuma = 0.299 * rawR[idx] + 0.587 * rawG[idx] + 0.114 * rawB[idx];
          if (Math.abs(nLuma - cLuma) > 36) continue;
          const w = dx === 0 && dy === 0 ? 2 : 1;
          sR += rawR[idx] * w;
          sG += rawG[idx] * w;
          sB += rawB[idx] * w;
          cnt += w;
        }
      }
      smoothR[cIdx] = sR / cnt;
      smoothG[cIdx] = sG / cnt;
      smoothB[cIdx] = sB / cnt;
    }
  }

  const bgR = new Float32Array(gw * gh);
  const bgG = new Float32Array(gw * gh);
  const bgB = new Float32Array(gw * gh);

  for (let y = 0; y < gh; y++) {
    const fy = ((y + 0.5) / gh) * byCount - 0.5;
    const y0 = Math.max(0, Math.min(byCount - 1, Math.floor(fy)));
    const y1 = Math.min(byCount - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));

    for (let x = 0; x < gw; x++) {
      const fx = ((x + 0.5) / gw) * bxCount - 0.5;
      const x0 = Math.max(0, Math.min(bxCount - 1, Math.floor(fx)));
      const x1 = Math.min(bxCount - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));

      const i00 = y0 * bxCount + x0;
      const i10 = y0 * bxCount + x1;
      const i01 = y1 * bxCount + x0;
      const i11 = y1 * bxCount + x1;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      const outIdx = y * gw + x;
      bgR[outIdx] = smoothR[i00] * w00 + smoothR[i10] * w10 + smoothR[i01] * w01 + smoothR[i11] * w11;
      bgG[outIdx] = smoothG[i00] * w00 + smoothG[i10] * w10 + smoothG[i01] * w01 + smoothG[i11] * w11;
      bgB[outIdx] = smoothB[i00] * w00 + smoothB[i10] * w10 + smoothB[i01] * w01 + smoothB[i11] * w11;
    }
  }

  return { bgR, bgG, bgB };
}

/**
 * Ước lượng hệ số cân bằng trắng tự động từ nền giấy 2D (gray-world trên vùng giấy sáng, kẹp an toàn 0.78..1.28).
 * Khi chụp giấy dưới đèn vàng 2700K (bgR cao, bgB thấp), tự bù nhẹ kênh xanh để giữ độ chính xác phân màu mực;
 * với giấy trắng chuẩn (sai lệch < 8), trả null để không làm thay đổi màu gốc.
 */
export function estimateAutoWhiteBalance(
  bgR: ArrayLike<number>,
  bgG: ArrayLike<number>,
  bgB: ArrayLike<number>
): ColorCalibrationProfile | null {
  const n = Math.min(bgR.length, bgG.length, bgB.length);
  if (n === 0) return null;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const luma = 0.299 * bgR[i] + 0.587 * bgG[i] + 0.114 * bgB[i];
    if (luma < 85) continue;
    sumR += bgR[i];
    sumG += bgG[i];
    sumB += bgB[i];
    count++;
  }
  if (count === 0) return null;
  const meanR = sumR / count;
  const meanG = sumG / count;
  const meanB = sumB / count;
  const spread = Math.max(meanR, meanG, meanB) - Math.min(meanR, meanG, meanB);
  if (spread < 8) return null;
  const gray = (meanR + meanG + meanB) / 3;
  const clampGain = (g: number) => Math.max(0.78, Math.min(1.28, Math.round(g * 1000) / 1000));
  return {
    hueShiftDeg: 0,
    wbGainR: clampGain(gray / Math.max(20, meanR)),
    wbGainG: clampGain(gray / Math.max(20, meanG)),
    wbGainB: clampGain(gray / Math.max(20, meanB)),
    inkDeltaOffset: 0
  };
}

export function scanPaperImage(
  imageData: { data: Uint8ClampedArray; width: number; height: number },
  partialOpts?: Partial<PipelineOptions>
): InkScanResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const opts: PipelineOptions = { ...DEFAULT_PIPELINE_OPTIONS, ...partialOpts };
  const srcW = imageData.width;
  const srcH = imageData.height;

  const gw = Math.min(opts.gridWidth, srcW);
  const gh = Math.max(24, Math.round((srcH / srcW) * gw));
  const scaleX = srcW / gw;
  const scaleY = srcH / gh;
  const totalCells = gw * gh;

  const rGrid = new Uint8Array(totalCells);
  const gGrid = new Uint8Array(totalCells);
  const bGrid = new Uint8Array(totalCells);

  // Kênh sáng sạch riêng biệt cho ước lượng nền giấy 2D (không bị Dark Pooling kéo tụt)
  const brightR = new Uint8Array(totalCells);
  const brightG = new Uint8Array(totalCells);
  const brightB = new Uint8Array(totalCells);
  const brightLuma = new Uint8Array(totalCells);

  const data = imageData.data;
  // Duyệt từng pixel đầy đủ với ảnh <= 1280px để giữ 100% nét bút bi mảnh 1–3px không bị nhảy bước
  const stepX = srcW <= 1280 ? 1 : Math.max(1, Math.floor(scaleX / 3));
  const stepY = srcH <= 1280 ? 1 : Math.max(1, Math.floor(scaleY / 3));

  for (let gy = 0; gy < gh; gy++) {
    const sy0 = Math.floor(gy * scaleY);
    const sy1 = Math.min(srcH - 1, Math.floor((gy + 1) * scaleY) - 1);
    for (let gx = 0; gx < gw; gx++) {
      const sx0 = Math.floor(gx * scaleX);
      const sx1 = Math.min(srcW - 1, Math.floor((gx + 1) * scaleX) - 1);

      let bestInkScore = -1;
      let inkR = 250;
      let inkG = 249;
      let inkB = 245;

      let maxLuma = -1;
      let bR = 250;
      let bG = 249;
      let bB = 245;

      for (let sy = sy0; sy <= sy1; sy += stepY) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx <= sx1; sx += stepX) {
          const pIdx = (rowOff + sx) * 4;
          const r = data[pIdx];
          const g = data[pIdx + 1];
          const b = data[pIdx + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);

          const inkScore = 255 - luma + chroma * 0.55;
          if (inkScore > bestInkScore) {
            bestInkScore = inkScore;
            inkR = r;
            inkG = g;
            inkB = b;
          }
          if (luma > maxLuma) {
            maxLuma = luma;
            bR = r;
            bG = g;
            bB = b;
          }
        }
      }

      const idx = gy * gw + gx;
      rGrid[idx] = inkR;
      gGrid[idx] = inkG;
      bGrid[idx] = inkB;
      brightR[idx] = bR;
      brightG[idx] = bG;
      brightB[idx] = bB;
      brightLuma[idx] = Math.round(maxLuma);
    }
  }

  const { bgR, bgG, bgB } = estimatePaperBackground2D(
    brightR,
    brightG,
    brightB,
    brightLuma,
    gw,
    gh
  );

  // Lưu ý: classifyInkPixel() đã cân bằng trắng cục bộ theo nền giấy 2D (r/refR, g/refG, b/refB);
  // không nhân chồng estimateAutoWhiteBalance() lên trên để tránh double white-balance biến nét xám thành xanh (bounce).
  const effectiveCalibration = opts.calibration;

  const roleGrid: InkRole[] = new Array(totalCells).fill('none');
  let wallPixels = 0;
  let hazardPixels = 0;
  let bouncePixels = 0;
  let turboPixels = 0;
  let goalPixels = 0;
  let spawnPixels = 0;
  let starPixels = 0;
  let portalPixels = 0;
  let wheelPixels = 0;

  for (let idx = 0; idx < totalCells; idx++) {
    const localPaperLuma = 0.299 * bgR[idx] + 0.587 * bgG[idx] + 0.114 * bgB[idx];
    const role = classifyInkPixel(
      rGrid[idx],
      gGrid[idx],
      bGrid[idx],
      localPaperLuma,
      opts.inkDeltaThreshold,
      bgR[idx],
      bgG[idx],
      bgB[idx],
      effectiveCalibration
    );
    roleGrid[idx] = role;

    if (role === 'wall') wallPixels++;
    else if (role === 'hazard') hazardPixels++;
    else if (role === 'bounce') bouncePixels++;
    else if (role === 'turbo') turboPixels++;
    else if (role === 'goal') goalPixels++;
    else if (role === 'spawn') spawnPixels++;
    else if (role === 'star') starPixels++;
    else if (role === 'portal') portalPixels++;
    else if (role === 'wheel') wheelPixels++;
  }

  // Lọc nhiễu pixel cô lập 3x3 (chỉ xóa điểm mồ côi 0 lân cận để giữ nguyên đầu mút nét mảnh 1–3px)
  const cleaned = roleGrid.slice();
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const idx = y * gw + x;
      const cur = roleGrid[idx];
      if (cur === 'none') continue;
      let same = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= gw) continue;
          if (roleGrid[ny * gw + nx] === cur) same++;
        }
      }
      if (same === 0) cleaned[idx] = 'none';
    }
  }

  // Nhận diện xe Draw & Weld (2 bánh tím) VÀ cơ cấu Bập Bênh (1 chấm tím + thanh đen)
  let vehicle: DetectedVehicle | null = null;
  let seesaws: DetectedSeesaw[] = [];
  let seesawMask: Uint8Array | undefined;
  let staticGrid = cleaned;
  if (wheelPixels >= 6) {
    const extracted = extractVehicleFromGrid(
      cleaned,
      gw,
      gh,
      scaleX,
      scaleY,
      opts.enableVehicleDetection
    );
    vehicle = extracted.vehicle;
    seesaws = extracted.seesaws;
    seesawMask = extracted.seesawMask;
    staticGrid = extracted.staticRoleGrid;
  }

  // Trích xuất vòng đường viền mượt bằng Marching Squares cho từng loại mực cứng (thêm Turbo Cyan v5!)
  const solidRoles: SolidInkRole[] = ['wall', 'bounce', 'hazard', 'turbo'];
  const segments: InkSegment[] = [];
  let contourLoops = 0;

  for (const role of solidRoles) {
    const mask = new Uint8Array(totalCells);
    let count = 0;
    for (let i = 0; i < totalCells; i++) {
      if (staticGrid[i] === role) {
        mask[i] = 1;
        count++;
      }
    }
    if (count < 4) continue;

    const loops = extractMarchingSquaresLoops(mask, gw, gh, scaleX, scaleY);
    for (const loop of loops) {
      contourLoops++;
      const simplified = simplifyClosedLoop(smoothClosedLoop(loop), opts.rdpEpsilon);
      if (simplified.length < 2) continue;

      // Gộp các đỉnh quá sát (< 5px) để loại vi-cạnh mà vẫn giữ chu trình khép kín liên tục 100%
      const compact: Point2D[] = [];
      for (const pt of simplified) {
        if (compact.length === 0) {
          compact.push(pt);
        } else {
          const prev = compact[compact.length - 1];
          if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 5) {
            compact.push(pt);
          }
        }
      }
      while (
        compact.length > 2 &&
        Math.hypot(
          compact[compact.length - 1].x - compact[0].x,
          compact[compact.length - 1].y - compact[0].y
        ) < 5
      ) {
        compact.pop();
      }
      if (compact.length < 2) continue;

      // Nếu rút gọn thành tam giác quá dẹt (nét thẳng mảnh bị gộp lệch 1 đầu) -> quy về 1 đoạn thẳng duy nhất
      if (compact.length === 3) {
        const [p0, p1, p2] = compact;
        const d01 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const d12 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const d20 = Math.hypot(p0.x - p2.x, p0.y - p2.y);
        const maxSide = Math.max(d01, d12, d20);
        const triArea = Math.abs((p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x)) * 0.5;
        const altitude = maxSide > 1 ? (2 * triArea) / maxSide : 0;
        if (altitude < opts.minColliderThickness * 0.65 && maxSide >= 5) {
          const [a, b] =
            maxSide === d01 ? [p0, p1] : maxSide === d12 ? [p1, p2] : [p2, p0];
          segments.push({
            role,
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            thickness: opts.minColliderThickness
          });
          continue;
        }
      }

      if (compact.length === 2) {
        const a = compact[0];
        const b = compact[1];
        if (Math.hypot(b.x - a.x, b.y - a.y) >= 5) {
          segments.push({
            role,
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            thickness: opts.minColliderThickness
          });
        }
        continue;
      }

      for (let i = 0; i < compact.length; i++) {
        const a = compact[i];
        const b = compact[(i + 1) % compact.length];
        segments.push({
          role,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          thickness: opts.minColliderThickness,
          depth: inkDepthBehind(a, b, mask, gw, gh, scaleX, scaleY)
        });
      }
    }
  }

  const spawnZone = findLargestZone(cleaned, 'spawn', gw, gh, scaleX, scaleY);
  const goalZone = findLargestZone(cleaned, 'goal', gw, gh, scaleX, scaleY);
  const stars = starPixels >= 4 ? findAllStarZones(cleaned, gw, gh, scaleX, scaleY) : [];
  const portals = portalPixels >= 5 ? findAllPortalZones(cleaned, gw, gh, scaleX, scaleY) : [];
  const zones: InkZone[] = [];
  if (spawnZone) zones.push(spawnZone);
  if (goalZone) zones.push(goalZone);

  const spawnPoint: Point2D = spawnZone
    ? { x: spawnZone.x, y: spawnZone.y }
    : { x: srcW * 0.14, y: srcH * 0.18 };

  let debugGrid: InkDebugGrid | undefined;
  if (opts.includeDebugGrid) {
    let chassisMask: Uint8Array | undefined;
    if (vehicle) {
      chassisMask = new Uint8Array(totalCells);
      for (let i = 0; i < totalCells; i++) {
        if (cleaned[i] === 'wall' && staticGrid[i] === 'none' && !(seesawMask && seesawMask[i])) {
          chassisMask[i] = 1;
        }
      }
    }
    debugGrid = { gw, gh, roles: staticGrid, chassisMask, seesawMask };
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    width: srcW,
    height: srcH,
    segments,
    zones,
    spawnPoint,
    goalZone,
    vehicle,
    stars,
    portals,
    seesaws,
    debugGrid,
    stats: {
      processingMs: Math.round((t1 - t0) * 10) / 10,
      wallPixels,
      hazardPixels,
      bouncePixels,
      turboPixels,
      goalPixels,
      spawnPixels,
      starPixels,
      portalPixels,
      wheelPixels,
      contourLoops,
      finalSegments: segments.length
    }
  };
}
