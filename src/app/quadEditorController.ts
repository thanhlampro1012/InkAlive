/**
 * Bộ điều khiển Interactive 4-Corner Homography Editor + Kính lúp Zoom 2.5× (tách khỏi main.ts).
 */

import { isQuadConvex, renderQuadLoupeCanvas } from './cameraController';
import {
  createFullFrameCorners,
  detectPaperQuad,
  orderQuadCorners,
  warpPerspectiveImageData,
  type PaperQuadDetection,
  type QuadCorners
} from '../vision/homography';

export interface QuadEditorDeps {
  paperCanvas: HTMLCanvasElement;
  paperCtx: CanvasRenderingContext2D;
  rawSourceCanvas: HTMLCanvasElement;
  rawSourceCtx: CanvasRenderingContext2D;
  quadBackupCanvas: HTMLCanvasElement;
  quadBackupCtx: CanvasRenderingContext2D;
  quadEditorEl: HTMLElement;
  editorQuadPoly: SVGPolygonElement;
  quadLoupeCanvas: HTMLCanvasElement;
  quadHandleEls: HTMLButtonElement[];
  homographyStatusEl: HTMLElement;
  btnToggleQuad: HTMLButtonElement;
  btnAutoQuad: HTMLButtonElement;
  btnResetQuad: HTMLButtonElement;
  btnCancelQuad: HTMLButtonElement;
  btnApplyWarp: HTMLButtonElement;
  getHasRawPhoto: () => boolean;
  isCameraRunning: () => boolean;
  isDrawMode: () => boolean;
  isVictoryCardVisible: () => boolean;
  onBeforeOpen: () => void;
  onSetControlsPaused: (paused: boolean) => void;
  onSyncUiAfterToggle: (isDrawModeActive: boolean) => void;
  onAfterToggleRenderOverlay: () => void;
  onCaptureBackupSnapshot: () => void;
  onPutWarpedImage: (img: { data: Uint8ClampedArray; width: number; height: number }) => void;
  onWarpApplied: (det: PaperQuadDetection, warpMs: number) => void;
  onToast: (msg: string) => void;
}

export class QuadEditorController {
  private open = false;
  private draggingCornerIdx: number | null = null;
  private editableQuad: QuadCorners;
  private lastDetection: PaperQuadDetection | null = null;
  private readonly d: QuadEditorDeps;

  constructor(deps: QuadEditorDeps) {
    this.d = deps;
    this.editableQuad = createFullFrameCorners(deps.paperCanvas.width, deps.paperCanvas.height);
    this.bindEvents();
  }

  public isOpen(): boolean {
    return this.open;
  }

  public getEditableQuad(): QuadCorners {
    return this.editableQuad;
  }

  public setEditableQuad(quad: QuadCorners): void {
    this.editableQuad = quad;
  }

  public getLastDetection(): PaperQuadDetection | null {
    return this.lastDetection;
  }

  public setLastDetection(det: PaperQuadDetection | null): void {
    this.lastDetection = det;
  }

  public hideLoupe(): void {
    this.d.quadLoupeCanvas.classList.add('hidden');
  }

  public clearDrag(): void {
    this.draggingCornerIdx = null;
    this.hideLoupe();
  }

  public renderOverlay(): void {
    const polyPoints = this.editableQuad
      .map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)
      .join(' ');
    this.d.editorQuadPoly.setAttribute('points', polyPoints);

    const valid = isQuadConvex(this.editableQuad);
    this.d.editorQuadPoly.classList.toggle('invalid', !valid);
    this.d.btnApplyWarp.disabled = !valid;
    if (!valid) {
      this.d.homographyStatusEl.textContent =
        'Tứ giác bị lõm/tự cắt — Hãy kéo lại góc hoặc nhấn "Đặt lại"!';
    } else if (this.open) {
      this.d.homographyStatusEl.textContent =
        'Kéo 4 góc (có kính lúp 2.5×) hoặc dùng phím mũi tên, Esc để hủy, rồi nhấn "Nắn phẳng".';
    }

    this.d.quadHandleEls.forEach((handle, idx) => {
      const pt = this.editableQuad[idx];
      handle.style.left = `${(pt.x / this.d.paperCanvas.width) * 100}%`;
      handle.style.top = `${(pt.y / this.d.paperCanvas.height) * 100}%`;
    });
  }

  public syncButtons(): void {
    const canShowQuad = this.d.getHasRawPhoto() && !this.d.isCameraRunning();
    const editorVisible = canShowQuad && this.open;

    this.d.btnToggleQuad.classList.toggle('hidden', !canShowQuad);
    this.d.btnToggleQuad.classList.toggle('active', editorVisible);
    this.d.btnToggleQuad.setAttribute('aria-pressed', String(editorVisible));
    this.d.btnAutoQuad.classList.toggle('hidden', !editorVisible);
    this.d.btnResetQuad.classList.toggle('hidden', !editorVisible);
    this.d.btnCancelQuad.classList.toggle('hidden', !editorVisible);
    this.d.btnApplyWarp.classList.toggle('hidden', !editorVisible);
    this.d.quadEditorEl.classList.toggle('hidden', !editorVisible);
    this.d.onSyncUiAfterToggle(this.d.isDrawMode() && !editorVisible);
  }

  public openEditor(): void {
    if (!this.d.getHasRawPhoto() || this.d.isCameraRunning()) return;
    this.d.onBeforeOpen();
    if (!this.open) {
      this.d.quadBackupCtx.drawImage(
        this.d.paperCanvas,
        0,
        0,
        this.d.quadBackupCanvas.width,
        this.d.quadBackupCanvas.height
      );
    }
    this.open = true;
    this.d.onSetControlsPaused(true);
    this.d.paperCtx.drawImage(
      this.d.rawSourceCanvas,
      0,
      0,
      this.d.paperCanvas.width,
      this.d.paperCanvas.height
    );
    this.renderOverlay();
    this.syncButtons();
    this.d.onAfterToggleRenderOverlay();
    this.d.homographyStatusEl.textContent =
      'Kéo 4 góc (có kính lúp 2.5×) hoặc dùng phím mũi tên, Esc để hủy, rồi nhấn "Nắn phẳng".';
  }

  public closeEditor(restorePreviousCanvas: boolean): void {
    this.clearDrag();
    if (!this.open) return;
    this.open = false;
    if (!this.d.isVictoryCardVisible()) {
      this.d.onSetControlsPaused(false);
    }
    if (restorePreviousCanvas) {
      this.d.paperCtx.drawImage(
        this.d.quadBackupCanvas,
        0,
        0,
        this.d.paperCanvas.width,
        this.d.paperCanvas.height
      );
    }
    this.syncButtons();
    this.d.onAfterToggleRenderOverlay();
  }

  public applyWarp(): void {
    if (!this.d.getHasRawPhoto()) return;
    if (!isQuadConvex(this.editableQuad)) {
      this.d.onToast('Tứ giác chưa hợp lệ — hãy chỉnh lại 4 góc không tự cắt.');
      return;
    }
    this.d.onCaptureBackupSnapshot();
    const rawImg = this.d.rawSourceCtx.getImageData(
      0,
      0,
      this.d.rawSourceCanvas.width,
      this.d.rawSourceCanvas.height
    );
    const ordered = orderQuadCorners(this.editableQuad);
    this.editableQuad = ordered;

    const t0 = performance.now();
    const warped = warpPerspectiveImageData(
      rawImg,
      ordered,
      this.d.paperCanvas.width,
      this.d.paperCanvas.height,
      { autoRotatePortrait: true }
    );
    const warpMs = Math.round((performance.now() - t0) * 10) / 10;

    this.d.onPutWarpedImage(warped);
    this.closeEditor(false);

    const det: PaperQuadDetection = {
      found: true,
      corners: ordered,
      areaRatio: this.lastDetection?.areaRatio ?? 0.65,
      confidence: this.lastDetection?.confidence ?? 0.95,
      processingMs: warpMs,
      isPortrait: this.lastDetection?.isPortrait ?? false
    };
    this.lastDetection = det;
    this.d.homographyStatusEl.textContent = `Đã nắn phẳng tờ A4 bằng Homography 3×3 (${warpMs} ms).`;
    this.d.onWarpApplied(det, warpMs);
  }

  private bindEvents(): void {
    this.d.quadHandleEls.forEach((handle, idx) => {
      handle.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        this.draggingCornerIdx = idx;
        handle.setPointerCapture(e.pointerId);
        renderQuadLoupeCanvas(
          this.d.rawSourceCanvas,
          this.d.quadLoupeCanvas,
          this.editableQuad[idx].x,
          this.editableQuad[idx].y
        );
      });

      handle.addEventListener('pointermove', (e) => {
        if (this.draggingCornerIdx !== idx) return;
        const rect = this.d.paperCanvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const x = Math.max(
          0,
          Math.min(
            this.d.paperCanvas.width - 1,
            ((e.clientX - rect.left) / rect.width) * this.d.paperCanvas.width
          )
        );
        const y = Math.max(
          0,
          Math.min(
            this.d.paperCanvas.height - 1,
            ((e.clientY - rect.top) / rect.height) * this.d.paperCanvas.height
          )
        );
        this.editableQuad[idx] = { x, y };
        this.renderOverlay();
        renderQuadLoupeCanvas(this.d.rawSourceCanvas, this.d.quadLoupeCanvas, x, y);
      });

      const endCornerDrag = () => {
        if (this.draggingCornerIdx !== idx) return;
        this.clearDrag();
      };
      handle.addEventListener('pointerup', endCornerDrag);
      handle.addEventListener('pointercancel', endCornerDrag);
      handle.addEventListener('lostpointercapture', endCornerDrag);

      handle.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 2 : 8;
        let dx = 0;
        let dy = 0;
        if (e.key === 'ArrowLeft') dx = -step;
        else if (e.key === 'ArrowRight') dx = step;
        else if (e.key === 'ArrowUp') dy = -step;
        else if (e.key === 'ArrowDown') dy = step;
        else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.applyWarp();
          this.d.btnToggleQuad.focus();
          return;
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.closeEditor(true);
          this.d.btnToggleQuad.focus();
          return;
        } else {
          return;
        }

        e.preventDefault();
        const nx = Math.max(0, Math.min(this.d.paperCanvas.width - 1, this.editableQuad[idx].x + dx));
        const ny = Math.max(0, Math.min(this.d.paperCanvas.height - 1, this.editableQuad[idx].y + dy));
        this.editableQuad[idx] = { x: nx, y: ny };
        this.renderOverlay();
        renderQuadLoupeCanvas(this.d.rawSourceCanvas, this.d.quadLoupeCanvas, nx, ny);
      });

      handle.addEventListener('blur', () => this.hideLoupe());
    });

    this.d.btnToggleQuad.addEventListener('click', () => {
      if (!this.d.getHasRawPhoto()) return;
      if (this.open) this.closeEditor(true);
      else this.openEditor();
    });

    this.d.btnCancelQuad.addEventListener('click', () => {
      this.closeEditor(true);
      this.d.homographyStatusEl.textContent = 'Đã hủy chỉnh 4 góc A4.';
      this.d.btnToggleQuad.focus();
    });

    this.d.btnResetQuad.addEventListener('click', () => {
      const padX = Math.round(this.d.paperCanvas.width * 0.08);
      const padY = Math.round(this.d.paperCanvas.height * 0.08);
      this.editableQuad = [
        { x: padX, y: padY },
        { x: this.d.paperCanvas.width - padX, y: padY },
        { x: this.d.paperCanvas.width - padX, y: this.d.paperCanvas.height - padY },
        { x: padX, y: this.d.paperCanvas.height - padY }
      ];
      this.renderOverlay();
      this.d.homographyStatusEl.textContent = 'Đã đặt lại 4 góc về khung chữ nhật chuẩn.';
    });

    this.d.btnAutoQuad.addEventListener('click', () => {
      if (!this.d.getHasRawPhoto()) return;
      const rawImg = this.d.rawSourceCtx.getImageData(
        0,
        0,
        this.d.rawSourceCanvas.width,
        this.d.rawSourceCanvas.height
      );
      const det = detectPaperQuad(rawImg);
      this.lastDetection = det;
      this.editableQuad = det.corners;
      this.renderOverlay();
      this.d.onToast(
        det.found
          ? `Đã tự tìm lại 4 góc A4 (độ tin cậy ${Math.round(det.confidence * 100)}%).`
          : 'Không thấy rõ viền bàn tối — Đã đặt 4 góc về toàn khung.'
      );
    });

    this.d.btnApplyWarp.addEventListener('click', () => this.applyWarp());
  }
}
