/**
 * Tiện ích đồ họa & Camera A4 + Auto-Shutter tách khỏi main.ts (v6).
 * Tích hợp trực tiếp CvWorkerClient để bám 4 góc A4 real-time mà không chặn UI thread.
 */

import { smoothQuadCorners, type QuadCorners } from '../vision/homography';
import type { CvWorkerClient } from '../vision/cvWorkerClient';

export function drawVideoCoverToContext(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number
): boolean {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return false;

  const targetRatio = targetW / targetH;
  const videoRatio = vw / vh;
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;

  if (videoRatio > targetRatio) {
    sw = vh * targetRatio;
    sx = (vw - sw) * 0.5;
  } else {
    sh = vw / targetRatio;
    sy = (vh - sh) * 0.5;
  }

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
  return true;
}

export function drawContainOnDarkDesk(
  source: CanvasImageSource,
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number
): void {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, targetW, targetH);

  let sw = targetW;
  let sh = targetH;
  if (source instanceof HTMLImageElement) {
    sw = source.naturalWidth || source.width;
    sh = source.naturalHeight || source.height;
  } else if (source instanceof HTMLCanvasElement) {
    sw = source.width;
    sh = source.height;
  } else if (source instanceof HTMLVideoElement) {
    sw = source.videoWidth || targetW;
    sh = source.videoHeight || targetH;
  }
  if (sw <= 0 || sh <= 0) {
    ctx.drawImage(source, 0, 0, targetW, targetH);
    return;
  }

  const scale = Math.min(targetW / sw, targetH / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  const dx = (targetW - dw) * 0.5;
  const dy = (targetH - dh) * 0.5;
  ctx.drawImage(source, dx, dy, dw, dh);
}

export function isQuadConvex(quad: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 25) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

export function renderQuadLoupeCanvas(
  sourceCanvas: HTMLCanvasElement,
  loupeCanvas: HTMLCanvasElement,
  cornerX: number,
  cornerY: number
): void {
  const ctx = loupeCanvas.getContext('2d');
  if (!ctx) return;
  const size = loupeCanvas.width;
  const zoom = 2.5;
  const srcSpan = size / zoom;
  const reqSx = cornerX - srcSpan * 0.5;
  const reqSy = cornerY - srcSpan * 0.5;

  const clampedSx = Math.max(0, reqSx);
  const clampedSy = Math.max(0, reqSy);
  const clampedEx = Math.min(sourceCanvas.width, reqSx + srcSpan);
  const clampedEy = Math.min(sourceCanvas.height, reqSy + srcSpan);
  const clampedSw = clampedEx - clampedSx;
  const clampedSh = clampedEy - clampedSy;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = false;
  if (clampedSw > 0 && clampedSh > 0) {
    ctx.drawImage(
      sourceCanvas,
      clampedSx,
      clampedSy,
      clampedSw,
      clampedSh,
      (clampedSx - reqSx) * zoom,
      (clampedSy - reqSy) * zoom,
      clampedSw * zoom,
      clampedSh * zoom
    );
  }

  const mid = size * 0.5;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(mid - 16, mid);
  ctx.lineTo(mid + 16, mid);
  ctx.moveTo(mid, mid - 16);
  ctx.lineTo(mid, mid + 16);
  ctx.stroke();

  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(mid, mid, 2.5, 0, Math.PI * 2);
  ctx.fill();

  loupeCanvas.classList.toggle('anchor-left', cornerX > sourceCanvas.width * 0.5);
  loupeCanvas.classList.remove('hidden');
}

export interface CameraQuadLoopDeps {
  cvClient: CvWorkerClient;
  video: HTMLVideoElement;
  scratchCanvas: HTMLCanvasElement;
  scratchCtx: CanvasRenderingContext2D;
  quadSvg: SVGSVGElement;
  quadPoly: SVGPolygonElement;
  guideEl: HTMLElement;
  statusEl: HTMLElement;
  isActive: () => boolean;
  isAutoHomography: () => boolean;
  isAutoShutter: () => boolean;
  onQuadUpdate: (quad: QuadCorners | null) => void;
  onAutoCapture: () => void;
}

export class CameraQuadLoop {
  private timer: number | null = null;
  private liveQuad: QuadCorners | null = null;
  private prevShutterQuad: QuadCorners | null = null;
  private stableTicks = 0;
  private inFlight = false;
  private readonly deps: CameraQuadLoopDeps;

  constructor(deps: CameraQuadLoopDeps) {
    this.deps = deps;
  }

  public getLiveQuad(): QuadCorners | null {
    return this.liveQuad;
  }

  public start(): void {
    this.stop(false);
    this.prevShutterQuad = null;
    this.stableTicks = 0;

    this.timer = window.setInterval(() => {
      void this.tick();
    }, 280);
  }

  private async tick(): Promise<void> {
    const d = this.deps;
    if (!d.isActive() || d.video.videoWidth === 0 || !d.isAutoHomography()) {
      this.stableTicks = 0;
      this.prevShutterQuad = null;
      d.quadSvg.classList.add('hidden');
      d.quadPoly.classList.remove('locking');
      d.guideEl.innerHTML = `<span>Đặt tờ giấy A4 trên nền bàn tối — Nhấn "Chụp &amp; Quét"</span>`;
      return;
    }
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      drawVideoCoverToContext(d.video, d.scratchCtx, d.scratchCanvas.width, d.scratchCanvas.height);
      const frame = d.scratchCtx.getImageData(0, 0, d.scratchCanvas.width, d.scratchCanvas.height);
      const det = await d.cvClient.detectQuad(frame, 'camera-quad');
      if (!det || !d.isActive() || !d.isAutoHomography()) return;

      if (det.found) {
        this.liveQuad = smoothQuadCorners(this.liveQuad, det.corners, 0.35);
        d.onQuadUpdate(this.liveQuad);

        if (d.isAutoShutter() && det.confidence >= 0.8 && det.areaRatio >= 0.2 && det.areaRatio <= 0.9) {
          let maxDelta = 999;
          if (this.prevShutterQuad && this.liveQuad) {
            maxDelta = 0;
            for (let i = 0; i < 4; i++) {
              maxDelta = Math.max(
                maxDelta,
                Math.hypot(
                  this.liveQuad[i].x - this.prevShutterQuad[i].x,
                  this.liveQuad[i].y - this.prevShutterQuad[i].y
                )
              );
            }
          }
          this.prevShutterQuad = this.liveQuad
            ? (this.liveQuad.map((p) => ({ ...p })) as QuadCorners)
            : null;

          if (maxDelta < 9) {
            this.stableTicks++;
            const pct = Math.min(100, Math.round((this.stableTicks / 3) * 100));
            d.quadPoly.classList.add('locking');
            d.guideEl.innerHTML = `<span>Đang khóa A4 rảnh tay: giữ yên... ${pct}%</span>`;
            d.statusEl.textContent = `Auto-Shutter: giữ yên tờ A4 (${pct}%)...`;
            if (this.stableTicks >= 3) {
              this.stableTicks = 0;
              d.quadPoly.classList.remove('locking');
              d.onAutoCapture();
            }
          } else {
            this.stableTicks = 0;
            d.quadPoly.classList.remove('locking');
            d.guideEl.innerHTML = `<span>Đã thấy tờ A4 (${Math.round(det.confidence * 100)}%) — Giữ yên để tự chụp</span>`;
          }
        } else if (det.areaRatio < 0.2) {
          this.stableTicks = 0;
          d.quadPoly.classList.remove('locking');
          d.guideEl.innerHTML = `<span>Đưa tờ giấy A4 lại gần khung hình hơn</span>`;
        } else {
          this.stableTicks = 0;
          this.prevShutterQuad = null;
          d.quadPoly.classList.remove('locking');
          d.guideEl.innerHTML = `<span>Đã thấy tờ A4 (${Math.round(det.confidence * 100)}%) — Nhấn "Chụp &amp; Quét"</span>`;
          d.statusEl.textContent = `Camera bám 4 góc A4 tự động (tin cậy ${Math.round(det.confidence * 100)}%).`;
        }
      } else {
        this.stableTicks = 0;
        this.prevShutterQuad = null;
        d.quadPoly.classList.remove('locking');
        d.quadSvg.classList.add('hidden');
        d.guideEl.innerHTML = `<span>Đặt tờ giấy A4 trên nền bàn tối — Tự động bám 4 góc</span>`;
      }
    } finally {
      this.inFlight = false;
    }
  }

  public stop(resetQuad = true): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.stableTicks = 0;
    this.prevShutterQuad = null;
    this.deps.quadPoly.classList.remove('locking');
    if (resetQuad) {
      this.liveQuad = null;
      this.deps.onQuadUpdate(null);
      this.deps.quadSvg.classList.add('hidden');
    }
  }
}
