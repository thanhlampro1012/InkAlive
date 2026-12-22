import { describe, expect, it } from 'vitest';
import { clipFileName, pickClipType } from '../src/app/clipRecorder';

describe('quay lại thành phim', () => {
  it('ưu tiên MP4 khi máy quay được', () => {
    expect(pickClipType(() => true)).toContain('mp4');
    expect(pickClipType((t) => t.includes('webm'))).toContain('webm');
    expect(pickClipType(() => false)).toBeNull();
  });

  it('đặt tên tệp không dấu theo tên trang', () => {
    expect(clipFileName('Khủng long', 'video/mp4')).toBe('khung-long.mp4');
    expect(clipFileName('Cưỡi rồng', 'video/webm')).toBe('cuoi-rong.webm');
    expect(clipFileName('Đi đâu đó?', 'video/mp4')).toBe('di-dau-do.mp4');
    expect(clipFileName('  ', 'video/mp4')).toBe('ban-ve.mp4');
  });
});
