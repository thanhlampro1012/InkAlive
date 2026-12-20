/**
 * Client giao tiếp Web Worker CV bất đồng bộ (tự fallback đồng bộ trên Node/Vitest hoặc môi trường chặn Worker):
 * - Hỗ trợ cơ chế latest-wins theo `tag` ('main', 'live-ar', 'camera-quad') để bỏ qua kết quả cũ.
 * - Luôn copy buffer trước khi transfer để không làm rỗng `ImageData.data` đang giữ ở main thread.
 */

import {
  detectPaperQuad,
  warpPerspectiveImageData,
  type PaperQuadDetection,
  type QuadCorners
} from './homography';
import { scanPaperImage, type InkScanResult, type PipelineOptions } from './inkPipeline';
import type { CvWorkerRequest, CvWorkerResponse, CvWorkerWarpResult } from './cvWorker';

export interface RgbaFrameLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface PendingRequest {
  tag: string | null;
  seq: number;
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

export class CvWorkerClient {
  private worker: Worker | null = null;
  private fallbackSync = false;
  private nextId = 1;
  private nextSeq = 1;
  private pending = new Map<number, PendingRequest>();
  private latestSeqByTag = new Map<string, number>();

  constructor(disableWorker = false) {
    if (disableWorker || typeof Worker === 'undefined') {
      this.fallbackSync = true;
      return;
    }
    try {
      this.worker = new Worker(new URL('./cvWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<CvWorkerResponse>) => {
        this.handleWorkerMessage(ev.data);
      };
      this.worker.onerror = () => {
        this.switchToSyncFallback();
      };
    } catch {
      this.fallbackSync = true;
      this.worker = null;
    }
  }

  public isWorkerActive(): boolean {
    return !this.fallbackSync && this.worker !== null;
  }

  private switchToSyncFallback(): void {
    this.fallbackSync = true;
    const old = this.worker;
    this.worker = null;
    if (old) {
      try {
        old.terminate();
      } catch {
        // Bỏ qua lỗi khi đóng worker
      }
    }
    // Giải phóng an toàn các promise đang treo (resolve null) để caller không treo vĩnh viễn
    for (const [id, req] of this.pending.entries()) {
      this.pending.delete(id);
      req.resolve(null);
    }
  }

  private handleWorkerMessage(msg: CvWorkerResponse): void {
    const req = this.pending.get(msg.id);
    if (!req) return;
    this.pending.delete(msg.id);

    if (req.tag !== null && this.latestSeqByTag.get(req.tag) !== req.seq) {
      req.resolve(null);
      return;
    }
    if (msg.ok) {
      req.resolve(msg.result);
    } else {
      req.reject(new Error(msg.error));
    }
  }

  private claimTagSeq(tag?: string): { tag: string | null; seq: number } {
    const seq = this.nextSeq++;
    if (!tag) return { tag: null, seq };
    this.latestSeqByTag.set(tag, seq);
    return { tag, seq };
  }

  private dispatch<T>(
    buildMsg: (id: number) => { msg: CvWorkerRequest; transfer: Transferable[] },
    syncFn: () => T,
    tag?: string
  ): Promise<T | null> {
    const token = this.claimTagSeq(tag);
    if (this.fallbackSync || !this.worker) {
      try {
        const res = syncFn();
        if (token.tag !== null && this.latestSeqByTag.get(token.tag) !== token.seq) {
          return Promise.resolve(null);
        }
        return Promise.resolve(res);
      } catch (err) {
        return Promise.reject(err);
      }
    }

    const id = this.nextId++;
    const { msg, transfer } = buildMsg(id);
    return new Promise<T | null>((resolve, reject) => {
      this.pending.set(id, {
        tag: token.tag,
        seq: token.seq,
        resolve: resolve as (v: unknown) => void,
        reject
      });
      try {
        this.worker!.postMessage(msg, transfer);
      } catch {
        this.pending.delete(id);
        this.switchToSyncFallback();
        try {
          if (token.tag !== null && this.latestSeqByTag.get(token.tag) !== token.seq) {
            resolve(null);
            return;
          }
          resolve(syncFn());
        } catch (err) {
          reject(err);
        }
      }
    });
  }

  public scan(
    frame: RgbaFrameLike,
    options?: Partial<PipelineOptions>,
    tag?: string
  ): Promise<InkScanResult | null> {
    return this.dispatch<InkScanResult>(
      (id) => {
        const copyBuf = frame.data.slice().buffer;
        return {
          msg: { id, type: 'scan', width: frame.width, height: frame.height, buffer: copyBuf, options },
          transfer: [copyBuf]
        };
      },
      () => scanPaperImage(frame, options),
      tag
    );
  }

  public detectQuad(frame: RgbaFrameLike, tag?: string): Promise<PaperQuadDetection | null> {
    return this.dispatch<PaperQuadDetection>(
      (id) => {
        const copyBuf = frame.data.slice().buffer;
        return {
          msg: { id, type: 'detectQuad', width: frame.width, height: frame.height, buffer: copyBuf },
          transfer: [copyBuf]
        };
      },
      () => detectPaperQuad(frame),
      tag
    );
  }

  public async warp(
    frame: RgbaFrameLike,
    quad: QuadCorners,
    dstW: number,
    dstH: number,
    tag?: string
  ): Promise<RgbaFrameLike | null> {
    if (this.fallbackSync || !this.worker) {
      const token = this.claimTagSeq(tag);
      const out = warpPerspectiveImageData(frame, quad, dstW, dstH, {
        preserveCornerOrder: true,
        autoRotatePortrait: true
      });
      if (token.tag !== null && this.latestSeqByTag.get(token.tag) !== token.seq) return null;
      return out;
    }

    const res = await this.dispatch<CvWorkerWarpResult>(
      (id) => {
        const copyBuf = frame.data.slice().buffer;
        return {
          msg: { id, type: 'warp', width: frame.width, height: frame.height, buffer: copyBuf, quad, dstW, dstH },
          transfer: [copyBuf]
        };
      },
      () => {
        const warped = warpPerspectiveImageData(frame, quad, dstW, dstH, {
          preserveCornerOrder: true,
          autoRotatePortrait: true
        });
        return { width: warped.width, height: warped.height, buffer: warped.data.slice().buffer };
      },
      tag
    );
    if (!res) return null;
    return { width: res.width, height: res.height, data: new Uint8ClampedArray(res.buffer) };
  }

  public dispose(): void {
    const old = this.worker;
    this.worker = null;
    this.fallbackSync = true;
    for (const [, req] of this.pending.entries()) {
      req.resolve(null);
    }
    this.pending.clear();
    if (old) {
      try {
        old.terminate();
      } catch {
        // Bỏ qua lỗi khi terminate
      }
    }
  }
}
