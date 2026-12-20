import { describe, expect, it } from 'vitest';
import {
  decodeGhostChallenge,
  encodeGhostChallenge,
  extractGhostTokenFromLocation
} from '../src/share/ghostCodec';

describe('Ghost Challenge Codec (G1_)', () => {
  it('mã hóa & giải mã gọn quỹ đạo Ball và Vehicle, phát hiện token hỏng CRC-16', () => {
    const frames = Array.from({ length: 180 }, (_, i) => ({
      t: i * 0.06,
      x: 90 + i * 3.8,
      y: 260 + Math.sin(i * 0.12) * 80,
      angle: i * 0.15
    }));

    const token = encodeGhostChallenge({
      mode: 'vehicle',
      timeSec: 10.74,
      stars: 3,
      frames
    });

    expect(token.startsWith('G1_')).toBe(true);
    expect(token.length).toBeLessThan(820);

    const decoded = decodeGhostChallenge(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.mode).toBe('vehicle');
    expect(decoded!.stars).toBe(3);
    expect(decoded!.timeSec).toBeCloseTo(10.74, 2);
    expect(decoded!.frames.length).toBe(140);
    expect(Math.abs(decoded!.frames[0].x - frames[0].x)).toBeLessThan(2);

    // Sửa 1 ký tự cuối -> CRC-16 phải từ chối
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(decodeGhostChallenge(tampered)).toBeNull();
    expect(decodeGhostChallenge('BAD_PREFIX_123')).toBeNull();

    expect(extractGhostTokenFromLocation(`#level=abc&ghost=${token}`, '')).toBe(token);
    expect(extractGhostTokenFromLocation('#level=abc', `?ghost=${token}`)).toBe(token);
  });
});
