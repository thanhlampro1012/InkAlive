import { describe, expect, it } from 'vitest';
import { CvWorkerClient } from '../src/vision/cvWorkerClient';
import { createFullFrameCorners } from '../src/vision/homography';

describe('CvWorkerClient (fallback đồng bộ trên Node/Vitest)', () => {
  it('hoạt động đầy đủ scan, detectQuad, warp và giữ nguyên buffer gốc', async () => {
    const client = new CvWorkerClient();
    expect(client.isWorkerActive()).toBe(false);

    const width = 300;
    const height = 200;
    const data = new Uint8ClampedArray(width * height * 4);
    data.fill(245);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    for (let y = 120; y < 134; y++) {
      for (let x = 40; x < 260; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 20;
        data[idx + 1] = 20;
        data[idx + 2] = 24;
      }
    }

    const frame = { data, width, height };
    const scan = await client.scan(frame, { gridWidth: 150 }, 'main');
    expect(scan).not.toBeNull();
    expect(scan!.segments.some((s) => s.role === 'wall')).toBe(true);
    expect(frame.data.byteLength).toBe(width * height * 4);

    const quad = await client.detectQuad(frame, 'camera-quad');
    expect(quad).not.toBeNull();

    const warped = await client.warp(frame, createFullFrameCorners(width, height), 300, 200);
    expect(warped).not.toBeNull();
    expect(warped!.width).toBe(300);

    client.dispose();
  });
});
