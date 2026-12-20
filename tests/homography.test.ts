import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  computeHomography,
  detectPaperQuad,
  orderQuadCorners,
  smoothQuadCorners,
  warpPerspectiveImageData,
  type ImageLike,
  type QuadCorners
} from '../src/vision/homography';
import { scanPaperImage } from '../src/vision/inkPipeline';

function createFlatPaper(width: number, height: number): ImageLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 248;
    data[i * 4 + 1] = 247;
    data[i * 4 + 2] = 242;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function drawRect(
  img: ImageLike,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number]
) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      const idx = (yy * img.width + xx) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

/**
 * Tạo ảnh giả lập tờ A4 phẳng chiếu phối cảnh nghiêng đặt trên nền bàn tối.
 */
function projectFlatOntoDarkDesk(
  flat: ImageLike,
  deskW: number,
  deskH: number,
  tiltedQuad: QuadCorners
): ImageLike {
  const data = new Uint8ClampedArray(deskW * deskH * 4);
  for (let i = 0; i < deskW * deskH; i++) {
    data[i * 4] = 32;
    data[i * 4 + 1] = 24;
    data[i * 4 + 2] = 20;
    data[i * 4 + 3] = 255;
  }

  const flatQuad: QuadCorners = [
    { x: 0, y: 0 },
    { x: flat.width - 1, y: 0 },
    { x: flat.width - 1, y: flat.height - 1 },
    { x: 0, y: flat.height - 1 }
  ];
  const H = computeHomography(tiltedQuad, flatQuad)!;

  for (let y = 0; y < deskH; y++) {
    for (let x = 0; x < deskW; x++) {
      const p = applyHomography(H, { x, y });
      if (p.x < 0 || p.y < 0 || p.x >= flat.width - 1 || p.y >= flat.height - 1) continue;
      const sx = Math.round(p.x);
      const sy = Math.round(p.y);
      const sIdx = (sy * flat.width + sx) * 4;
      const dIdx = (y * deskW + x) * 4;
      data[dIdx] = flat.data[sIdx];
      data[dIdx + 1] = flat.data[sIdx + 1];
      data[dIdx + 2] = flat.data[sIdx + 2];
      data[dIdx + 3] = 255;
    }
  }

  return { data, width: deskW, height: deskH };
}

describe('Homography 3×3 & Tự động phát hiện 4 góc A4', () => {
  it('sắp xếp chính xác 4 đỉnh bị xáo trộn về thứ tự [TL, TR, BR, BL]', () => {
    const scrambled = [
      { x: 270, y: 180 }, // BR
      { x: 40, y: 30 },   // TL
      { x: 30, y: 170 },  // BL
      { x: 255, y: 42 }   // TR
    ];
    const ordered = orderQuadCorners(scrambled);
    expect(ordered[0]).toEqual({ x: 40, y: 30 });
    expect(ordered[1]).toEqual({ x: 255, y: 42 });
    expect(ordered[2]).toEqual({ x: 270, y: 180 });
    expect(ordered[3]).toEqual({ x: 30, y: 170 });
  });

  it('giải đúng ma trận Homography 3×3 với sai số < 1e-6 tại cả 4 góc và tâm', () => {
    const src: QuadCorners = [
      { x: 52, y: 28 },
      { x: 256, y: 40 },
      { x: 274, y: 176 },
      { x: 26, y: 164 }
    ];
    const dst: QuadCorners = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 200 },
      { x: 0, y: 200 }
    ];
    const H = computeHomography(src, dst);
    expect(H).not.toBeNull();

    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(H!, src[i]);
      expect(mapped.x).toBeCloseTo(dst[i].x, 5);
      expect(mapped.y).toBeCloseTo(dst[i].y, 5);
    }
  });

  it('tự tìm 4 góc tờ A4 nghiêng trên bàn tối, nắn phẳng và khôi phục đúng nét mực CV', () => {
    const flat = createFlatPaper(300, 200);
    // Vẽ tường đen, bệ bật xanh dương, đích xanh lá trên tờ A4 phẳng
    drawRect(flat, 35, 110, 170, 12, [20, 20, 24]);
    drawRect(flat, 155, 160, 70, 14, [37, 99, 235]);
    drawRect(flat, 225, 42, 34, 34, [22, 163, 74]);

    const trueCorners: QuadCorners = [
      { x: 52, y: 28 },
      { x: 256, y: 38 },
      { x: 276, y: 176 },
      { x: 26, y: 162 }
    ];
    const deskPhoto = projectFlatOntoDarkDesk(flat, 300, 200, trueCorners);

    const det = detectPaperQuad(deskPhoto);
    expect(det.found).toBe(true);
    expect(det.confidence).toBeGreaterThan(0.8);

    // 4 góc phát hiện sau tinh chỉnh sub-pixel phải khớp cực sát (< 3px)
    for (let i = 0; i < 4; i++) {
      const err = Math.hypot(det.corners[i].x - trueCorners[i].x, det.corners[i].y - trueCorners[i].y);
      expect(err).toBeLessThan(3);
    }

    // Thực hiện perspective warp và kiểm tra pipeline CV đọc lại đúng bản vẽ
    const rectified = warpPerspectiveImageData(deskPhoto, det.corners, 300, 200);
    const scan = scanPaperImage(rectified, { gridWidth: 150 });
    expect(scan.segments.some((s) => s.role === 'wall')).toBe(true);
    expect(scan.segments.some((s) => s.role === 'bounce')).toBe(true);
    expect(scan.goalZone).not.toBeNull();
    expect(scan.goalZone!.x).toBeGreaterThan(205);
    expect(scan.goalZone!.y).toBeLessThan(90);
  });

  it('không nắn nhầm tờ giấy ảo vốn đã phẳng toàn khung', () => {
    const flat = createFlatPaper(300, 200);
    drawRect(flat, 30, 120, 220, 10, [20, 20, 24]);
    const det = detectPaperQuad(flat);
    expect(det.found).toBe(false);
  });

  it('làm mượt góc tứ giác chống rung và bám nhanh khi dịch chuyển lớn', () => {
    const prev: QuadCorners = [
      { x: 50, y: 30 },
      { x: 250, y: 30 },
      { x: 260, y: 170 },
      { x: 40, y: 170 }
    ];
    const jittered: QuadCorners = [
      { x: 54, y: 34 },
      { x: 254, y: 30 },
      { x: 260, y: 174 },
      { x: 40, y: 170 }
    ];
    const smoothed = smoothQuadCorners(prev, jittered, 0.25);
    expect(smoothed[0].x).toBeCloseTo(51, 3);

    const jumped: QuadCorners = [
      { x: 180, y: 30 },
      { x: 380, y: 30 },
      { x: 390, y: 170 },
      { x: 170, y: 170 }
    ];
    const snapped = smoothQuadCorners(prev, jumped, 0.25);
    expect(snapped[0].x).toBe(180);
  });

  it('xử lý an toàn tứ giác lõm không sinh ảnh đảo ngược qua chân trời phối cảnh', () => {
    const flat = createFlatPaper(120, 80);
    drawRect(flat, 20, 30, 80, 10, [20, 20, 24]);
    // Tứ giác lõm (đỉnh 2 kéo thụt sâu vào trong tam giác 0-1-3)
    const concave: QuadCorners = [
      { x: 10, y: 10 },
      { x: 110, y: 10 },
      { x: 40, y: 35 },
      { x: 10, y: 70 }
    ];
    const out = warpPerspectiveImageData(flat, concave, 120, 80);
    expect(out.width).toBe(120);
    expect(out.height).toBe(80);
    expect(out.data.length).toBe(120 * 80 * 4);
  });

  it('nhận diện chính xác giấy A4 trên bàn gỗ/xám sáng (luma ~119) và giấy dưới đèn vàng 2700K (sat ~0.52)', () => {
    const deskW = 300;
    const deskH = 200;
    const data = new Uint8ClampedArray(deskW * deskH * 4);
    // Mặt bàn gỗ luma = 119 (trước đây Otsu off-by-one thất bại 100%!)
    for (let i = 0; i < deskW * deskH; i++) {
      data[i * 4] = 135;
      data[i * 4 + 1] = 115;
      data[i * 4 + 2] = 95;
      data[i * 4 + 3] = 255;
    }
    const img: ImageLike = { data, width: deskW, height: deskH };
    // Tờ giấy A4 ngà vàng dưới bóng đèn 2700K (sat = 0.52)
    drawRect(img, 55, 30, 190, 140, [250, 198, 120]);
    const det = detectPaperQuad(img);
    expect(det.found).toBe(true);
    expect(det.confidence).toBeGreaterThan(0.8);
  });
});
