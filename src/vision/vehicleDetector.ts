/**
 * Module nhận diện phương tiện Draw & Weld (Ghép xe, v3.2):
 * - Phát hiện 2 hình tròn màu tím (đặc hoặc vòng tròn nét vẽ; hàn vết trục cắt ngang vòng bằng close r=1,
 *   lọc bỏ hình vuông/tam giác bằng kiểm tra độ lệch bán kính biên).
 * - Chấm điểm kết hợp cặp bánh (độ tròn, tỷ lệ kích thước, độ ngang hàng, cùng gần khung đen).
 * - Hỗ trợ tách khung xe ngay cả khi người dùng vẽ xe đậu chạm trực tiếp mặt đường mực đen (Car ROI).
 * - Không cắt cụt khung xe ở 32 mảnh; giữ góc nghiêng trục bánh cho thanh nối.
 */

import type { InkRole, Point2D } from './inkPipeline';

export interface WheelSpec {
  x: number;
  y: number;
  radius: number;
  circularity: number;
}

export interface ChassisRect {
  /** Tâm X theo tọa độ ảnh gốc */
  x: number;
  /** Tâm Y theo tọa độ ảnh gốc */
  y: number;
  width: number;
  height: number;
  /** Góc xoay (radian, mặc định 0) */
  angle?: number;
}

export interface DetectedVehicle {
  wheels: [WheelSpec, WheelSpec];
  chassisRects: ChassisRect[];
  chassisCentroid: Point2D;
  chassisPixels: number;
  hasDrawnChassis: boolean;
}

export interface DetectedSeesaw {
  pivotX: number;
  pivotY: number;
  pivotRadius: number;
  cx: number;
  cy: number;
  length: number;
  thickness: number;
  angle: number;
  /** 'seesaw' = bập bênh chốt gần giữa; 'hinge' = cửa xoay / con lắc chốt lệch tâm */
  kind?: 'seesaw' | 'hinge';
}

export interface VehicleExtractionResult {
  vehicle: DetectedVehicle | null;
  /** Các cơ cấu bập bênh / chong chóng (thanh đen có đúng 1 chấm tím làm trục xoay) */
  seesaws: DetectedSeesaw[];
  /** Lưới role sau khi đã loại bỏ pixel khung xe & thanh bập bênh động khỏi tường tĩnh */
  staticRoleGrid: InkRole[];
  /** Mặt nạ các ô thuộc thanh bập bênh động (để hiển thị rõ trong X-Ray) */
  seesawMask?: Uint8Array;
}

interface WheelCandidate extends WheelSpec {
  /** Bán kính thực theo ảnh gốc (chưa kẹp vật lý) để tính vùng tiếp xúc khung xe chính xác */
  rawRadius: number;
  pixelCount: number;
  score: number;
}

interface BlackComponent {
  pixels: number[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centroidX: number;
  centroidY: number;
}

const DIRS_8: ReadonlyArray<[number, number]> = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0],           [1, 0],
  [-1, 1],  [0, 1],  [1, 1]
];

/**
 * Hàn khe hở 1–3 ô CHỈ tại các pixel màu đen ('wall') kẹp giữa 2 phía màu tím ('wheel')
 * (hàn vết thanh khung đen mặc định 12px cắt qua bánh tím nhưng KHÔNG làm dính 2 bánh vẽ sát nhau!).
 */
function closeWheelMask(roleGrid: InkRole[], gw: number, gh: number): Uint8Array {
  const out = new Uint8Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (roleGrid[i] === 'wheel') out[i] = 1;
  }

  const axes: ReadonlyArray<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1]
  ];

  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const idx = y * gw + x;
      if (out[idx] || roleGrid[idx] !== 'wall') continue;

      let bridged = false;
      for (const [dx, dy] of axes) {
        let negWheel = false;
        for (let step = 1; step <= 2; step++) {
          const nx = x - dx * step;
          const ny = y - dy * step;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) break;
          const r = roleGrid[ny * gw + nx];
          if (r === 'wheel') {
            negWheel = true;
            break;
          }
          if (r !== 'wall') break;
        }
        if (!negWheel) continue;

        let posWheel = false;
        for (let step = 1; step <= 2; step++) {
          const nx = x + dx * step;
          const ny = y + dy * step;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) break;
          const r = roleGrid[ny * gw + nx];
          if (r === 'wheel') {
            posWheel = true;
            break;
          }
          if (r !== 'wall') break;
        }
        if (posWheel) {
          bridged = true;
          break;
        }
      }

      if (bridged) out[idx] = 1;
    }
  }
  return out;
}

/** Phép kéo giãn đối xứng biến mảng điểm bầu dục thành tròn; quá dẹt (dưới 0.6) thì giữ nguyên để bị loại. */
function ovalToCircle(
  pixels: number[],
  cx: number,
  cy: number,
  gw: number,
  scaleX: number,
  scaleY: number
): [number, number, number] {
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const idx of pixels) {
    const gx = idx % gw;
    const dx = (gx + 0.5) * scaleX - cx;
    const dy = ((idx - gx) / gw + 0.5) * scaleY - cy;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const mean = (xx + yy) / 2;
  const spread = Math.hypot((xx - yy) / 2, xy);
  const long = Math.sqrt(mean + spread);
  const short = Math.sqrt(Math.max(0, mean - spread));
  if (short < long * 0.6) return [1, 0, 1];
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const c = Math.cos(angle);
  const n = Math.sin(angle);
  const size = Math.sqrt(long * short);
  const a = size / long;
  const b = size / short;
  return [a * c * c + b * n * n, (a - b) * c * n, a * n * n + b * c * c];
}

/**
 * Tìm tất cả ứng viên bánh xe màu tím bằng 8-connectivity (loại trừ hình vuông/tam giác).
 */
function findWheelCandidates(
  roleGrid: InkRole[],
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): WheelCandidate[] {
  const wheelMask = closeWheelMask(roleGrid, gw, gh);
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  const candidates: WheelCandidate[] = [];
  const srcMinDim = Math.min(gw * scaleX, gh * scaleY);
  const minPhysR = Math.max(10, srcMinDim * 0.022);
  const maxPhysR = Math.max(36, srcMinDim * 0.14);

  for (let i = 0; i < gw * gh; i++) {
    if (visited[i] || !wheelMask[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    const pixels: number[] = [];
    let minGx = gw;
    let maxGx = 0;
    let minGy = gh;
    let maxGy = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const gx = cur % gw;
      const gy = (cur - gx) / gw;
      if (gx < minGx) minGx = gx;
      if (gx > maxGx) maxGx = gx;
      if (gy < minGy) minGy = gy;
      if (gy > maxGy) maxGy = gy;
      sumX += (gx + 0.5) * scaleX;
      sumY += (gy + 0.5) * scaleY;

      for (const [dx, dy] of DIRS_8) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const nIdx = ny * gw + nx;
        if (!visited[nIdx] && wheelMask[nIdx]) {
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
    }

    if (pixels.length < 6) continue;

    const bw = (maxGx - minGx + 1) * scaleX;
    const bh = (maxGy - minGy + 1) * scaleY;
    const aspect = Math.min(bw, bh) / Math.max(bw, bh);
    if (aspect < 0.55) continue;

    const estRadius = (bw + bh) * 0.25;
    if (estRadius < 8 || estRadius > srcMinDim * 0.25) continue;

    // Kết hợp tâm hộp bao và tâm khối để vòng rỗng bị khuyết nhẹ vẫn giữ đúng tâm
    const bboxCx = ((minGx + maxGx + 1) * 0.5) * scaleX;
    const bboxCy = ((minGy + maxGy + 1) * 0.5) * scaleY;
    const massCx = sumX / pixels.length;
    const massCy = sumY / pixels.length;
    const cx = massCx * 0.5 + bboxCx * 0.5;
    const cy = massCy * 0.5 + bboxCy * 0.5;

    const areaPx = pixels.length * scaleX * scaleY;
    const fillRatio = areaPx / (Math.PI * estRadius * estRadius);

    // Hình vuông đặc có fillRatio ~ 4/pi = 1.273 -> loại bỏ (nới nhẹ cho bánh/chốt r <= 22px do lượng tử lưới)
    const maxFillRatio = estRadius <= 22 ? 1.21 : 1.16;
    if (fillRatio > maxFillRatio) continue;

    // Dùng 8 cung cho r < 5.2 ô (căn lệch nửa cung theo trục 0°/45°/90° để tránh biên lượng tử lưới ở r=15..20)
    // và 16 cung cho bánh lớn hơn; loại các cung tiếp giáp trực tiếp nét khung đen đè lên mép bánh!
    const numSectors = estRadius < scaleX * 5.2 ? 8 : 16;
    const halfStep = Math.PI / numSectors;
    const measure = (stretch: [number, number, number]): number | null => {
      const sectorMaxR = new Float32Array(numSectors);
      const sectorTouchWall = new Uint8Array(numSectors);
      for (const idx of pixels) {
        const gx = idx % gw;
        const gy = (idx - gx) / gw;
        const rawX = (gx + 0.5) * scaleX - cx;
        const rawY = (gy + 0.5) * scaleY - cy;
        const dx = stretch[0] * rawX + stretch[1] * rawY;
        const dy = stretch[1] * rawX + stretch[2] * rawY;
        const d = Math.hypot(dx, dy);
        let ang = Math.atan2(dy, dx) + halfStep;
        if (ang < 0) ang += Math.PI * 2;
        if (ang >= Math.PI * 2) ang -= Math.PI * 2;
        const sector = Math.min(numSectors - 1, Math.floor((ang / (Math.PI * 2)) * numSectors));
        if (d > sectorMaxR[sector]) sectorMaxR[sector] = d;

        if (
          (gx > 0 && roleGrid[idx - 1] === 'wall') ||
          (gx + 1 < gw && roleGrid[idx + 1] === 'wall') ||
          (gy > 0 && roleGrid[idx - gw] === 'wall') ||
          (gy + 1 < gh && roleGrid[idx + gw] === 'wall')
        ) {
          sectorTouchWall[sector] = 1;
        }
      }

      let filledSectors = 0;
      let cleanSectors = 0;
      for (let s = 0; s < numSectors; s++) {
        if (sectorMaxR[s] > 0) {
          filledSectors++;
          if (!sectorTouchWall[s]) cleanSectors++;
        }
      }
      const minRequiredFilled = numSectors === 8 ? 6 : 12;
      if (filledSectors < minRequiredFilled) return null;

      // Ưu tiên kiểm tra độ tròn trên các cung tự do (không bị nét khung đen 12px đè khuyết mép)
      const minCleanForSubset = numSectors === 8 ? 4 : 9;
      const useCleanOnly = cleanSectors >= minCleanForSubset;

      let usedCount = 0;
      let sumR = 0;
      let minOuterR = Infinity;
      let maxOuterR = 0;
      for (let s = 0; s < numSectors; s++) {
        if (sectorMaxR[s] <= 0) continue;
        if (useCleanOnly && sectorTouchWall[s]) continue;
        usedCount++;
        sumR += sectorMaxR[s];
        if (sectorMaxR[s] < minOuterR) minOuterR = sectorMaxR[s];
        if (sectorMaxR[s] > maxOuterR) maxOuterR = sectorMaxR[s];
      }

      const meanOuterR = sumR / Math.max(1, usedCount);
      let varR = 0;
      for (let s = 0; s < numSectors; s++) {
        if (sectorMaxR[s] <= 0) continue;
        if (useCleanOnly && sectorTouchWall[s]) continue;
        const diff = sectorMaxR[s] - meanOuterR;
        varR += diff * diff;
      }
      const cvOuter = Math.sqrt(varR / Math.max(1, usedCount)) / Math.max(1, meanOuterR);
      // Hình vuông có tỷ lệ max/min ~ 1.41, tam giác ~ 2.0; 8 cung lệch pha tách sạch vuông (<1.38) và giữ tròn r=10..32
      const maxRadiusRatio = numSectors === 8 ? (estRadius <= 15 ? 1.58 : 1.38) : 1.42;
      const maxCv = numSectors === 8 ? (estRadius <= 15 ? 0.21 : 0.16) : 0.17;
      if (cvOuter > maxCv || maxOuterR / Math.max(1, minOuterR) > maxRadiusRatio) return null;

      return aspect * Math.max(0.45, 1 - cvOuter * 2.2);
    };

    // Tay người hay vẽ chấm hơi bầu dục. Kéo hình bầu dục về hình tròn rồi đo lại; hình vuông kéo kiểu gì vẫn là vuông.
    const circularity = measure([1, 0, 1]) ?? measure(ovalToCircle(pixels, cx, cy, gw, scaleX, scaleY));
    if (circularity === null) continue;

    const clampedRadius = Math.max(minPhysR, Math.min(maxPhysR, estRadius));
    candidates.push({
      x: cx,
      y: cy,
      radius: Math.round(clampedRadius * 10) / 10,
      rawRadius: estRadius,
      circularity: Math.round(circularity * 100) / 100,
      pixelCount: pixels.length,
      score: estRadius * circularity * Math.sqrt(pixels.length)
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

/**
 * Tìm tất cả thành phần liên thông của mực đen ('wall').
 */
function findBlackComponents(
  roleGrid: InkRole[],
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): BlackComponent[] {
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  const comps: BlackComponent[] = [];

  for (let i = 0; i < gw * gh; i++) {
    if (visited[i] || roleGrid[i] !== 'wall') continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    const pixels: number[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const gx = cur % gw;
      const gy = (cur - gx) / gw;
      const sx = (gx + 0.5) * scaleX;
      const sy = (gy + 0.5) * scaleY;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
      sumX += sx;
      sumY += sy;

      for (const [dx, dy] of DIRS_8) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const nIdx = ny * gw + nx;
        if (!visited[nIdx] && roleGrid[nIdx] === 'wall') {
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
    }

    if (pixels.length < 1) continue;
    comps.push({
      pixels,
      minX,
      maxX,
      minY,
      maxY,
      centroidX: sumX / pixels.length,
      centroidY: sumY / pixels.length
    });
  }

  return comps;
}

function componentNearWheel(
  comp: BlackComponent,
  wheel: WheelCandidate,
  margin: number,
  gw: number,
  scaleX: number,
  scaleY: number
): boolean {
  const rThresh = wheel.rawRadius + margin;
  if (
    comp.maxX < wheel.x - rThresh ||
    comp.minX > wheel.x + rThresh ||
    comp.maxY < wheel.y - rThresh ||
    comp.minY > wheel.y + rThresh
  ) {
    return false;
  }
  const rSq = rThresh * rThresh;
  for (const idx of comp.pixels) {
    const gx = idx % gw;
    const gy = (idx - gx) / gw;
    const dx = (gx + 0.5) * scaleX - wheel.x;
    const dy = (gy + 0.5) * scaleY - wheel.y;
    if (dx * dx + dy * dy <= rSq) return true;
  }
  return false;
}

/**
 * Kiểm tra xem 1 chấm tím có phải là chốt giữa của 1 thanh Bập Bênh độc lập (trải dài 2 phía đối diện)
 * để tránh `selectWheelPair` ghép nhầm 2 chốt Bập Bênh rời rạc thành "xe giả khổng lồ".
 */
function isStandaloneSeesawPivot(
  dot: WheelCandidate,
  otherDot: WheelCandidate,
  blackComps: BlackComponent[],
  gw: number,
  scaleX: number,
  scaleY: number
): boolean {
  const margin = Math.max(18, dot.rawRadius * 0.9);
  const otherMargin = Math.max(18, otherDot.rawRadius * 0.9);
  let leftExt = 0;
  let rightExt = 0;
  let topExt = 0;
  let botExt = 0;

  for (const comp of blackComps) {
    if (!componentNearWheel(comp, dot, margin, gw, scaleX, scaleY)) continue;
    if (componentNearWheel(comp, otherDot, otherMargin, gw, scaleX, scaleY)) return false;
    const diag = Math.hypot(comp.maxX - comp.minX, comp.maxY - comp.minY);
    if (diag < 20 || diag > 360) continue;
    leftExt = Math.max(leftExt, dot.x - comp.minX);
    rightExt = Math.max(rightExt, comp.maxX - dot.x);
    topExt = Math.max(topExt, dot.y - comp.minY);
    botExt = Math.max(botExt, comp.maxY - dot.y);
  }

  const horizBalanced = leftExt >= 24 && rightExt >= 24 && leftExt + rightExt >= 55;
  const vertBalanced = topExt >= 24 && botExt >= 24 && topExt + botExt >= 55;
  // Hỗ trợ loại trừ chốt Cửa Xoay / Con Lắc lệch tâm (thanh dọc hoặc ngang chỉ vươn mạnh 1 phía từ chốt tím)
  const oneSidedHinge =
    (Math.max(topExt, botExt) >= 48 && Math.max(leftExt, rightExt) <= 28) ||
    (Math.max(leftExt, rightExt) >= 48 && Math.max(topExt, botExt) <= 28);
  return horizBalanced || vertBalanced || oneSidedHinge;
}

/**
 * Chọn cặp 2 bánh xe hợp lý nhất (thưởng điểm mạnh khi có khung đen nối chung & ngang hàng,
 * và KHÔNG ghép nhầm 2 chốt Bập Bênh độc lập thành xe).
 */
function selectWheelPair(
  candidates: WheelCandidate[],
  blackComps: BlackComponent[],
  gw: number,
  scaleX: number,
  scaleY: number
): [WheelCandidate, WheelCandidate] | null {
  if (candidates.length < 2) return null;

  const srcW = gw * scaleX;
  const limit = Math.min(candidates.length, 8);
  let bestPair: [WheelCandidate, WheelCandidate] | null = null;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    for (let j = i + 1; j < limit; j++) {
      const a = candidates[i];
      const b = candidates[j];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      const dist = Math.hypot(dx, dy);
      const minDist = (a.rawRadius + b.rawRadius) * 1.15;
      const maxDist = Math.min(srcW * 0.65, (a.rawRadius + b.rawRadius) * 11);
      if (dist < minDist || dist > maxDist) continue;

      const sizeRatio = Math.min(a.rawRadius, b.rawRadius) / Math.max(a.rawRadius, b.rawRadius);
      if (sizeRatio < 0.45) continue;

      // Phạt cặp bánh xếp gần như thẳng đứng (thường là 2 chấm tím rời rạc)
      const slopeRatio = dy / Math.max(1, dx);
      if (slopeRatio > 1.35) continue;
      const alignBonus = Math.max(0.4, 1 - slopeRatio * 0.45);

      const avgR = (a.rawRadius + b.rawRadius) * 0.5;
      const margin = Math.max(20, avgR * 0.85);
      let hasSharedBridge = false;
      for (const comp of blackComps) {
        if (
          componentNearWheel(comp, a, margin, gw, scaleX, scaleY) &&
          componentNearWheel(comp, b, margin, gw, scaleX, scaleY)
        ) {
          hasSharedBridge = true;
          break;
        }
      }

      // Nếu không có thanh đen nối chung và 1 trong 2 chấm là chốt giữa của Bập Bênh độc lập -> bỏ qua cặp này!
      if (
        !hasSharedBridge &&
        (isStandaloneSeesawPivot(a, b, blackComps, gw, scaleX, scaleY) ||
          isStandaloneSeesawPivot(b, a, blackComps, gw, scaleX, scaleY))
      ) {
        continue;
      }

      const bridgeBonus = hasSharedBridge ? 2.2 : 1.0;
      const pairScore = (a.score + b.score) * sizeRatio * alignBonus * bridgeBonus;
      if (pairScore > bestScore) {
        bestScore = pairScore;
        bestPair = [a, b];
      }
    }
  }

  if (!bestPair) return null;
  return bestPair[0].x <= bestPair[1].x ? bestPair : [bestPair[1], bestPair[0]];
}

/**
 * Chuyển tập pixel khung xe thành danh sách hình chữ nhật lồi gọn (KHÔNG cắt cụt ở 32 mảnh —
 * tự tăng bước gộp hàng khi khung lớn để luôn giữ trọn vẹn toàn bộ khung xe).
 */
function buildChassisRects(
  chassisMask: Uint8Array,
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): ChassisRect[] {
  interface GridRun {
    x0: number;
    x1: number;
    origX0: number;
    origX1: number;
    y0: number;
    y1: number;
  }

  const buildWithStride = (stride: number): GridRun[] => {
    const runs: GridRun[] = [];
    for (let y = 0; y < gh; y += stride) {
      const yEnd = Math.min(gh - 1, y + stride - 1);
      let x = 0;
      while (x < gw) {
        let hit = false;
        for (let yy = y; yy <= yEnd; yy++) {
          if (chassisMask[yy * gw + x]) {
            hit = true;
            break;
          }
        }
        if (!hit) {
          x++;
          continue;
        }
        const start = x;
        while (x < gw) {
          let colHit = false;
          for (let yy = y; yy <= yEnd; yy++) {
            if (chassisMask[yy * gw + x]) {
              colHit = true;
              break;
            }
          }
          if (!colHit) break;
          x++;
        }
        runs.push({ x0: start, x1: x - 1, origX0: start, origX1: x - 1, y0: y, y1: yEnd });
      }
    }

    const merged: GridRun[] = [];
    for (const run of runs) {
      let attached = false;
      for (let i = merged.length - 1; i >= 0; i--) {
        const m = merged[i];
        if (m.y1 !== run.y0 - 1) continue;
        // So sánh với biên gốc origX0/origX1 để tránh hộp bị trôi phình trên khung xiên/tam giác
        if (Math.abs(m.origX0 - run.x0) <= 2 && Math.abs(m.origX1 - run.x1) <= 2) {
          m.x0 = Math.min(m.x0, run.x0);
          m.x1 = Math.max(m.x1, run.x1);
          m.y1 = run.y1;
          attached = true;
          break;
        }
      }
      if (!attached) {
        merged.push({ ...run });
      }
    }
    return merged;
  };

  let finalRuns = buildWithStride(1);
  for (let stride = 2; finalRuns.length > 26 && stride <= 8; stride++) {
    finalRuns = buildWithStride(stride);
  }

  return finalRuns.map((r) => {
    const rawW = (r.x1 - r.x0 + 1) * scaleX;
    const rawH = (r.y1 - r.y0 + 1) * scaleY;
    const cx = ((r.x0 + r.x1 + 1) * 0.5) * scaleX;
    const cy = ((r.y0 + r.y1 + 1) * 0.5) * scaleY;
    return {
      x: Math.round(cx * 10) / 10,
      y: Math.round(cy * 10) / 10,
      width: Math.max(10, Math.round(rawW * 10) / 10),
      height: Math.max(10, Math.round(rawH * 10) / 10)
    };
  });
}

/**
 * Tạo khung nối mặc định giữa 2 bánh (đúng chiều dài cơ sở wheelbase & góc nghiêng trục bánh).
 */
function buildFallbackChassis(w1: WheelSpec, w2: WheelSpec): ChassisRect[] {
  const dx = w2.x - w1.x;
  const dy = w2.y - w1.y;
  const span = Math.max(40, Math.hypot(dx, dy));
  const angle = Math.atan2(dy, dx);
  const nx = Math.sin(angle);
  const ny = -Math.cos(angle);
  const lift = Math.min(w1.radius, w2.radius) * 0.25;
  const cx = (w1.x + w2.x) * 0.5 + nx * lift;
  const cy = (w1.y + w2.y) * 0.5 + ny * lift;
  return [
    {
      x: Math.round(cx * 10) / 10,
      y: Math.round(cy * 10) / 10,
      width: Math.round(span * 10) / 10,
      height: 14,
      angle: Math.round(angle * 1000) / 1000
    }
  ];
}

/**
 * Tách cục bộ khung xe khi người dùng vẽ xe đậu trực tiếp chạm đường đen (Car ROI dọc trục bánh):
 * cắt tại mặt đường rồi BFS chỉ từ các pixel chạm bánh w1/w2 để KHÔNG hàn nhầm trần hầm/tường gần đó!
 */
function extractRoadDetachedChassisPixels(
  comp: BlackComponent,
  w1: WheelCandidate,
  w2: WheelCandidate,
  touchMargin: number,
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number
): number[] {
  const dx = w2.x - w1.x;
  const dy = w2.y - w1.y;
  const wheelbase = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / wheelbase;
  const uy = dy / wheelbase;
  // Pháp tuyến hướng xuống dưới theo hệ trục bánh (+Y màn hình)
  const downX = -uy;
  const downY = ux;
  const avgR = (w1.rawRadius + w2.rawRadius) * 0.5;

  const xMin = -avgR * 0.85;
  const xMax = wheelbase + avgR * 0.85;
  const yTop = -Math.max(wheelbase * 1.15, avgR * 4.2);
  // Cắt ngang ngay trên đường tiếp đất đáy bánh (chừa lại hoàn toàn mặt đường ở yLocal > 0.45 * avgR)
  const yBot = avgR * 0.42;

  const roiMask = new Uint8Array(gw * gh);
  const visited = new Uint8Array(gw * gh);
  const queue: number[] = [];
  const r1Sq = (w1.rawRadius + touchMargin) * (w1.rawRadius + touchMargin);
  const r2Sq = (w2.rawRadius + touchMargin) * (w2.rawRadius + touchMargin);

  for (const idx of comp.pixels) {
    const gx = idx % gw;
    const gy = (idx - gx) / gw;
    const worldX = (gx + 0.5) * scaleX;
    const worldY = (gy + 0.5) * scaleY;
    const px = worldX - w1.x;
    const py = worldY - w1.y;
    const along = px * ux + py * uy;
    const down = px * downX + py * downY;
    if (along >= xMin && along <= xMax && down >= yTop && down <= yBot) {
      roiMask[idx] = 1;
      const d1Sq = (worldX - w1.x) * (worldX - w1.x) + (worldY - w1.y) * (worldY - w1.y);
      const d2Sq = (worldX - w2.x) * (worldX - w2.x) + (worldY - w2.y) * (worldY - w2.y);
      if (d1Sq <= r1Sq || d2Sq <= r2Sq) {
        visited[idx] = 1;
        queue.push(idx);
      }
    }
  }

  let head = 0;
  const picked: number[] = [];
  while (head < queue.length) {
    const cur = queue[head++];
    picked.push(cur);
    const gx = cur % gw;
    const gy = (cur - gx) / gw;
    for (const [ox, oy] of DIRS_8) {
      const nx = gx + ox;
      const ny = gy + oy;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const nIdx = ny * gw + nx;
      if (!visited[nIdx] && roiMask[nIdx]) {
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }
  return picked;
}

/**
 * Dùng PCA 2x2 trích xuất tâm, góc nghiêng, chiều dài & độ dày của 1 thanh bập bênh gắn ĐÚNG 1 chấm tím đơn.
 * Gộp cả 2 nửa thanh đen bị chấm tím cắt ngang ở giữa, và loại trừ thanh chạm >= 2 chấm tím (khung xe 2 bánh!).
 */
function extractSeesawsFromRemainingDots(
  remainingDots: WheelCandidate[],
  allDots: WheelCandidate[],
  blackComps: BlackComponent[],
  usedCompSet: Set<BlackComponent>,
  staticRoleGrid: InkRole[],
  gw: number,
  scaleX: number,
  scaleY: number
): { seesaws: DetectedSeesaw[]; seesawMask: Uint8Array } {
  const seesaws: DetectedSeesaw[] = [];
  const seesawMask = new Uint8Array(staticRoleGrid.length);

  for (const dot of remainingDots) {
    if (seesaws.length >= 6) break;
    const touchMargin = Math.max(18, dot.rawRadius * 0.9);

    // Tìm tất cả mảnh thanh đen chạm DUY NHẤT chấm tím `dot` (hỗ trợ chấm tím vẽ đè cắt đôi thanh ở giữa!)
    const matchedComps: BlackComponent[] = [];
    for (const comp of blackComps) {
      if (usedCompSet.has(comp)) continue;
      if (!componentNearWheel(comp, dot, touchMargin, gw, scaleX, scaleY)) continue;

      const spanW = comp.maxX - comp.minX;
      const spanH = comp.maxY - comp.minY;
      const diag = Math.hypot(spanW, spanH);
      // Không gom cả nền sàn rộng toàn trang (> 380px)
      if (diag < 22 || diag > 380) continue;

      // Nếu thanh đen này chạm thêm 1 chấm tím KHÁC (vd: khung xe 2 bánh khi tắt Draw & Weld) -> KHÔNG phải bập bênh đơn!
      const touchesAnotherDot = allDots.some(
        (other) =>
          other !== dot &&
          componentNearWheel(comp, other, Math.max(18, other.rawRadius * 0.9), gw, scaleX, scaleY)
      );
      if (touchesAnotherDot) continue;

      matchedComps.push(comp);
    }

    if (matchedComps.length === 0) continue;

    // Gộp pixel của các nửa thanh (tối đa 2 mảnh nếu chốt tím cắt đôi thanh)
    const mergedPixels: number[] = [];
    let sumX = 0;
    let sumY = 0;
    for (const comp of matchedComps) {
      for (const idx of comp.pixels) {
        mergedPixels.push(idx);
        const gx = idx % gw;
        const gy = (idx - gx) / gw;
        sumX += (gx + 0.5) * scaleX;
        sumY += (gy + 0.5) * scaleY;
      }
    }
    if (mergedPixels.length < 10) continue;

    // Tính PCA 2x2 tìm trục chính thanh bập bênh
    const cx = sumX / mergedPixels.length;
    const cy = sumY / mergedPixels.length;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const idx of mergedPixels) {
      const gx = idx % gw;
      const gy = (idx - gx) / gw;
      const dx = (gx + 0.5) * scaleX - cx;
      const dy = (gy + 0.5) * scaleY - cy;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const vx = -uy;
    const vy = ux;

    let minAlong = Infinity;
    let maxAlong = -Infinity;
    let minPerp = Infinity;
    let maxPerp = -Infinity;
    for (const idx of mergedPixels) {
      const gx = idx % gw;
      const gy = (idx - gx) / gw;
      const dx = (gx + 0.5) * scaleX - cx;
      const dy = (gy + 0.5) * scaleY - cy;
      const along = dx * ux + dy * uy;
      const perp = dx * vx + dy * vy;
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
      if (perp < minPerp) minPerp = perp;
      if (perp > maxPerp) maxPerp = perp;
    }

    const length = maxAlong - minAlong + scaleX;
    const thickness = Math.max(12, Math.min(36, maxPerp - minPerp + scaleY * 0.5));
    // Thanh hợp lệ: dài 48..420px, dạng thanh thon (dài >= 2.0 * dày) và chốt tím nằm sát thân thanh
    if (length < 48 || length > 420 || length < thickness * 2.0) continue;

    const pivotPerp = Math.abs((dot.x - cx) * vx + (dot.y - cy) * vy);
    const pivotAlong = (dot.x - cx) * ux + (dot.y - cy) * uy;
    if (pivotPerp > thickness + dot.rawRadius + 14) continue;
    if (pivotAlong < minAlong - dot.rawRadius - 12 || pivotAlong > maxAlong + dot.rawRadius + 12) {
      continue;
    }

    const midAlong = (minAlong + maxAlong) * 0.5;
    const barCx = cx + ux * midAlong;
    const barCy = cy + uy * midAlong;
    const pivotOffset = Math.hypot(dot.x - barCx, dot.y - barCy);
    const pivotOffsetRatio = pivotOffset / Math.max(1, length * 0.5);
    const kind: 'seesaw' | 'hinge' = pivotOffsetRatio >= 0.42 ? 'hinge' : 'seesaw';

    for (const comp of matchedComps) {
      usedCompSet.add(comp);
      for (const idx of comp.pixels) {
        staticRoleGrid[idx] = 'none';
        seesawMask[idx] = 1;
      }
    }

    seesaws.push({
      pivotX: Math.round(dot.x * 10) / 10,
      pivotY: Math.round(dot.y * 10) / 10,
      pivotRadius: Math.max(8, Math.min(26, Math.round(dot.radius * 10) / 10)),
      cx: Math.round(barCx * 10) / 10,
      cy: Math.round(barCy * 10) / 10,
      length: Math.round(length * 10) / 10,
      thickness: Math.round(thickness * 10) / 10,
      angle: Math.round(angle * 1000) / 1000,
      kind
    });
  }

  return { seesaws, seesawMask };
}

/**
 * Trích xuất xe ghép (2 bánh màu tím + khung mực đen nối) VÀ cơ cấu Bập Bênh (1 chấm tím + thanh đen),
 * đồng thời loại toàn bộ pixel động khỏi lưới tường tĩnh.
 */
export function extractVehicleFromGrid(
  cleanedGrid: InkRole[],
  gw: number,
  gh: number,
  scaleX: number,
  scaleY: number,
  detectVehicle = true
): VehicleExtractionResult {
  const staticRoleGrid = cleanedGrid.slice();

  const wheelCandidates = findWheelCandidates(cleanedGrid, gw, gh, scaleX, scaleY);
  if (wheelCandidates.length === 0) {
    return { vehicle: null, seesaws: [], staticRoleGrid };
  }

  const blackComps = findBlackComponents(cleanedGrid, gw, gh, scaleX, scaleY);
  const usedBlackComps = new Set<BlackComponent>();
  let vehicle: DetectedVehicle | null = null;
  const usedWheelDots = new Set<WheelCandidate>();

  const wheelsPair =
    detectVehicle && wheelCandidates.length >= 2
      ? selectWheelPair(wheelCandidates, blackComps, gw, scaleX, scaleY)
      : null;

  if (wheelsPair) {
    const [w1, w2] = wheelsPair;
    usedWheelDots.add(w1);
    usedWheelDots.add(w2);
    const axleDx = w2.x - w1.x;
    const axleDy = w2.y - w1.y;
    const wheelbase = Math.max(1, Math.hypot(axleDx, axleDy));
    const downX = -axleDy / wheelbase;
    const downY = axleDx / wheelbase;
    const avgR = (w1.rawRadius + w2.rawRadius) * 0.5;
    const touchMargin = Math.max(20, avgR * 0.85);

    const chassisMask = new Uint8Array(gw * gh);
    let chassisPixels = 0;
    let sumX = 0;
    let sumY = 0;

    const markChassisPixel = (idx: number): void => {
      if (chassisMask[idx]) return;
      chassisMask[idx] = 1;
      staticRoleGrid[idx] = 'none'; // Tách hoàn toàn khỏi tường tĩnh!
      chassisPixels++;
      const gx = idx % gw;
      const gy = (idx - gx) / gw;
      sumX += (gx + 0.5) * scaleX;
      sumY += (gy + 0.5) * scaleY;
    };

    for (const comp of blackComps) {
      const nearW1 = componentNearWheel(comp, w1, touchMargin, gw, scaleX, scaleY);
      const nearW2 = componentNearWheel(comp, w2, touchMargin, gw, scaleX, scaleY);
      if (!nearW1 && !nearW2) continue;

      // Chiếu tọa độ theo pháp tuyến trục bánh để hỗ trợ xe vẽ nghiêng trên dốc (lên tới 53°)
      let minDown = Infinity;
      let maxDown = -Infinity;
      for (const idx of comp.pixels) {
        const gx = idx % gw;
        const gy = (idx - gx) / gw;
        const d = ((gx + 0.5) * scaleX - w1.x) * downX + ((gy + 0.5) * scaleY - w1.y) * downY;
        if (d < minDown) minDown = d;
        if (d > maxDown) maxDown = d;
      }
      const centroidDown = (comp.centroidX - w1.x) * downX + (comp.centroidY - w1.y) * downY;

      // Nếu toàn bộ component nằm bên dưới đáy bánh xe -> đây là mặt đường, không phải khung xe
      if (minDown > avgR * 0.45) continue;

      const compW = comp.maxX - comp.minX;
      const compH = comp.maxY - comp.minY;

      // Phần cản / đầu khung nhỏ bị bánh tím cắt tách rời ở rìa 1 bên bánh
      if (nearW1 !== nearW2) {
        const isSmallFender =
          compW <= Math.max(avgR * 2.2, wheelbase * 0.45) &&
          compH <= avgR * 2.4 &&
          maxDown <= avgR * 0.4;
        if (isSmallFender) {
          usedBlackComps.add(comp);
          for (const idx of comp.pixels) markChassisPixel(idx);
        }
        continue;
      }

      const isStandaloneChassis =
        compW <= Math.max(wheelbase * 2.5, wheelbase + avgR * 5) &&
        compH <= Math.max(wheelbase * 1.9, 240) &&
        centroidDown <= avgR * 0.5;

      if (isStandaloneChassis) {
        usedBlackComps.add(comp);
        for (const idx of comp.pixels) markChassisPixel(idx);
      } else {
        // Trường hợp người dùng vẽ xe đậu trực tiếp chạm đường đen -> tách cục bộ phần thân xe nối bánh
        const localPixels = extractRoadDetachedChassisPixels(
          comp,
          w1,
          w2,
          touchMargin,
          gw,
          gh,
          scaleX,
          scaleY
        );
        if (localPixels.length >= 6) {
          for (const idx of localPixels) markChassisPixel(idx);
        }
      }
    }

    const wheelsOut: [WheelSpec, WheelSpec] = [
      { x: w1.x, y: w1.y, radius: w1.radius, circularity: w1.circularity },
      { x: w2.x, y: w2.y, radius: w2.radius, circularity: w2.circularity }
    ];

    const hasDrawnChassis = chassisPixels >= 6;
    const chassisRects = hasDrawnChassis
      ? buildChassisRects(chassisMask, gw, gh, scaleX, scaleY)
      : buildFallbackChassis(wheelsOut[0], wheelsOut[1]);

    const chassisCentroid: Point2D = hasDrawnChassis
      ? { x: sumX / chassisPixels, y: sumY / chassisPixels }
      : { x: (w1.x + w2.x) * 0.5, y: (w1.y + w2.y) * 0.5 - avgR * 0.25 };

    vehicle = {
      wheels: wheelsOut,
      chassisRects,
      chassisCentroid,
      chassisPixels,
      hasDrawnChassis
    };
  }

  // Các chấm tím đơn còn lại (không ghép thành cặp bánh xe) + thanh đen chạm duy nhất chốt đó -> Cơ cấu Bập Bênh động!
  const remainingDots = wheelCandidates.filter((c) => !usedWheelDots.has(c));
  const { seesaws, seesawMask } = extractSeesawsFromRemainingDots(
    remainingDots,
    wheelCandidates,
    blackComps,
    usedBlackComps,
    staticRoleGrid,
    gw,
    scaleX,
    scaleY
  );

  return {
    vehicle,
    seesaws,
    staticRoleGrid,
    seesawMask: seesaws.length > 0 ? seesawMask : undefined
  };
}
