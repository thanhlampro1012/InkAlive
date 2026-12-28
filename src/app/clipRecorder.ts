/**
 * Quay lại bản vẽ đang chạy thành một đoạn phim ngắn để gửi cho người khác.
 * Ưu tiên MP4 (Zalo, Messenger, iPhone đều mở được), không có thì dùng WebM.
 */

const TYPES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm'
];

export const CLIP_MAX_MS = 20_000;

export function pickClipType(isSupported: (type: string) => boolean): string | null {
  return TYPES.find(isSupported) ?? null;
}

export function clipFileName(title: string, mimeType: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'ban-ve'}.${mimeType.includes('mp4') ? 'mp4' : 'webm'}`;
}

export function scorecardFileName(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'ban-ve'}-scorecard.png`;
}

/**
 * Phương án dự phòng xuất ảnh PNG scorecard cho iOS Safari / trình duyệt không hỗ trợ MediaRecorder.
 */
export function exportScorecardPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

export class ClipRecorder {
  private recorder: MediaRecorder | null = null;
  private timer: number | null = null;

  public static isSupported(): boolean {
    return (
      typeof MediaRecorder === 'function' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
      pickClipType((t) => MediaRecorder.isTypeSupported(t)) !== null
    );
  }

  public isRecording(): boolean {
    return this.recorder !== null;
  }

  public start(canvas: HTMLCanvasElement, onDone: (clip: Blob) => void): boolean {
    const mimeType = pickClipType((t) => MediaRecorder.isTypeSupported(t));
    if (!mimeType || this.recorder) return false;
    let stream: MediaStream | null = null;
    try {
      stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
      const chunks: Blob[] = [];
      let finished = false;
      const cleanupAndDeliver = (deliverChunks: boolean) => {
        if (finished) return;
        finished = true;
        stream?.getTracks().forEach((t) => t.stop());
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = null;
        if (this.recorder === recorder) this.recorder = null;
        onDone(new Blob(deliverChunks ? chunks : [], { type: mimeType.split(';')[0] }));
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => cleanupAndDeliver(false);
      recorder.onstop = () => cleanupAndDeliver(true);
      recorder.start(500);
      this.recorder = recorder;
      this.timer = window.setTimeout(() => this.stop(), CLIP_MAX_MS);
      return true;
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = null;
      this.recorder = null;
      return false;
    }
  }

  public stop(): void {
    if (this.recorder?.state === 'recording') this.recorder.stop();
  }
}
