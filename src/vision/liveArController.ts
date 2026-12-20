/**
 * Bộ điều khiển chế độ Live-AR (miễn nhiễm auto-exposure & chống deadlock ánh sáng):
 * - Quét lại nền giấy mỗi ~1 giây để người dùng đặt thêm bút/thước thật lên tờ A4
 *   (hoặc vẽ thêm cầu trên giấy ảo) ngay trong lúc viên bi / xe đang lăn.
 * - Dùng area-averaging thumbnail 64x44 + chuẩn hóa trừ trung bình (zero-mean)
 *   để chống nhiễu chớp sáng (auto-exposure flicker) và không bỏ sót nét mảnh.
 * - Máy trạng thái 2 tầng (so với baseline + so với khung liền trước) để tạm bỏ qua bàn tay
 *   đang chuyển động nhưng tự động thoát deadlock nếu ánh sáng phòng / vật lớn đã đứng yên.
 */

import type { ImageLike } from './homography';

export type LiveArFrameStatus = 'updated' | 'unchanged' | 'motion-occluded';

export interface MotionMetrics {
  meanDiff: number;
  changedRatio: number;
  /** Hệ số tương quan cấu trúc Pearson (-1..1): cao khi chỉ đổi sáng phòng, thấp khi bị bàn tay che */
  correlation?: number;
}

export interface LiveArEvaluation {
  status: LiveArFrameStatus;
  metrics: MotionMetrics;
}

export interface LiveArAnalyzerOptions {
  /** Ngưỡng tối thiểu để xem là có thay đổi thật (tránh nhiễu cảm biến camera) */
  minChangedRatio?: number;
  minMeanDiff?: number;
  /** Ngưỡng quá lớn báo hiệu bàn tay/vật lớn đang che khung camera */
  maxChangedRatio?: number;
  maxMeanDiff?: number;
  /** Bỏ qua kiểm tra che khuất (dùng cho giấy ảo không có bàn tay lướt qua) */
  ignoreOcclusion?: boolean;
  /** Chuẩn hóa độ sáng trung bình để miễn nhiễm auto-exposure (mặc định true) */
  exposureInvariant?: boolean;
}

const THUMB_W = 64;
const THUMB_H = 44;

/**
 * Rút gọn khung hình thành thumbnail độ sáng 64x44 bằng lấy trung bình 2x2 điểm trong mỗi ô
 * (tránh lọt khe nét mảnh 6–10px như point-sampling đơn).
 */
export function sampleLumaThumbnail(img: ImageLike): Uint8Array {
  const thumb = new Uint8Array(THUMB_W * THUMB_H);
  const scaleX = img.width / THUMB_W;
  const scaleY = img.height / THUMB_H;
  const maxX = img.width - 1;
  const maxY = img.height - 1;
  const data = img.data;

  for (let y = 0; y < THUMB_H; y++) {
    const sy0 = Math.min(maxY, Math.floor((y + 0.25) * scaleY));
    const sy1 = Math.min(maxY, Math.floor((y + 0.75) * scaleY));
    for (let x = 0; x < THUMB_W; x++) {
      const sx0 = Math.min(maxX, Math.floor((x + 0.25) * scaleX));
      const sx1 = Math.min(maxX, Math.floor((x + 0.75) * scaleX));

      const i00 = (sy0 * img.width + sx0) * 4;
      const i10 = (sy0 * img.width + sx1) * 4;
      const i01 = (sy1 * img.width + sx0) * 4;
      const i11 = (sy1 * img.width + sx1) * 4;

      const l00 = 0.299 * data[i00] + 0.587 * data[i00 + 1] + 0.114 * data[i00 + 2];
      const l10 = 0.299 * data[i10] + 0.587 * data[i10 + 1] + 0.114 * data[i10 + 2];
      const l01 = 0.299 * data[i01] + 0.587 * data[i01 + 1] + 0.114 * data[i01 + 2];
      const l11 = 0.299 * data[i11] + 0.587 * data[i11 + 1] + 0.114 * data[i11 + 2];

      // Giữ giá trị nhỏ nhất kết hợp trung bình để các cây bút/nét vẽ mảnh nổi bật rõ ràng
      const avg = (l00 + l10 + l01 + l11) * 0.25;
      const minL = Math.min(l00, l10, l01, l11);
      thumb[y * THUMB_W + x] = Math.round(avg * 0.55 + minL * 0.45);
    }
  }
  return thumb;
}

/**
 * Tính độ khác biệt giữa 2 thumbnail độ sáng + tương quan cấu trúc Pearson.
 * Khi `exposureInvariant = true`, chuẩn hóa cả hệ số khuếch đại (gain) và độ lệch (offset)
 * cho trôi phơi sáng tự nhiên (|shift| <= 36) để không bị vách nhảy AE.
 */
export function computeMotionMetrics(
  prev: Uint8Array,
  next: Uint8Array,
  exposureInvariant = true
): MotionMetrics {
  const len = Math.min(prev.length, next.length);
  if (len === 0) return { meanDiff: 0, changedRatio: 0, correlation: 1 };

  let sumP = 0;
  let sumN = 0;
  for (let i = 0; i < len; i++) {
    sumP += prev[i];
    sumN += next[i];
  }
  const meanP = sumP / len;
  const meanN = sumN / len;

  let varP = 0;
  let varN = 0;
  let cov = 0;
  for (let i = 0; i < len; i++) {
    const dp = prev[i] - meanP;
    const dn = next[i] - meanN;
    varP += dp * dp;
    varN += dn * dn;
    cov += dp * dn;
  }

  const stdP = Math.sqrt(varP / len);
  const stdN = Math.sqrt(varN / len);
  const correlation =
    stdP < 1.5 && stdN < 1.5
      ? 1
      : stdP > 0.5 && stdN > 0.5
        ? Math.max(-1, Math.min(1, cov / Math.sqrt(varP * varN)))
        : 0;

  // Bù gain + offset cho dao động auto-exposure vừa phải (|meanShift| <= 36 & cấu trúc giữ nguyên r >= 0.85)
  const meanShift = meanN - meanP;
  let gain = 1;
  let offset = 0;
  if (exposureInvariant && Math.abs(meanShift) <= 36) {
    if (stdN > 4 && stdP > 4 && correlation >= 0.85) {
      const ratio = stdP / stdN;
      if (ratio >= 0.72 && ratio <= 1.42) {
        gain = ratio;
        offset = meanP - meanN * gain;
      } else {
        offset = -meanShift;
      }
    } else {
      offset = -meanShift;
    }
  }

  let diffSum = 0;
  let changed = 0;
  for (let i = 0; i < len; i++) {
    const adjusted = next[i] * gain + offset;
    const d = Math.abs(adjusted - prev[i]);
    diffSum += d;
    if (d >= 16) changed++;
  }

  return {
    meanDiff: Math.round((diffSum / len) * 100) / 100,
    changedRatio: Math.round((changed / len) * 1000) / 1000,
    correlation: Math.round(correlation * 1000) / 1000
  };
}

/**
 * Đánh giá khung hình Live-AR mới so với khung hình chuẩn trước đó.
 */
export function evaluateLiveArFrame(
  prevThumb: Uint8Array | null,
  nextThumb: Uint8Array,
  options?: LiveArAnalyzerOptions
): LiveArEvaluation {
  if (!prevThumb) {
    return {
      status: 'updated',
      metrics: { meanDiff: 0, changedRatio: 1 }
    };
  }

  const metrics = computeMotionMetrics(
    prevThumb,
    nextThumb,
    options?.exposureInvariant ?? true
  );
  const minChangedRatio = options?.minChangedRatio ?? 0.004;
  const minMeanDiff = options?.minMeanDiff ?? 0.7;
  const maxChangedRatio = options?.maxChangedRatio ?? 0.44;
  const maxMeanDiff = options?.maxMeanDiff ?? 34;

  if (
    !options?.ignoreOcclusion &&
    (metrics.changedRatio > maxChangedRatio || metrics.meanDiff > maxMeanDiff)
  ) {
    return { status: 'motion-occluded', metrics };
  }

  // Dùng AND cho unchanged (nghĩa là cập nhật khi ĐẠT 1 trong 2 ngưỡng changedRatio hoặc meanDiff)
  if (metrics.changedRatio < minChangedRatio && metrics.meanDiff < minMeanDiff) {
    return { status: 'unchanged', metrics };
  }

  return { status: 'updated', metrics };
}

export interface LiveArControllerConfig {
  intervalMs?: number;
  onTick: () => void;
}

/**
 * Bộ hẹn giờ Live-AR gọn nhẹ, chống chồng chéo và tự thoát deadlock khi ánh sáng đổi ổn định.
 */
export class LiveArController {
  private intervalMs: number;
  private readonly onTick: () => void;
  private timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  private running = false;
  private lastCommittedThumb: Uint8Array | null = null;
  private lastRawThumb: Uint8Array | null = null;
  private occludedStableStreak = 0;
  private tickCount = 0;
  private updateCount = 0;

  constructor(config: LiveArControllerConfig) {
    this.intervalMs = Math.max(400, Math.min(3000, config.intervalMs ?? 1000));
    this.onTick = config.onTick;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNext();
  }

  public stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      globalThis.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public setIntervalMs(ms: number): void {
    this.intervalMs = Math.max(400, Math.min(3000, ms));
    if (this.running) {
      if (this.timerId !== null) globalThis.clearTimeout(this.timerId);
      this.scheduleNext();
    }
  }

  public getIntervalMs(): number {
    return this.intervalMs;
  }

  public resetBaseline(img?: ImageLike): void {
    const thumb = img ? sampleLumaThumbnail(img) : null;
    this.lastCommittedThumb = thumb;
    this.lastRawThumb = thumb;
    this.occludedStableStreak = 0;
  }

  public evaluateAndCommit(
    img: ImageLike,
    options?: LiveArAnalyzerOptions
  ): LiveArEvaluation {
    this.tickCount++;
    const nextThumb = sampleLumaThumbnail(img);
    const result = evaluateLiveArFrame(this.lastCommittedThumb, nextThumb, options);

    if (result.status === 'motion-occluded') {
      // Chỉ thoát deadlock khi cảnh mới đứng yên 2 tick LIÊN TIẾP VÀ giữ được cấu trúc bản vẽ (Pearson r >= 0.72),
      // tức là đổi ánh sáng phòng đột ngột — còn bàn tay dừng 1-2s trên tờ giấy (r < 0.72) sẽ KHÔNG bị commit thành bẫy!
      const isLightingShift = (result.metrics.correlation ?? 0) >= 0.72;
      if (isLightingShift && this.lastRawThumb) {
        const interFrame = computeMotionMetrics(this.lastRawThumb, nextThumb, true);
        if (interFrame.changedRatio < 0.03 && interFrame.meanDiff < 3.0) {
          this.occludedStableStreak++;
        } else {
          this.occludedStableStreak = 0;
        }
      } else {
        this.occludedStableStreak = 0;
      }
      this.lastRawThumb = nextThumb;

      if (this.occludedStableStreak >= 2) {
        this.lastCommittedThumb = nextThumb;
        this.occludedStableStreak = 0;
        this.updateCount++;
        return { status: 'updated', metrics: result.metrics };
      }
      return result;
    }

    this.occludedStableStreak = 0;
    this.lastRawThumb = nextThumb;

    if (result.status === 'updated') {
      this.lastCommittedThumb = nextThumb;
      this.updateCount++;
    }
    return result;
  }

  public getStats(): { tickCount: number; updateCount: number } {
    return { tickCount: this.tickCount, updateCount: this.updateCount };
  }

  private scheduleNext(): void {
    if (!this.running) return;
    if (this.timerId !== null) {
      globalThis.clearTimeout(this.timerId);
    }
    this.timerId = globalThis.setTimeout(() => {
      this.timerId = null;
      if (!this.running) return;
      try {
        this.onTick();
      } finally {
        this.scheduleNext();
      }
    }, this.intervalMs);
  }
}
