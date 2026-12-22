/**
 * Tách bản vẽ trên giấy thành các lớp có thể cử động:
 *   giấy trắng  +  nét mực đứng yên  +  từng mảnh mực (xe, bánh, sao, nhân vật…)
 * Nhờ vậy khi chơi, thứ đang chạy chính là nét bút của người vẽ, không phải hình thay thế.
 *
 * Phần tính toán (`splitInk`, `inkMatches`, `cutMask`) làm việc trên mảng RGBA thuần để test được ngoài trình duyệt.
 */

export type InkFamily = 'dark' | 'orange' | 'yellow' | 'green' | 'purple' | 'pink';

export interface InkSprite {
  canvas: HTMLCanvasElement;
  /** Góc trái trên của mảnh, theo toạ độ trên giấy */
  x: number;
  y: number;
}

export interface InkPiece extends InkSprite {
  /** Điểm trên giấy trùng với tâm vật thể lúc chưa di chuyển */
  originX: number;
  originY: number;
  radius: number;
}

export interface CircleCut {
  kind: 'circle';
  x: number;
  y: number;
  radius: number;
}

export interface RectCut {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export type InkCut = CircleCut | RectCut;

export interface InkSceneRequest {
  vehicle: { chassis: RectCut[]; wheels: CircleCut[]; origin: { x: number; y: number } } | null;
  bars: { bar: RectCut; pivot: CircleCut }[];
  stars: CircleCut[];
  portals: CircleCut[];
  goal: CircleCut | null;
  hero: CircleCut | null;
}

export interface InkScene {
  paper: HTMLCanvasElement;
  /** Vài phiên bản hơi lệch nhau của nét mực đứng yên; đổi qua lại tạo cảm giác nét vẽ đang thở */
  inkFrames: HTMLCanvasElement[];
  chassis: InkPiece | null;
  /** Chỗ Mực ngồi, tính từ tâm khung xe lúc chưa nghiêng */
  seat: { x: number; y: number; radius: number; inside: boolean } | null;
  wheels: (InkPiece | null)[];
  bars: { bar: InkPiece | null; pivot: InkPiece | null }[];
  stars: (InkPiece | null)[];
  goal: InkPiece | null;
  hero: InkPiece | null;
}

const TILE = 30;

const FAMILY_HUE: Record<Exclude<InkFamily, 'dark'>, number> = {
  orange: 25,
  yellow: 50,
  green: 140,
  purple: 275,
  pink: 330
};

/** Ước lượng màu giấy theo từng ô nhỏ, để ảnh chụp có bóng đổ vẫn tách mực đúng. */
export function estimatePaperTiles(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { cols: number; rows: number; tiles: Float32Array } {
  const cols = Math.ceil(w / TILE);
  const rows = Math.ceil(h / TILE);
  const tiles = new Float32Array(cols * rows * 3);
  const known = new Uint8Array(cols * rows);
  const lums: number[] = [];
  const spreads: number[] = [];

  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const samples: number[] = [];
      for (let y = ty * TILE + 1; y < Math.min(h, (ty + 1) * TILE); y += 3) {
        for (let x = tx * TILE + 1; x < Math.min(w, (tx + 1) * TILE); x += 3) samples.push((y * w + x) * 4);
      }
      samples.sort((a, b) => data[b] + data[b + 1] + data[b + 2] - (data[a] + data[a + 1] + data[a + 2]));
      const take = Math.max(1, Math.floor(samples.length * 0.2));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < take; i++) {
        r += data[samples[i]];
        g += data[samples[i] + 1];
        b += data[samples[i] + 2];
      }
      const t = (ty * cols + tx) * 3;
      tiles[t] = r / take;
      tiles[t + 1] = g / take;
      tiles[t + 2] = b / take;
      lums.push((r + g + b) / take);
      const first = samples[0];
      const last = samples[take - 1];
      spreads.push(data[first] + data[first + 1] + data[first + 2] - (data[last] + data[last + 1] + data[last + 2]));
    }
  }

  const sorted = [...lums].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length * 0.6)] ?? 720;
  const chromaOf = (i: number) =>
    Math.max(tiles[i * 3], tiles[i * 3 + 1], tiles[i * 3 + 2]) - Math.min(tiles[i * 3], tiles[i * 3 + 1], tiles[i * 3 + 2]);
  const chromas = lums.map((_, i) => chromaOf(i)).sort((a, b) => a - b);
  // Ô gần như kín mực vẫn lọt vài điểm mép nửa màu; so với màu chung của tờ giấy để khỏi lấy nhầm chúng làm giấy.
  const chromaLimit = Math.min(62, (chromas[Math.floor(chromas.length / 2)] ?? 0) + 16);
  for (let i = 0; i < cols * rows; i++) {
    known[i] = lums[i] > median - 165 && chromaOf(i) < chromaLimit && spreads[i] < 90 ? 1 : 0;
  }

  // Ô bị mực phủ kín thì mượn màu của các ô giấy bên cạnh.
  for (let pass = 0; pass < cols + rows; pass++) {
    let missing = false;
    const add: [number, number, number, number][] = [];
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        const i = ty * cols + tx;
        if (known[i]) continue;
        missing = true;
        let n = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = tx + ox;
          const ny = ty + oy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (!known[j]) continue;
          n++;
          r += tiles[j * 3];
          g += tiles[j * 3 + 1];
          b += tiles[j * 3 + 2];
        }
        if (n > 0) add.push([i, r / n, g / n, b / n]);
      }
    }
    if (!missing || add.length === 0) break;
    for (const [i, r, g, b] of add) {
      tiles[i * 3] = r;
      tiles[i * 3 + 1] = g;
      tiles[i * 3 + 2] = b;
      known[i] = 1;
    }
  }
  return { cols, rows, tiles };
}

/** Chia ảnh thành lớp giấy sạch và lớp mực trong suốt. */
export function splitInk(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { paper: Uint8ClampedArray; ink: Uint8ClampedArray } {
  const { cols, rows, tiles } = estimatePaperTiles(data, w, h);
  const paper = new Uint8ClampedArray(data.length);
  const ink = new Uint8ClampedArray(data.length);
  const dist = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(rows - 1, y / TILE - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const ky = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(cols - 1, x / TILE - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const kx = fx - x0;
      const i = (y * w + x) * 4;
      const a = (y0 * cols + x0) * 3;
      const b = (y0 * cols + x1) * 3;
      const c = (y1 * cols + x0) * 3;
      const d = (y1 * cols + x1) * 3;
      const bg = (k: number) =>
        (tiles[a + k] * (1 - kx) + tiles[b + k] * kx) * (1 - ky) + (tiles[c + k] * (1 - kx) + tiles[d + k] * kx) * ky;
      const pr = bg(0);
      const pg = bg(1);
      const pb = bg(2);
      const far = Math.abs(data[i] - pr) + Math.abs(data[i + 1] - pg) + Math.abs(data[i + 2] - pb);
      dist[y * w + x] = far;
      const alpha = Math.max(0, Math.min(1, (far - 34) / 110));
      const wipe = Math.max(0, Math.min(1, (far - 22) / 16));
      paper[i] = data[i] + (pr - data[i]) * wipe;
      paper[i + 1] = data[i + 1] + (pg - data[i + 1]) * wipe;
      paper[i + 2] = data[i + 2] + (pb - data[i + 2]) * wipe;
      paper[i + 3] = 255;
      if (alpha > 0) {
        // Trả lại màu mực gốc (bỏ phần giấy trộn lẫn ở nét nhạt).
        ink[i] = pr + (data[i] - pr) / alpha;
        ink[i + 1] = pg + (data[i + 1] - pg) / alpha;
        ink[i + 2] = pb + (data[i + 2] - pb) / alpha;
        ink[i + 3] = alpha * 255;
      }
    }
  }
  return { paper, ink: softenEdges(data, paper, ink, dist, w, h) };
}

/**
 * Mép nét bút là màu mực trộn với giấy. Lấy màu của điểm đậm nhất ngay cạnh nó làm màu mực thật,
 * còn độ nhạt chuyển thành độ trong suốt, để mảnh cắt ra không dính viền xám.
 */
function softenEdges(
  data: Uint8ClampedArray,
  paper: Uint8ClampedArray,
  ink: Uint8ClampedArray,
  dist: Float32Array,
  w: number,
  h: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(ink);
  const reach = 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (dist[p] <= 28) continue;
      let q = p;
      for (let ny = Math.max(0, y - reach); ny <= Math.min(h - 1, y + reach); ny++) {
        for (let nx = Math.max(0, x - reach); nx <= Math.min(w - 1, x + reach); nx++) {
          if (dist[ny * w + nx] > dist[q]) q = ny * w + nx;
        }
      }
      if (dist[q] < dist[p] * 1.15) continue;
      const mix = dist[p] / dist[q];
      let off = 0;
      for (let k = 0; k < 3; k++) {
        const ground = paper[p * 4 + k];
        off += Math.abs(data[p * 4 + k] - ground - (data[q * 4 + k] - ground) * mix);
      }
      // Không nằm giữa màu giấy và màu mực đậm: đây là chỗ hai màu mực giáp nhau, giữ nguyên.
      if (off > 48) continue;
      out[p * 4] = ink[q * 4];
      out[p * 4 + 1] = ink[q * 4 + 1];
      out[p * 4 + 2] = ink[q * 4 + 2];
      out[p * 4 + 3] = ink[q * 4 + 3] * mix;
    }
  }
  return out;
}

/** Một điểm mực có thuộc nhóm màu cần cắt hay không. */
export function inkMatches(r: number, g: number, b: number, family: InkFamily): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (family === 'dark') return max < 150 && chroma < 70;
  if (chroma < 26) return false;
  let hue: number;
  if (max === r) hue = 60 * (((g - b) / chroma) % 6);
  else if (max === g) hue = 60 * ((b - r) / chroma + 2);
  else hue = 60 * ((r - g) / chroma + 4);
  hue = (hue + 360) % 360;
  const diff = Math.abs(((hue - FAMILY_HUE[family] + 540) % 360) - 180);
  return diff <= (family === 'yellow' ? 16 : family === 'orange' ? 16 : 36);
}

function cutBounds(cuts: InkCut[], pad: number): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of cuts) {
    const hw =
      c.kind === 'circle'
        ? c.radius
        : (Math.abs(Math.cos(c.angle)) * c.width + Math.abs(Math.sin(c.angle)) * c.height) / 2;
    const hh =
      c.kind === 'circle'
        ? c.radius
        : (Math.abs(Math.sin(c.angle)) * c.width + Math.abs(Math.cos(c.angle)) * c.height) / 2;
    x0 = Math.min(x0, c.x - hw - pad);
    y0 = Math.min(y0, c.y - hh - pad);
    x1 = Math.max(x1, c.x + hw + pad);
    y1 = Math.max(y1, c.y + hh + pad);
  }
  return { x0, y0, x1, y1 };
}

export function cutContains(c: InkCut, x: number, y: number, pad: number): boolean {
  const dx = x - c.x;
  const dy = y - c.y;
  if (c.kind === 'circle') return dx * dx + dy * dy <= (c.radius + pad) * (c.radius + pad);
  const cos = Math.cos(-c.angle);
  const sin = Math.sin(-c.angle);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= c.width / 2 + pad && Math.abs(ly) <= c.height / 2 + pad;
}

/**
 * Lấy mực thuộc `family` trong vùng `cuts` ra khỏi lớp mực đứng yên và trả về mảnh vừa cắt.
 * Trả về null khi vùng đó gần như không có mực (ví dụ màn chơi mở từ link).
 */
export function cutInk(
  ink: Uint8ClampedArray,
  w: number,
  h: number,
  cuts: InkCut[],
  family: InkFamily,
  pad: number
): { data: Uint8ClampedArray; x: number; y: number; w: number; h: number } | null {
  if (cuts.length === 0) return null;
  const b = cutBounds(cuts, pad);
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.y0));
  const x1 = Math.min(w, Math.ceil(b.x1));
  const y1 = Math.min(h, Math.ceil(b.y1));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;

  const out = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
  let picked = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (ink[i + 3] === 0) continue;
      if (!inkMatches(ink[i], ink[i + 1], ink[i + 2], family)) continue;
      if (!cuts.some((c) => cutContains(c, x + 0.5, y + 0.5, pad))) continue;
      const o = ((y - y0) * (x1 - x0) + (x - x0)) * 4;
      out[o] = ink[i];
      out[o + 1] = ink[i + 1];
      out[o + 2] = ink[i + 2];
      out[o + 3] = ink[i + 3];
      ink[i + 3] = 0;
      picked++;
    }
  }
  if (picked < 24) return null;
  sweepCrumbs(ink, w, h, out, x0, y0, x1 - x0, y1 - y0);
  return { data: out, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Vụn mực dưới 80 điểm dính ngay mép vừa cắt là phần đuôi nét bị bỏ sót; quét đi để giấy sạch. */
function sweepCrumbs(
  ink: Uint8ClampedArray,
  w: number,
  h: number,
  cut: Uint8ClampedArray,
  cx: number,
  cy: number,
  cw: number,
  ch: number
): void {
  const limit = 80;
  const seen = new Set<number>();
  /** Điểm thuộc nét lớn: chạm vào là biết không phải vụn */
  const large = new Set<number>();
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (cut[(y * cw + x) * 4 + 3] === 0) continue;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const sx = cx + x + ox;
        const sy = cy + y + oy;
        const start = sy * w + sx;
        if (sx < 0 || sy < 0 || sx >= w || sy >= h || ink[start * 4 + 3] === 0 || seen.has(start)) continue;
        const blob = [start];
        seen.add(start);
        let isLarge = false;
        for (let i = 0; i < blob.length && !isLarge; i++) {
          const bx = blob[i] % w;
          const by = (blob[i] - bx) / w;
          if (blob.length > limit) isLarge = true;
          for (let ny = Math.max(0, by - 1); ny <= Math.min(h - 1, by + 1); ny++) {
            for (let nx = Math.max(0, bx - 1); nx <= Math.min(w - 1, bx + 1); nx++) {
              const n = ny * w + nx;
              if (large.has(n)) isLarge = true;
              if (ink[n * 4 + 3] === 0 || seen.has(n)) continue;
              seen.add(n);
              blob.push(n);
            }
          }
        }
        if (blob.length > limit) isLarge = true;
        for (const n of blob) {
          if (isLarge) large.add(n);
          else ink[n * 4 + 3] = 0;
        }
      }
    }
  }
}

/**
 * Tìm chỗ ngồi trong mảnh khung xe: ô trống lớn nhất có mực bao cả bốn phía (cửa sổ).
 * Xe không có cửa sổ thì ngồi trên nóc. Toạ độ tính từ góc trái trên của mảnh.
 */
export function findSeat(data: Uint8ClampedArray, w: number, h: number): { x: number; y: number; radius: number; inside: boolean } {
  const solid = (x: number, y: number) => data[(y * w + x) * 4 + 3] > 110;
  let best = { x: w / 2, y: 0, radius: 0, inside: false };
  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      if (solid(x, y)) continue;
      let up = y;
      while (up >= 0 && !solid(x, up)) up--;
      let down = y;
      while (down < h && !solid(x, down)) down++;
      let left = x;
      while (left >= 0 && !solid(left, y)) left--;
      let right = x;
      while (right < w && !solid(right, y)) right++;
      if (up < 0 || down >= h || left < 0 || right >= w) continue;
      let radius = Math.min(y - up, down - y, x - left, right - x);
      if (radius <= best.radius) continue;
      for (let a = 0; a < 16 && radius > best.radius; a++) {
        const cos = Math.cos((a * Math.PI) / 8);
        const sin = Math.sin((a * Math.PI) / 8);
        for (let r = 2; r < radius; r += 1) {
          const px = Math.round(x + cos * r);
          const py = Math.round(y + sin * r);
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          if (solid(px, py)) {
            radius = r;
            break;
          }
        }
      }
      if (radius > best.radius) best = { x, y, radius, inside: true };
    }
  }
  if (best.radius >= 7) return best;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    let n = 0;
    for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue;
      sum += x;
      n++;
    }
    if (n >= 6) return { x: sum / n, y, radius: 0, inside: false };
  }
  return { x: w / 2, y: 0, radius: 0, inside: false };
}

function toCanvas(data: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Làm lệch ảnh theo từng dải mảnh, không để lộ đường nối. */
export function wobbleCanvas(src: HTMLCanvasElement, seed: number, amp: number): HTMLCanvasElement {
  const { width: w, height: h } = src;
  const make = () => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const mid = make();
  const mctx = mid.getContext('2d')!;
  for (let y = 0; y < h; y += 3) {
    const dx = amp * (Math.sin(y * 0.043 + seed * 2.1) + 0.55 * Math.sin(y * 0.127 + seed * 4.7));
    mctx.drawImage(src, 0, y, w, 3, dx, y, w, 3);
  }
  const out = make();
  const octx = out.getContext('2d')!;
  for (let x = 0; x < w; x += 3) {
    const dy = amp * (Math.sin(x * 0.047 + seed * 1.7) + 0.55 * Math.sin(x * 0.117 + seed * 3.3));
    octx.drawImage(mid, x, 0, 3, h, x, dy, 3, h);
  }
  return out;
}

export function buildInkScene(
  source: HTMLCanvasElement,
  req: InkSceneRequest,
  options: { frames: number }
): InkScene | null {
  const ctx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx || typeof ctx.getImageData !== 'function') return null;
  const w = source.width;
  const h = source.height;
  const img = ctx.getImageData(0, 0, w, h);
  if (!img?.data || img.data.length < w * h * 4) return null;

  const { paper, ink } = splitInk(img.data, w, h);
  const piece = (
    cuts: InkCut[],
    family: InkFamily,
    pad: number,
    origin: { x: number; y: number },
    radius = 0
  ): InkPiece | null => {
    const cut = cutInk(ink, w, h, cuts, family, pad);
    if (!cut) return null;
    return {
      canvas: toCanvas(cut.data, cut.w, cut.h),
      x: cut.x,
      y: cut.y,
      originX: origin.x,
      originY: origin.y,
      radius
    };
  };

  const wheels = (req.vehicle?.wheels ?? []).map((c) => piece([c], 'purple', 7, c, c.radius));
  const chassis = req.vehicle ? piece(req.vehicle.chassis, 'dark', 6, req.vehicle.origin) : null;
  let seat: InkScene['seat'] = null;
  if (chassis) {
    const { width, height } = chassis.canvas;
    const px = chassis.canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const found = findSeat(px, width, height);
    seat = { ...found, x: found.x + chassis.x - chassis.originX, y: found.y + chassis.y - chassis.originY };
  }
  const bars = req.bars.map(({ bar, pivot }) => ({
    pivot: piece([pivot], 'purple', 7, pivot, pivot.radius),
    bar: piece([bar], 'dark', 6, bar)
  }));
  const stars = req.stars.map((c) => piece([c], 'yellow', 10, c, c.radius));
  const goal = req.goal ? piece([req.goal], 'green', 10, req.goal, req.goal.radius) : null;
  const hero = req.hero ? piece([req.hero], 'orange', 10, req.hero, req.hero.radius) : null;
  for (const c of req.portals) cutInk(ink, w, h, [c], 'pink', 12);

  const still = toCanvas(ink, w, h);
  const inkFrames = [still];
  for (let i = 1; i < options.frames; i++) inkFrames.push(wobbleCanvas(still, i, 0.85));

  return { paper: toCanvas(paper, w, h), inkFrames, chassis, seat, wheels, bars, stars, goal, hero };
}
