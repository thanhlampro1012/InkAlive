/**
 * Web Worker cho toàn bộ Computer Vision pipeline của InkAlive v6:
 * - Giải phóng main thread khi Live-AR quét 1Hz hoặc Camera bám 4 góc A4 real-time.
 * - Dùng transferable ArrayBuffer 0-copy để truyền ảnh RGBA qua lại giữa Worker và UI.
 */

import {
  detectPaperQuad,
  warpPerspectiveImageData,
  type PaperQuadDetection,
  type QuadCorners
} from './homography';
import { scanPaperImage, type PipelineOptions } from './inkPipeline';

export type CvWorkerRequest =
  | {
      id: number;
      type: 'scan';
      width: number;
      height: number;
      buffer: ArrayBuffer;
      options?: Partial<PipelineOptions>;
    }
  | {
      id: number;
      type: 'detectQuad';
      width: number;
      height: number;
      buffer: ArrayBuffer;
    }
  | {
      id: number;
      type: 'warp';
      width: number;
      height: number;
      buffer: ArrayBuffer;
      quad: QuadCorners;
      dstW: number;
      dstH: number;
    };

export interface CvWorkerWarpResult {
  width: number;
  height: number;
  buffer: ArrayBuffer;
}

export type CvWorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

interface MinimalWorkerScope {
  onmessage: ((ev: MessageEvent<CvWorkerRequest>) => void) | null;
  postMessage: (msg: CvWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as MinimalWorkerScope;

workerScope.onmessage = (ev: MessageEvent<CvWorkerRequest>) => {
  const msg = ev.data;
  try {
    const rgba = new Uint8ClampedArray(msg.buffer);
    if (msg.type === 'scan') {
      const scan = scanPaperImage({ data: rgba, width: msg.width, height: msg.height }, msg.options);
      workerScope.postMessage({ id: msg.id, ok: true, result: scan });
      return;
    }
    if (msg.type === 'detectQuad') {
      const quad: PaperQuadDetection = detectPaperQuad({ data: rgba, width: msg.width, height: msg.height });
      workerScope.postMessage({ id: msg.id, ok: true, result: quad });
      return;
    }
    if (msg.type === 'warp') {
      const warped = warpPerspectiveImageData(
        { data: rgba, width: msg.width, height: msg.height },
        msg.quad,
        msg.dstW,
        msg.dstH,
        { preserveCornerOrder: true, autoRotatePortrait: true }
      );
      const copyBuf = warped.data.slice().buffer;
      const result: CvWorkerWarpResult = {
        width: warped.width,
        height: warped.height,
        buffer: copyBuf
      };
      workerScope.postMessage({ id: msg.id, ok: true, result }, [copyBuf]);
      return;
    }
    workerScope.postMessage({ id: (msg as { id: number }).id, ok: false, error: 'Unsupported CV task' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({ id: msg.id, ok: false, error: message });
  }
};
