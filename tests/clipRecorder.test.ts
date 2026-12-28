import { describe, expect, it } from 'vitest';
import { clipFileName, pickClipType, scorecardFileName } from '../src/app/clipRecorder';
import { estimateAutoWhiteBalance, scanPaperImage } from '../src/vision/inkPipeline';

describe('quay lại thành phim', () => {
  it('ưu tiên MP4 khi máy quay được', () => {
    expect(pickClipType(() => true)).toContain('mp4');
    expect(pickClipType((t) => t.includes('webm'))).toContain('webm');
    expect(pickClipType(() => false)).toBeNull();
  });

  it('đặt tên tệp không dấu theo tên trang và fallback PNG scorecard', () => {
    expect(clipFileName('Khủng long', 'video/mp4')).toBe('khung-long.mp4');
    expect(clipFileName('Cưỡi rồng', 'video/webm')).toBe('cuoi-rong.webm');
    expect(clipFileName('Đi đâu đó?', 'video/mp4')).toBe('di-dau-do.mp4');
    expect(clipFileName('  ', 'video/mp4')).toBe('ban-ve.mp4');
    expect(scorecardFileName('Khủng long')).toBe('khung-long-scorecard.png');
  });

  it('estimateAutoWhiteBalance đo lệch đèn vàng 2700K nhưng scanPaperImage không double-WB nét xám/bút chì thành bounce', () => {
    const white = new Float32Array([248, 246, 245, 247]);
    expect(estimateAutoWhiteBalance(white, white, white)).toBeNull();

    const r = new Float32Array([250, 248, 252, 246]);
    const g = new Float32Array([215, 212, 218, 210]);
    const b = new Float32Array([155, 152, 160, 150]);
    const wb = estimateAutoWhiteBalance(r, g, b);
    expect(wb).not.toBeNull();
    expect(wb!.wbGainB).toBeGreaterThan(1.1);
    expect(wb!.wbGainR).toBeLessThan(1.0);

    // Regression P0: giấy dưới đèn vàng 2700K (250,215,155) + nét bút chì trung tính (113,97,70) PHẢI là wall, không bị lệch thành bounce!
    const w = 180;
    const h = 120;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const isLine = y >= 70 && y <= 82 && x >= 25 && x <= 155;
        data[i] = isLine ? 113 : 250;
        data[i + 1] = isLine ? 97 : 215;
        data[i + 2] = isLine ? 70 : 155;
        data[i + 3] = 255;
      }
    }
    const scan = scanPaperImage({ data, width: w, height: h });
    expect(scan.stats.wallPixels).toBeGreaterThan(30);
    expect(scan.stats.bouncePixels).toBe(0);
  });
});
