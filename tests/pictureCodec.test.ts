import { describe, expect, it } from 'vitest';
import { decodeLevelFromToken } from '../src/share/levelCodec';
import { decodePicture, encodePicture, tracePicture } from '../src/share/pictureCodec';

const W = 900;
const H = 600;

type Rgb = [number, number, number];

function page(paint: (x: number, y: number) => Rgb | null) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) data.set([...(paint(x, y) ?? [250, 248, 240]), 255], (y * W + x) * 4);
  }
  return { data, width: W, height: H };
}

const BLACK: Rgb = [24, 24, 27];
const ORANGE: Rgb = [249, 115, 22];

const ground = (x: number, y: number) => x > 100 && x < 800 && Math.abs(y - (400 + Math.sin(x / 90) * 40)) < 6;
const hero = (x: number, y: number) => (x - 200) ** 2 + (y - 200) ** 2 < 22 ** 2;
const sketch = page((x, y) => (ground(x, y) ? BLACK : hero(x, y) ? ORANGE : null));

describe('gói bức vẽ vào link', () => {
  it('nét dài thành một đường giữa đúng chỗ, đúng độ dày', () => {
    const line = tracePicture(sketch).filter((s) => s.color === 0);
    expect(line).toHaveLength(1);
    expect(line[0].kind).toBe('line');
    expect(line[0].width).toBeGreaterThan(8);
    expect(line[0].width).toBeLessThan(15);
    for (const p of line[0].points) expect(Math.abs(p.y - (400 + Math.sin(p.x / 90) * 40))).toBeLessThan(5);
    const xs = line[0].points.map((p) => p.x);
    expect(Math.min(...xs)).toBeLessThan(115);
    expect(Math.max(...xs)).toBeGreaterThan(785);
  });

  it('chấm mực giữ nguyên hình bằng đường viền', () => {
    const [dot] = tracePicture(sketch).filter((s) => s.color === 4);
    expect(dot.kind).toBe('blob');
    for (const p of dot.points) expect(Math.abs(Math.hypot(p.x - 200, p.y - 200) - 22)).toBeLessThan(3.5);
  });

  it('gói rồi mở ra không lệch quá một điểm ảnh', () => {
    const shapes = tracePicture(sketch);
    const { token, strokeCount } = encodePicture(sketch);
    const back = decodePicture(token)!;
    expect(strokeCount).toBe(2);
    expect(back).toHaveLength(shapes.length);
    back.forEach((s, i) => {
      expect(s.kind).toBe(shapes[i].kind);
      s.points.forEach((p, k) => {
        expect(Math.abs(p.x - shapes[i].points[k].x)).toBeLessThanOrEqual(1);
        expect(Math.abs(p.y - shapes[i].points[k].y)).toBeLessThanOrEqual(1);
      });
    });
    expect(token.length).toBeLessThan(200);
  });

  it('link bị cắt cụt hoặc sai chữ thì từ chối, không vẽ bậy', () => {
    const { token } = encodePicture(sketch);
    expect(decodePicture(token.slice(0, -6))).toBeNull();
    expect(decodePicture(`${token.slice(0, 20)}${token[20] === 'A' ? 'B' : 'A'}${token.slice(21)}`)).toBeNull();
    expect(decodePicture('')).toBeNull();
    // Hai kiểu link không nhận nhầm nhau.
    expect(decodeLevelFromToken(token)).toBeNull();
  });
});
