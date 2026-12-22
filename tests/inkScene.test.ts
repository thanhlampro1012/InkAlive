import { describe, expect, it } from 'vitest';
import { cutContains, cutInk, findSeat, inkMatches, splitInk } from '../src/game/inkScene';

const W = 120;
const H = 90;

/** Tờ giấy có bóng đổ dần, kèm một chấm cam và một thanh đen. */
function makePage(): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const shade = 250 - x * 0.35;
      d[i] = shade;
      d[i + 1] = shade - 2;
      d[i + 2] = shade - 10;
      d[i + 3] = 255;
      if ((x - 30) ** 2 + (y - 30) ** 2 <= 100) d.set([249, 115, 22, 255], i);
      if (x >= 60 && x < 110 && y >= 58 && y < 68) d.set([24, 24, 27, 255], i);
    }
  }
  return d;
}

const alphaAt = (img: Uint8ClampedArray, x: number, y: number) => img[(y * W + x) * 4 + 3];

describe('tách mực khỏi giấy', () => {
  it('giữ mực, bỏ nền giấy dù giấy có bóng đổ', () => {
    const { ink, paper } = splitInk(makePage(), W, H);
    expect(alphaAt(ink, 30, 30)).toBeGreaterThan(240);
    expect(alphaAt(ink, 80, 62)).toBeGreaterThan(240);
    expect(alphaAt(ink, 5, 80)).toBe(0);
    expect(alphaAt(ink, 115, 10)).toBe(0);
    // Chỗ từng có chấm cam giờ phải là màu giấy.
    const i = (30 * W + 30) * 4;
    expect(paper[i + 2]).toBeGreaterThan(200);
  });

  it('cắt đúng màu và xóa phần đã cắt khỏi lớp đứng yên', () => {
    const { ink } = splitInk(makePage(), W, H);
    const cut = cutInk(ink, W, H, [{ kind: 'circle', x: 30, y: 30, radius: 10 }], 'orange', 4);
    expect(cut).not.toBeNull();
    expect(alphaAt(ink, 30, 30)).toBe(0);
    expect(alphaAt(ink, 80, 62)).toBeGreaterThan(240);
  });

  it('trả về null khi vùng đó không có mực', () => {
    const { ink } = splitInk(makePage(), W, H);
    expect(cutInk(ink, W, H, [{ kind: 'circle', x: 15, y: 75, radius: 8 }], 'green', 3)).toBeNull();
  });

  it('mép xám của nét đen đi theo mảnh cắt, không nằm lại trên giấy', () => {
    const page = makePage();
    for (let x = 60; x < 110; x++) {
      page.set([135, 135, 135, 255], (57 * W + x) * 4);
      page.set([190, 189, 185, 255], (68 * W + x) * 4);
    }
    const { ink } = splitInk(page, W, H);
    cutInk(ink, W, H, [{ kind: 'rect', x: 85, y: 63, width: 50, height: 10, angle: 0 }], 'dark', 3);
    let left = 0;
    for (let y = 50; y < 76; y++) for (let x = 55; x < 115; x++) if (alphaAt(ink, x, y) > 0) left++;
    expect(left).toBe(0);
  });

  it('nét dài nối với mảnh vừa cắt không bị quét nhầm là vụn', () => {
    const { ink } = splitInk(makePage(), W, H);
    cutInk(ink, W, H, [{ kind: 'rect', x: 66, y: 63, width: 12, height: 10, angle: 0 }], 'dark', 1);
    expect(alphaAt(ink, 66, 63)).toBe(0);
    expect(alphaAt(ink, 76, 63)).toBeGreaterThan(240);
    expect(alphaAt(ink, 105, 60)).toBeGreaterThan(240);
  });
});

describe('chỗ ngồi của Mực trên xe', () => {
  const draw = (isInk: (x: number, y: number) => boolean) => {
    const d = new Uint8ClampedArray(80 * 60 * 4);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) if (isInk(x, y)) d[(y * 80 + x) * 4 + 3] = 255;
    return d;
  };

  it('ngồi giữa ô cửa sổ khi khung xe có cửa', () => {
    const frame = draw((x, y) => x >= 20 && x < 60 && y >= 8 && y < 48 && !(x >= 26 && x < 54 && y >= 14 && y < 42));
    const seat = findSeat(frame, 80, 60);
    expect(seat.inside).toBe(true);
    expect(Math.abs(seat.x - 40)).toBeLessThan(4);
    expect(Math.abs(seat.y - 28)).toBeLessThan(4);
    expect(seat.radius).toBeGreaterThan(11);
  });

  it('ngồi trên nóc khi xe chỉ là một thanh ngang', () => {
    const seat = findSeat(draw((_, y) => y >= 30 && y < 38), 80, 60);
    expect(seat.inside).toBe(false);
    expect(seat.y).toBe(30);
  });
});

describe('nhận nhóm màu', () => {
  it('phân biệt đen, cam, tím', () => {
    expect(inkMatches(24, 24, 27, 'dark')).toBe(true);
    expect(inkMatches(249, 115, 22, 'orange')).toBe(true);
    expect(inkMatches(147, 51, 234, 'purple')).toBe(true);
    expect(inkMatches(249, 115, 22, 'purple')).toBe(false);
    expect(inkMatches(250, 204, 21, 'orange')).toBe(false);
  });

  it('vùng chữ nhật xoay tính đúng bên trong', () => {
    const bar = { kind: 'rect' as const, x: 0, y: 0, width: 40, height: 6, angle: Math.PI / 2 };
    expect(cutContains(bar, 0, 18, 0)).toBe(true);
    expect(cutContains(bar, 18, 0, 0)).toBe(false);
  });
});
