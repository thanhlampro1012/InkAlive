import { describe, expect, it } from 'vitest';
import {
  evaluateLiveArFrame,
  LiveArController,
  sampleLumaThumbnail
} from '../src/vision/liveArController';
import type { ImageLike } from '../src/vision/homography';

function makePaperFrame(width: number, height: number, fillLuma = 246): ImageLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fillLuma;
    data[i * 4 + 1] = fillLuma;
    data[i * 4 + 2] = fillLuma;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function paintRect(
  img: ImageLike,
  x: number,
  y: number,
  w: number,
  h: number,
  luma: number
) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      const idx = (yy * img.width + xx) * 4;
      img.data[idx] = luma;
      img.data[idx + 1] = luma;
      img.data[idx + 2] = luma;
      img.data[idx + 3] = 255;
    }
  }
}

describe('Chế độ Live-AR (Đánh giá khung hình & Chống nhiễu bàn tay)', () => {
  it('bỏ qua khung hình không đổi để giữ vật lý ổn định, và cập nhật ngay khi đặt thêm bút/thước', () => {
    const base = makePaperFrame(300, 200);
    paintRect(base, 20, 150, 260, 12, 24);
    const t0 = sampleLumaThumbnail(base);

    // Khung hình đầu tiên luôn được chấp nhận
    expect(evaluateLiveArFrame(null, t0).status).toBe('updated');

    // Khung hình giống hệt -> unchanged
    const same = sampleLumaThumbnail(base);
    expect(evaluateLiveArFrame(t0, same).status).toBe('unchanged');

    // Đặt thêm cây bút làm cầu tạm ở giữa giấy -> updated
    const withPen = makePaperFrame(300, 200);
    paintRect(withPen, 20, 150, 260, 12, 24);
    paintRect(withPen, 95, 95, 115, 14, 30);
    const tPen = sampleLumaThumbnail(withPen);
    const res = evaluateLiveArFrame(t0, tPen);
    expect(res.status).toBe('updated');
    expect(res.metrics.changedRatio).toBeGreaterThan(0.01);
  });

  it('tạm bỏ qua khung hình khi có bàn tay che quá nhiều vùng giấy và không làm hỏng baseline', () => {
    const controller = new LiveArController({ intervalMs: 1000, onTick: () => {} });

    const base = makePaperFrame(300, 200);
    paintRect(base, 20, 150, 260, 12, 24);
    controller.resetBaseline(base);

    // Bàn tay che 60% khung hình -> motion-occluded
    const handFrame = makePaperFrame(300, 200);
    paintRect(handFrame, 20, 150, 260, 12, 24);
    paintRect(handFrame, 40, 20, 210, 160, 70);
    const occ = controller.evaluateAndCommit(handFrame, { ignoreOcclusion: false });
    expect(occ.status).toBe('motion-occluded');
    expect(controller.getStats().updateCount).toBe(0);

    // Sau khi rút tay ra và để lại cây thước nhỏ -> cập nhật sạch sẽ
    const rulerFrame = makePaperFrame(300, 200);
    paintRect(rulerFrame, 20, 150, 260, 12, 24);
    paintRect(rulerFrame, 110, 88, 120, 12, 35);
    const afterHand = controller.evaluateAndCommit(rulerFrame, { ignoreOcclusion: false });
    expect(afterHand.status).toBe('updated');
    expect(controller.getStats().updateCount).toBe(1);
  });

  it('miễn nhiễm chớp phơi sáng nhẹ (±4 luma) và tự thoát deadlock khi ánh sáng phòng đổi ổn định', () => {
    const controller = new LiveArController({ intervalMs: 1000, onTick: () => {} });
    const base = makePaperFrame(300, 200, 240);
    paintRect(base, 20, 150, 260, 12, 30);
    controller.resetBaseline(base);

    // Auto-exposure lệch đều +4 luma toàn khung -> vẫn phải là unchanged (không rebuild vô ích)
    const aeFlicker = makePaperFrame(300, 200, 244);
    paintRect(aeFlicker, 20, 150, 260, 12, 34);
    expect(controller.evaluateAndCommit(aeFlicker).status).toBe('unchanged');

    // Tắt bớt đèn phòng giảm đột ngột 50 luma toàn khung -> tick 1 & 2 tạm chờ ổn định, tick 3 tự thoát deadlock
    const dimmedRoom = makePaperFrame(300, 200, 190);
    paintRect(dimmedRoom, 20, 150, 260, 12, 20);
    expect(controller.evaluateAndCommit(dimmedRoom).status).toBe('motion-occluded');
    expect(controller.evaluateAndCommit(dimmedRoom).status).toBe('motion-occluded');
    expect(controller.evaluateAndCommit(dimmedRoom).status).toBe('updated');
  });
});
