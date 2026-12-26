/**
 * Gói chính bức vẽ vào link: mỗi nét bút là một đường giữa kèm độ dày và màu, mỗi chấm mực là một đường viền.
 * Người nhận thấy đúng nét tay của người gửi, rồi máy của họ tự đọc lại thành màn chơi.
 *
 * Trước đây link chỉ chứa khung va chạm (levelCodec.ts). Phần đọc kiểu cũ vẫn giữ vì link đã gửi đi không sửa được.
 */

import { splitInk } from '../game/inkScene';
import { ramerDouglasPeucker, simplifyClosedLoop, type Point2D } from '../vision/inkPipeline';
import { fillPaperBase } from '../vision/sampleSheets';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  crc16Ccitt,
  decodeLevelFromToken,
  renderLevelPreviewToPaper
} from './levelCodec';

const PICTURE_VERSION = 0x41;
/** Khung giấy chuẩn; mọi toạ độ trong link tính theo khung này. */
const PAGE_W = 900;
const PAGE_H = 600;
const PENCIL = 9;
const NONE = 255;

/** Thứ tự màu là một phần của định dạng link, chỉ được thêm vào cuối. */
export const PICTURE_COLORS: readonly string[] = [
  '#18181b',
  '#2563eb',
  '#06b6d4',
  '#dc2626',
  '#f97316',
  '#facc15',
  '#16a34a',
  '#9333ea',
  '#ec4899',
  '#dad7cd'
];
/** Vẽ chì trước, đen sau, rồi mới tới các màu nằm đè lên. */
const PAINT_ORDER = [PENCIL, 0, 1, 2, 3, 6, 5, 7, 4, 8];

type ShapeKind = 'line' | 'ring' | 'blob' | 'hole';
const KINDS: readonly ShapeKind[] = ['line', 'ring', 'blob', 'hole'];

export interface PictureShape {
  color: number;
  kind: ShapeKind;
  /** Độ dày nét, chỉ dùng cho line và ring */
  width: number;
  points: Point2D[];
}

export interface EncodedPicture {
  token: string;
  strokeCount: number;
}

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/* ---------- Ảnh → nhãn màu ---------- */

function colorIndex(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (max < 125 && chroma < 70) return 0;
  if (chroma < 42) return max < 150 ? 0 : PENCIL;
  let hue: number;
  if (max === r) hue = 60 * (((g - b) / chroma) % 6);
  else if (max === g) hue = 60 * ((b - r) / chroma + 2);
  else hue = 60 * ((r - g) / chroma + 4);
  hue = (hue + 360) % 360;
  if (hue < 12 || hue >= 346) return 3;
  if (hue < 37) return 4;
  if (hue < 70) return 5;
  if (hue < 165) return 6;
  if (hue < 203) return 2;
  if (hue < 246) return 1;
  if (hue < 300) return 7;
  return 8;
}

/** Thu bản vẽ về nửa kích thước, mỗi ô mang số thứ tự màu mực. */
function labelInk(img: Pixels): { labels: Uint8Array; w: number; h: number } {
  const { ink } = splitInk(img.data, img.width, img.height);
  const w = PAGE_W / 2;
  const h = PAGE_H / 2;
  const labels = new Uint8Array(w * h).fill(NONE);
  const kx = img.width / w;
  const ky = img.height / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = -1;
      let bestA = 44;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const i = (Math.floor((y + oy) * ky) * img.width + Math.floor((x + ox) * kx)) * 4;
          if (ink[i + 3] > bestA) {
            bestA = ink[i + 3];
            best = i;
          }
        }
      }
      if (best < 0) continue;
      const r = ink[best];
      const g = ink[best + 1];
      const b = ink[best + 2];
      if (bestA >= 110) labels[y * w + x] = colorIndex(r, g, b);
      // Mờ mà không đen, không màu: nét bút chì ở góc giấy tối.
      else if (Math.max(r, g, b) >= 100 && Math.max(r, g, b) - Math.min(r, g, b) < 60) labels[y * w + x] = PENCIL;
    }
  }
  return { labels, w, h };
}

/**
 * Nét đen hay bị gai, chấm tím vẽ đè lên làm đứt. Chỗ nào có mực đen ở cả hai phía đối diện
 * thì coi như bên dưới vẫn còn nét đen chạy qua.
 */
function blackUnderneath(labels: Uint8Array, w: number, h: number): Uint8Array {
  const black = new Uint8Array(labels.length).fill(NONE);
  const reach = 11;
  const meets = (x: number, y: number, dx: number, dy: number): number => {
    for (let k = 1; k <= reach; k++) {
      const nx = x + dx * k;
      const ny = y + dy * k;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return 0;
      const label = labels[ny * w + nx];
      if (label === 0) return k;
      if (label === NONE || label === PENCIL) return 0;
    }
    return 0;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (labels[i] === 0) black[i] = 0;
      if (labels[i] === 0 || labels[i] === NONE || labels[i] === PENCIL) continue;
      for (const [dx, dy] of [RING[1], RING[2], RING[3], RING[4]]) {
        const a = meets(x, y, dx, dy);
        const b = a > 0 ? meets(x, y, -dx, -dy) : 0;
        if (b > 0 && a + b <= reach + 1) {
          black[i] = 0;
          break;
        }
      }
    }
  }
  return black;
}

/* ---------- Tìm đường giữa của nét ---------- */

const RING: readonly [number, number][] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1]
];

class Mask {
  /** Viền thêm một điểm trống mỗi phía để khỏi phải kiểm tra biên */
  readonly w: number;
  readonly h: number;
  readonly on: Uint8Array;
  readonly step: number[];

  constructor(pixels: number[], srcW: number) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = 0;
    let y1 = 0;
    for (const p of pixels) {
      const x = p % srcW;
      const y = (p - x) / srcW;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    this.left = x0 - 1;
    this.top = y0 - 1;
    this.w = x1 - x0 + 3;
    this.h = y1 - y0 + 3;
    this.on = new Uint8Array(this.w * this.h);
    this.step = RING.map(([dx, dy]) => dy * this.w + dx);
    for (const p of pixels) {
      const x = p % srcW;
      this.on[((p - x) / srcW - this.top) * this.w + x - this.left] = 1;
    }
  }

  readonly left: number;
  readonly top: number;
}

/** Khoảng cách từ mỗi điểm mực tới mép nét. */
function edgeDistance(m: Mask): Float32Array {
  const d = new Float32Array(m.on.length);
  for (let i = 0; i < d.length; i++) d[i] = m.on[i] ? 1e6 : 0;
  const relax = (i: number, j: number, cost: number) => {
    if (d[j] + cost < d[i]) d[i] = d[j] + cost;
  };
  for (let i = m.w + 1; i < d.length - m.w - 1; i++) {
    if (!m.on[i]) continue;
    relax(i, i - 1, 1);
    relax(i, i - m.w, 1);
    relax(i, i - m.w - 1, 1.38);
    relax(i, i - m.w + 1, 1.38);
  }
  for (let i = d.length - m.w - 2; i > m.w; i--) {
    if (!m.on[i]) continue;
    relax(i, i + 1, 1);
    relax(i, i + m.w, 1);
    relax(i, i + m.w + 1, 1.38);
    relax(i, i + m.w - 1, 1.38);
  }
  return d;
}

/** Bào mỏng nét tới khi chỉ còn đường giữa dày một điểm (Zhang-Suen). */
function thin(m: Mask): Uint8Array {
  const s = m.on.slice();
  const N = m.step;
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      const drop: number[] = [];
      for (let i = m.w + 1; i < s.length - m.w - 1; i++) {
        if (!s[i]) continue;
        let count = 0;
        let turns = 0;
        for (let k = 0; k < 8; k++) {
          const a = s[i + N[k]];
          count += a;
          if (!a && s[i + N[(k + 1) % 8]]) turns++;
        }
        if (count < 2 || count > 6 || turns !== 1) continue;
        const up = s[i + N[0]];
        const right = s[i + N[2]];
        const down = s[i + N[4]];
        const left = s[i + N[6]];
        if (pass === 0 ? up * right * down || right * down * left : up * right * left || up * down * left) continue;
        drop.push(i);
      }
      for (const i of drop) s[i] = 0;
      if (drop.length > 0) changed = true;
    }
  }
  // Gỡ các góc thừa để mỗi điểm giữa đường chỉ còn đúng hai hàng xóm.
  for (let i = m.w + 1; i < s.length - m.w - 1; i++) {
    if (!s[i]) continue;
    let count = 0;
    let parts = 0;
    for (let k = 0; k < 8; k++) count += s[i + N[k]];
    for (let k = 0; k < 8; k += 2) if (!s[i + N[k]] && (s[i + N[k + 1]] || s[i + N[(k + 2) % 8]])) parts++;
    if (count >= 2 && parts === 1) s[i] = 0;
  }
  return s;
}

interface Trail {
  cells: number[];
  closed: boolean;
  /** Số đầu mút tự do (không dính vào ngã ba) */
  loose: number;
}

function traceTrails(m: Mask, s: Uint8Array): Trail[] {
  const N = m.step;
  const near = (i: number) => N.map((d) => i + d).filter((j) => s[j]);
  const used = new Uint8Array(s.length);
  const trails: Trail[] = [];
  const isNode = (i: number) => near(i).length !== 2;

  for (let i = 0; i < s.length; i++) {
    if (!s[i] || !isNode(i)) continue;
    used[i] = 1;
    const around = near(i);
    if (around.length === 0) trails.push({ cells: [i], closed: false, loose: 2 });
    for (const first of around) {
      if (used[first] && !isNode(first)) continue;
      if (isNode(first) && first < i) continue;
      const cells = [i, first];
      let prev = i;
      let at = first;
      while (!isNode(at)) {
        used[at] = 1;
        const next = near(at).find((j) => j !== prev);
        if (next === undefined) break;
        prev = at;
        at = next;
        cells.push(at);
      }
      trails.push({ cells, closed: false, loose: (near(i).length === 1 ? 1 : 0) + (near(at).length === 1 ? 1 : 0) });
    }
  }
  for (let i = 0; i < s.length; i++) {
    if (!s[i] || used[i]) continue;
    const cells = [i];
    used[i] = 1;
    let at = i;
    for (;;) {
      const next = near(at).find((j) => !used[j]);
      if (next === undefined) break;
      used[next] = 1;
      cells.push(next);
      at = next;
    }
    trails.push({ cells, closed: true, loose: 0 });
  }
  return trails;
}

function trailLength(m: Mask, t: Trail): number {
  let len = 0;
  for (let i = 1; i < t.cells.length; i++) len += Math.abs(t.cells[i] - t.cells[i - 1]) === 1 || Math.abs(t.cells[i] - t.cells[i - 1]) === m.w ? 1 : 1.41;
  return len;
}

/** Đường viền ngoài và các lỗ rỗng của một mảng mực. */
function outline(m: Mask): Point2D[][] {
  const next = new Map<number, number[]>();
  const cw = m.w + 1;
  const link = (a: number, b: number) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (let y = 1; y < m.h - 1; y++) {
    for (let x = 1; x < m.w - 1; x++) {
      const i = y * m.w + x;
      if (!m.on[i]) continue;
      const c = y * cw + x;
      if (!m.on[i - m.w]) link(c, c + 1);
      if (!m.on[i + 1]) link(c + 1, c + 1 + cw);
      if (!m.on[i + m.w]) link(c + 1 + cw, c + cw);
      if (!m.on[i - 1]) link(c + cw, c);
    }
  }
  const loops: Point2D[][] = [];
  for (const start of next.keys()) {
    while ((next.get(start)?.length ?? 0) > 0) {
      const loop: Point2D[] = [];
      let at = start;
      do {
        loop.push({ x: at % cw, y: Math.floor(at / cw) });
        const outs = next.get(at);
        if (!outs || outs.length === 0) break;
        at = outs.pop()!;
      } while (at !== start);
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops.sort((a, b) => b.length - a.length);
}

function relax(points: Point2D[], closed: boolean, rounds: number): Point2D[] {
  let pts = points;
  const n = pts.length;
  if (n < 4) return pts;
  for (let r = 0; r < rounds; r++) {
    pts = pts.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = pts[(i + n - 1) % n];
      const b = pts[(i + 1) % n];
      return { x: (a.x + p.x * 2 + b.x) / 4, y: (a.y + p.y * 2 + b.y) / 4 };
    });
  }
  return pts;
}

function median(values: number[]): number {
  const s = values.sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

/** Đổi một mảng mực liền nhau thành nét bút; mảng tròn hoặc quá mập thì lấy đường viền. */
function shapesOf(m: Mask, area: number, color: number, epsilon: number): PictureShape[] {
  const toPage = (p: Point2D): Point2D => ({ x: (p.x + m.left) * 2, y: (p.y + m.top) * 2 });
  const cellPoint = (i: number): Point2D => ({ x: (i % m.w) + 0.5, y: Math.floor(i / m.w) + 0.5 });
  const dist = edgeDistance(m);
  const trails = traceTrails(m, thin(m));

  const kept = trails.filter((t) => {
    if (trails.length === 1) return true;
    const reach = Math.max(dist[t.cells[0]], dist[t.cells[t.cells.length - 1]]);
    // Nhánh cụt ngắn hơn nửa độ dày nét là gai do bào mỏng, không phải nét vẽ.
    if (t.loose > 0) return trailLength(m, t) > reach * 1.25;
    return t.closed || t.cells.length > 3;
  });
  const length = kept.reduce((sum, t) => sum + trailLength(m, t), 0);
  const radius = median(kept.flatMap((t) => t.cells.map((c) => dist[c])));

  if (kept.length > 0 && length > radius * 3) {
    // Tô thử lại bằng các nét tìm được, khớp với mực thật thì dùng.
    const painted = new Uint8Array(m.on.length);
    const lines: PictureShape[] = [];
    for (const t of kept) {
      const r = Math.max(0.6, median(t.cells.map((c) => dist[c])) - 0.35);
      const reach = Math.ceil(r);
      for (const c of t.cells) {
        for (let oy = -reach; oy <= reach; oy++) {
          for (let ox = -reach; ox <= reach; ox++) {
            const j = c + oy * m.w + ox;
            if (ox * ox + oy * oy <= (r + 0.35) * (r + 0.35) && j >= 0 && j < painted.length) painted[j] = 1;
          }
        }
      }
      const smooth = relax(t.cells.map(cellPoint), t.closed, 3).map(toPage);
      const points =
        t.closed && smooth.length > 4 ? simplifyClosedLoop(smooth, epsilon) : ramerDouglasPeucker(smooth, epsilon);
      lines.push({ color, kind: t.closed ? 'ring' : 'line', width: r * 4, points });
    }
    let hit = 0;
    let spill = 0;
    for (let i = 0; i < painted.length; i++) {
      if (!painted[i]) continue;
      if (m.on[i]) hit++;
      else spill++;
    }
    if (hit > area * 0.86 && spill < area * 0.22) return lines;
  }

  return outline(m)
    .filter((loop, i) => i === 0 || loop.length > 10)
    .map((loop, i) => ({
      color,
      kind: i === 0 ? ('blob' as const) : ('hole' as const),
      width: 0,
      points: simplifyClosedLoop(relax(loop, true, 2).map(toPage), epsilon * 1.1)
    }));
}

/** Đọc bức vẽ thành danh sách nét. */
export function tracePicture(img: Pixels, epsilon = 1.1, withPencil = true): PictureShape[] {
  const { labels, w, h } = labelInk(img);
  const shapes: PictureShape[] = [];
  const collect = (layer: Uint8Array, wants: (color: number) => boolean) => {
    const seen = new Uint8Array(layer.length);
    for (let start = 0; start < layer.length; start++) {
      const color = layer[start];
      if (color === NONE || seen[start] || !wants(color)) continue;
      seen[start] = 1;
      const cells = [start];
      for (let i = 0; i < cells.length; i++) {
        const x = cells[i] % w;
        const y = (cells[i] - x) / w;
        for (const [dx, dy] of RING) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (seen[n] || layer[n] !== color) continue;
          seen[n] = 1;
          cells.push(n);
        }
      }
      if (cells.length < (color === PENCIL ? 14 : 8)) continue;
      shapes.push(...shapesOf(new Mask(cells, w), cells.length, color, color === PENCIL ? epsilon * 1.7 : epsilon));
    }
  };
  collect(blackUnderneath(labels, w, h), () => true);
  collect(labels, (color) => color !== 0 && (withPencil || color !== PENCIL));
  return shapes;
}

/* ---------- Danh sách nét ↔ chuỗi trong link ---------- */

function pushVarint(buf: number[], value: number): void {
  let v = value;
  while (v > 127) {
    buf.push((v & 127) | 128);
    v >>>= 7;
  }
  buf.push(v);
}

const zigzag = (v: number) => (v < 0 ? -v * 2 - 1 : v * 2);
const unzigzag = (v: number) => (v & 1 ? -(v + 1) / 2 : v / 2);

function pack(shapes: PictureShape[]): string {
  const buf: number[] = [PICTURE_VERSION];
  pushVarint(buf, shapes.length);
  let px = 0;
  let py = 0;
  for (const s of shapes) {
    buf.push((s.color << 2) | KINDS.indexOf(s.kind));
    if (s.kind === 'line' || s.kind === 'ring') buf.push(Math.max(1, Math.min(255, Math.round(s.width))));
    pushVarint(buf, s.points.length);
    for (const p of s.points) {
      const x = Math.max(0, Math.min(PAGE_W, Math.round(p.x)));
      const y = Math.max(0, Math.min(PAGE_H, Math.round(p.y)));
      pushVarint(buf, zigzag(x - px));
      pushVarint(buf, zigzag(y - py));
      px = x;
      py = y;
    }
  }
  const crc = crc16Ccitt(Uint8Array.from(buf), buf.length);
  buf.push(crc >> 8, crc & 255);
  return bytesToBase64Url(Uint8Array.from(buf));
}

/**
 * Gói bức vẽ thành chuỗi. Nếu dài quá thì làm nét thô dần, rồi mới bỏ phần trang trí bằng bút chì.
 */
export function encodePicture(img: Pixels, maxChars = 1300): EncodedPicture {
  let best: EncodedPicture | null = null;
  for (const [epsilon, withPencil] of [
    [1.1, true],
    [1.8, true],
    [1.8, false],
    [3, false],
    [5, false]
  ] as const) {
    const shapes = tracePicture(img, epsilon, withPencil);
    const token = pack(shapes);
    if (!best || token.length < best.token.length) {
      best = { token, strokeCount: shapes.filter((s) => s.color !== PENCIL && s.kind !== 'hole').length };
    }
    if (token.length <= maxChars) break;
  }
  return best!;
}

const MAX_TOKEN_CHARS = 32_768;
const MAX_TOTAL_POINTS = 20_000;

export function decodePicture(token: string): PictureShape[] | null {
  if (!token || token.length > MAX_TOKEN_CHARS) return null;
  const bytes = base64UrlToBytes(token);
  if (!bytes || bytes.length < 4 || bytes[0] !== PICTURE_VERSION) return null;
  const end = bytes.length - 2;
  if (crc16Ccitt(bytes, end) !== ((bytes[end] << 8) | bytes[end + 1])) return null;

  let at = 1;
  const varint = (): number => {
    let v = 0;
    let shift = 0;
    for (;;) {
      if (at >= end || shift > 28) return NaN;
      const b = bytes[at++];
      v += (b & 127) * 2 ** shift;
      if (b < 128) return v;
      shift += 7;
    }
  };

  const count = varint();
  if (!(count <= 4000)) return null;
  const shapes: PictureShape[] = [];
  let totalPoints = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i++) {
    if (at >= end) return null;
    const head = bytes[at++];
    const color = head >> 2;
    const kind = KINDS[head & 3];
    if (color >= PICTURE_COLORS.length) return null;
    let width = 0;
    if (kind === 'line' || kind === 'ring') {
      if (at >= end) return null;
      width = bytes[at++];
    }
    const n = varint();
    if (!(n >= 1 && n <= 4000)) return null;
    totalPoints += n;
    if (totalPoints > MAX_TOTAL_POINTS) return null;
    const points: Point2D[] = [];
    for (let k = 0; k < n; k++) {
      x += unzigzag(varint());
      y += unzigzag(varint());
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      points.push({ x, y });
    }
    shapes.push({ color, kind, width, points });
  }
  return at === end ? shapes : null;
}

/* ---------- Vẽ lại lên giấy ---------- */

/** Uốn đường gấp khúc thành nét bút: lượn qua mọi điểm, chỉ giữ nhọn ở chỗ bẻ góc gắt. */
function softPath(ctx: CanvasRenderingContext2D, pts: Point2D[], closed: boolean): void {
  const n = pts.length;
  const at = (i: number) => pts[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  const lean = (i: number, len: number): Point2D => {
    const a = at(i - 1);
    const p = at(i);
    const b = at(i + 1);
    const inLen = Math.hypot(p.x - a.x, p.y - a.y);
    const outLen = Math.hypot(b.x - p.x, b.y - p.y);
    if (inLen < 0.01 || outLen < 0.01) return { x: 0, y: 0 };
    const cos = ((p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y)) / (inLen * outLen);
    if (cos < 0.45) return { x: 0, y: 0 };
    const tx = (p.x - a.x) / inLen + (b.x - p.x) / outLen;
    const ty = (p.y - a.y) / inLen + (b.y - p.y) / outLen;
    const size = Math.hypot(tx, ty) || 1;
    return { x: (tx / size) * len, y: (ty / size) * len };
  };
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = at(i);
    const q = at(i + 1);
    const third = Math.hypot(q.x - p.x, q.y - p.y) / 3;
    const a = lean(i, third);
    const b = lean(i + 1, third);
    ctx.bezierCurveTo(p.x + a.x, p.y + a.y, q.x - b.x, q.y - b.y, q.x, q.y);
  }
  if (closed) ctx.closePath();
}

/** Vẽ các nét lên giấy đã trải sẵn nền. */
export function paintPicture(shapes: PictureShape[], ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.scale(w / PAGE_W, h / PAGE_H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const color of PAINT_ORDER) {
    ctx.fillStyle = PICTURE_COLORS[color];
    ctx.strokeStyle = PICTURE_COLORS[color];
    for (let i = 0; i < shapes.length; i++) {
      const s = shapes[i];
      if (s.color !== color || s.kind === 'hole') continue;
      ctx.beginPath();
      if (s.kind === 'blob') {
        softPath(ctx, s.points, true);
        for (let k = i + 1; k < shapes.length && shapes[k].kind === 'hole'; k++) softPath(ctx, shapes[k].points, true);
        ctx.fill('evenodd');
        continue;
      }
      if (s.points.length === 1) {
        ctx.arc(s.points[0].x, s.points[0].y, s.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      softPath(ctx, s.points, s.kind === 'ring' && s.points.length > 2);
      ctx.lineWidth = s.width;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Vẽ một bản đã lưu lên giấy, bất kể nó ở kiểu mới (nét bút) hay kiểu cũ (khung va chạm).
 * Trả về false nếu chuỗi hỏng.
 */
export function paintToken(token: string, ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const shapes = decodePicture(token);
  if (shapes) {
    fillPaperBase(ctx, w, h);
    paintPicture(shapes, ctx, w, h);
    return true;
  }
  const old = decodeLevelFromToken(token);
  if (!old) return false;
  renderLevelPreviewToPaper(old, ctx, w, h);
  return true;
}
