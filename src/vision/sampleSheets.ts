import { splitInk, wobbleCanvas } from '../game/inkScene';
import { computeHomography, type QuadCorners } from './homography';

export interface SampleSheet {
  id: string;
  name: string;
  description: string;
  /** 1 = Lăn đi, 2 = Xưởng xe, 3 = Cổng và cửa xoay */
  chapter: 1 | 2 | 3;
  /** Trang này là ảnh chụp tờ giấy nằm nghiêng trên bàn, dùng để thử phần tự nắn phẳng */
  isTiltedPhoto?: boolean;
  /** Trang có vẽ sẵn một chiếc xe */
  prefersVehicle?: boolean;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

function drawPaperStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r = 18): void {
  ctx.save();
  ctx.fillStyle = '#facc15';
  drawStarPath(ctx, cx, cy, r * 1.18);
  ctx.fill();
  ctx.restore();
}

/** Ngôi sao mập, cánh ngắn: vẫn đủ đặc để máy quét nhận ra là một chấm vàng. */
export function drawStarPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.56;
    const a = (i * Math.PI) / 5 - Math.PI / 2 + 0.08;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function fillPaperBase(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Tạo màu giấy A4 hơi ngà + gradient bóng nhẹ mô phỏng ánh sáng thật trên bàn
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#fcfbf7');
  grad.addColorStop(1, '#edeae0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Kẻ dòng mờ cực nhẹ (CV pipeline sẽ tự loại bỏ nhờ ngưỡng tách mực!)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let y = 40; y < h; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

/**
 * Chiếu phối cảnh một ảnh tờ A4 phẳng lên mặt bàn gỗ tối theo 4 góc tứ giác nghiêng
 * để người dùng không có webcam vẫn test được Homography 3x3 trực tiếp.
 */
function drawTiltedPaperOnDesk(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  drawFlatSheet: (flatCtx: CanvasRenderingContext2D, fw: number, fh: number) => void
): void {
  // Nền bàn gỗ tối
  const deskGrad = ctx.createLinearGradient(0, 0, w, h);
  deskGrad.addColorStop(0, '#2a2018');
  deskGrad.addColorStop(0.5, '#1f1712');
  deskGrad.addColorStop(1, '#140f0c');
  ctx.fillStyle = deskGrad;
  ctx.fillRect(0, 0, w, h);

  // Vân gỗ nhẹ
  ctx.strokeStyle = 'rgba(255, 224, 190, 0.04)';
  ctx.lineWidth = 2;
  for (let y = 18; y < h; y += 26) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(w * 0.33, y + 6, w * 0.66, y - 6, w, y + 2);
    ctx.stroke();
  }

  // Vẽ bản vẽ phẳng trên canvas tạm
  const flatCanvas = document.createElement('canvas');
  flatCanvas.width = w;
  flatCanvas.height = h;
  const flatCtx = flatCanvas.getContext('2d');
  if (!flatCtx) return;
  drawFlatSheet(flatCtx, w, h);

  // 4 góc tờ A4 nằm nghiêng phối cảnh (trên nhỏ hơn dưới giống góc chụp điện thoại)
  const tiltedQuad: QuadCorners = [
    { x: Math.round(w * 0.17), y: Math.round(h * 0.12) },
    { x: Math.round(w * 0.85), y: Math.round(h * 0.17) },
    { x: Math.round(w * 0.92), y: Math.round(h * 0.87) },
    { x: Math.round(w * 0.09), y: Math.round(h * 0.81) }
  ];

  // Đổ bóng nhẹ dưới tờ giấy
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.moveTo(tiltedQuad[0].x + 8, tiltedQuad[0].y + 10);
  ctx.lineTo(tiltedQuad[1].x + 8, tiltedQuad[1].y + 10);
  ctx.lineTo(tiltedQuad[2].x + 8, tiltedQuad[2].y + 10);
  ctx.lineTo(tiltedQuad[3].x + 8, tiltedQuad[3].y + 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const flatQuad: QuadCorners = [
    { x: 0, y: 0 },
    { x: w - 1, y: 0 },
    { x: w - 1, y: h - 1 },
    { x: 0, y: h - 1 }
  ];
  const H = computeHomography(tiltedQuad, flatQuad);
  if (!H) return;

  const flatImg = flatCtx.getImageData(0, 0, w, h);
  const dstImg = ctx.getImageData(0, 0, w, h);
  const fData = flatImg.data;
  const dData = dstImg.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;

  const minX = Math.max(0, Math.floor(Math.min(...tiltedQuad.map((p) => p.x))));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(...tiltedQuad.map((p) => p.x))));
  const minY = Math.max(0, Math.floor(Math.min(...tiltedQuad.map((p) => p.y))));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(...tiltedQuad.map((p) => p.y))));

  for (let y = minY; y <= maxY; y++) {
    const rowU = h1 * y + h2;
    const rowV = h4 * y + h5;
    const rowW = h7 * y + h8;
    for (let x = minX; x <= maxX; x++) {
      const denom = h6 * x + rowW;
      const u = (h0 * x + rowU) / denom;
      const v = (h3 * x + rowV) / denom;
      if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;

      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x0 + 1) * 4;
      const i01 = ((y0 + 1) * w + x0) * 4;
      const i11 = ((y0 + 1) * w + x0 + 1) * 4;
      const outIdx = (y * w + x) * 4;

      dData[outIdx] =
        fData[i00] * w00 + fData[i10] * w10 + fData[i01] * w01 + fData[i11] * w11;
      dData[outIdx + 1] =
        fData[i00 + 1] * w00 + fData[i10 + 1] * w10 + fData[i01 + 1] * w01 + fData[i11 + 1] * w11;
      dData[outIdx + 2] =
        fData[i00 + 2] * w00 + fData[i10 + 2] * w10 + fData[i01 + 2] * w01 + fData[i11 + 2] * w11;
      dData[outIdx + 3] = 255;
    }
  }

  ctx.putImageData(dstImg, 0, 0);
}

type Pt = [number, number];

const PEN = {
  wall: '#18181b',
  spring: '#2563eb',
  turbo: '#06b6d4',
  spike: '#dc2626',
  hero: '#f97316',
  star: '#facc15',
  goal: '#16a34a',
  wheel: '#9333ea',
  portal: '#ec4899',
  /** Bút chì: đủ nhạt để máy quét bỏ qua, đủ rõ để mắt người thấy bức tranh */
  pencil: '#dad7cd'
};

/** Nét cong mềm đi qua mọi điểm (Catmull-Rom), giống tay đưa bút hơn là thước kẻ. */
function curve(ctx: CanvasRenderingContext2D, color: string, width: number, pts: Pt[], closed = false): void {
  const n = pts.length;
  const at = (i: number): Pt => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    ctx.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1]
    );
  }
  if (closed) ctx.closePath();
  ctx.stroke();
}

function line(ctx: CanvasRenderingContext2D, color: string, width: number, ...pts: Pt[]): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, r: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

const ink = (ctx: CanvasRenderingContext2D, ...pts: Pt[]): void => curve(ctx, PEN.wall, 14, pts);
const wall = (ctx: CanvasRenderingContext2D, ...pts: Pt[]): void => line(ctx, PEN.wall, 14, ...pts);
const pencil = (ctx: CanvasRenderingContext2D, ...pts: Pt[]): void => curve(ctx, PEN.pencil, 5, pts);
const hero = (ctx: CanvasRenderingContext2D, x: number, y: number): void => dot(ctx, PEN.hero, x, y, 21);
const goal = (ctx: CanvasRenderingContext2D, x: number, y: number): void => dot(ctx, PEN.goal, x, y, 28);
const stars = (ctx: CanvasRenderingContext2D, ...pts: Pt[]): void =>
  pts.forEach(([x, y]) => drawPaperStar(ctx, x, y));

/** Một cái gai: nét đỏ hình chữ V ngược mọc lên từ mặt đất. */
function spike(ctx: CanvasRenderingContext2D, x: number, y: number, size = 30, lean = 0): void {
  line(ctx, PEN.spike, 11, [x - size * 0.36, y], [x + lean, y - size], [x + size * 0.36, y]);
}

function pencilSun(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  curve(ctx, PEN.pencil, 5, [[x + r, y], [x, y + r], [x - r, y], [x, y - r]], true);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    line(ctx, PEN.pencil, 5, [x + Math.cos(a) * (r + 9), y + Math.sin(a) * (r + 9)], [x + Math.cos(a) * (r + 24), y + Math.sin(a) * (r + 24)]);
  }
}

function pencilCloud(ctx: CanvasRenderingContext2D, x: number, y: number, k = 1): void {
  curve(ctx, PEN.pencil, 5, [
    [x - 46 * k, y + 12 * k], [x - 52 * k, y - 8 * k], [x - 26 * k, y - 16 * k], [x - 6 * k, y - 32 * k],
    [x + 20 * k, y - 18 * k], [x + 46 * k, y - 14 * k], [x + 48 * k, y + 10 * k], [x, y + 15 * k]
  ], true);
}

function pencilWaves(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number): void {
  const pts: Pt[] = [];
  for (let x = x0, i = 0; x <= x1; x += 24, i++) pts.push([x, y + (i % 2 ? -7 : 5)]);
  pencil(ctx, ...pts);
}

function pencilTree(ctx: CanvasRenderingContext2D, x: number, ground: number, k = 1): void {
  pencil(ctx, [x - 7 * k, ground], [x - 5 * k, ground - 50 * k]);
  pencil(ctx, [x + 8 * k, ground], [x + 6 * k, ground - 50 * k]);
  pencilCloud(ctx, x, ground - 76 * k, 0.92 * k);
}

/** Xe con: khung đen, hai bánh tím. (x, y) là điểm giữa hai bánh. */
function car(ctx: CanvasRenderingContext2D, x: number, y: number, roof: 'cab' | 'tent' | 'truck' = 'cab'): void {
  wall(ctx, [x - 54, y - 15], [x + 54, y - 15]);
  if (roof === 'cab') wall(ctx, [x - 30, y - 15], [x - 12, y - 52], [x + 26, y - 52], [x + 41, y - 15]);
  else if (roof === 'tent') wall(ctx, [x - 24, y - 15], [x + 6, y - 54], [x + 40, y - 15]);
  else wall(ctx, [x + 2, y - 15], [x + 2, y - 54], [x + 44, y - 54], [x + 44, y - 15]);
  dot(ctx, PEN.wheel, x - 52, y, 21);
  dot(ctx, PEN.wheel, x + 52, y, 21);
}

function page(draw: (ctx: CanvasRenderingContext2D) => void): SampleSheet['draw'] {
  return (ctx, w, h) => {
    fillPaperBase(ctx, w, h);
    ctx.save();
    ctx.scale(w / 900, h / 600);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    draw(ctx);
    ctx.restore();
  };
}

// Mỗi trang là một bức tranh. Nét đen của tranh chính là mặt đất, nên đọc tranh cũng là đọc đường đi.
const drawWhale = page((ctx) => {
  pencilSun(ctx, 800, 86, 34);
  pencilCloud(ctx, 610, 96);
  pencilWaves(ctx, 12, 156, 470);
  pencilWaves(ctx, 760, 890, 500);
  pencilWaves(ctx, 250, 700, 586);
  // Mỏm đá
  ink(ctx, [10, 330], [70, 326], [118, 352], [132, 420], [124, 560]);
  // Cá voi
  ink(
    ctx, [812, 312], [770, 372], [700, 392], [620, 340], [520, 286], [400, 268], [290, 290], [214, 350], [190, 430],
    [232, 510], [350, 556], [500, 548], [620, 500], [716, 440], [782, 420], [850, 400], [886, 336], [842, 352], [812, 312]
  );
  pencil(ctx, [250, 470], [330, 500], [430, 502], [520, 480]);
  pencil(ctx, [420, 440], [450, 500], [520, 505], [480, 440]);
  dot(ctx, PEN.wall, 276, 398, 11);
  ink(ctx, [214, 452], [252, 462], [290, 446]);
  // Vòi nước
  curve(ctx, PEN.spring, 16, [[356, 262], [400, 252], [446, 260]]);
  pencil(ctx, [400, 226], [396, 160], [366, 118]);
  pencil(ctx, [410, 226], [418, 160], [452, 124]);
  spike(ctx, 160, 588, 26);
  hero(ctx, 58, 270);
  goal(ctx, 836, 262);
  stars(ctx, [400, 88], [566, 236], [722, 320]);
});

const drawStego = page((ctx) => {
  pencilSun(ctx, 96, 92, 32);
  pencilTree(ctx, 62, 588, 0.9);
  pencil(ctx, [160, 590], [420, 584], [880, 590]);
  // Lưng, đầu, chân, bụng: đi một vòng không nhấc bút
  ink(
    ctx, [14, 402], [90, 424], [176, 410], [262, 344], [360, 286], [466, 270], [570, 292], [644, 336], [706, 338],
    [748, 292], [806, 268], [866, 286], [882, 330], [838, 358], [776, 372], [732, 428], [700, 470], [704, 572],
    [646, 572], [636, 486], [520, 504], [404, 494], [394, 572], [334, 572], [322, 478], [236, 448], [130, 466], [14, 402]
  );
  dot(ctx, PEN.wall, 818, 312, 8);
  pencil(ctx, [440, 360], [470, 380], [452, 408]);
  pencil(ctx, [540, 380], [566, 402], [546, 428]);
  spike(ctx, 236, 356, 38, 6);
  spike(ctx, 344, 290, 44, 4);
  spike(ctx, 470, 264, 48);
  spike(ctx, 594, 298, 42, -4);
  hero(ctx, 56, 350);
  goal(ctx, 812, 210);
  stars(ctx, [290, 236], [408, 160], [534, 176]);
});

const drawPlayground = page((ctx) => {
  pencilSun(ctx, 470, 80, 30);
  pencilTree(ctx, 700, 540, 1.1);
  // Cầu trượt
  ink(ctx, [12, 176], [96, 176], [136, 200], [214, 312], [262, 362], [322, 376]);
  pencil(ctx, [36, 184], [30, 580]);
  pencil(ctx, [92, 184], [98, 580]);
  for (let y = 236; y < 570; y += 52) pencil(ctx, [36, y], [92, y + 2]);
  // Bập bênh
  line(ctx, PEN.wall, 16, [386, 446], [646, 446]);
  dot(ctx, PEN.wheel, 516, 446, 16);
  pencil(ctx, [516, 470], [470, 578]);
  pencil(ctx, [516, 470], [562, 578]);
  // Bạt nhún
  line(ctx, PEN.spring, 16, [676, 474], [776, 474]);
  pencil(ctx, [682, 490], [672, 588]);
  pencil(ctx, [770, 490], [780, 588]);
  // Nhà trên cây
  wall(ctx, [888, 250], [782, 250]);
  pencil(ctx, [820, 264], [826, 420], [812, 590]);
  pencil(ctx, [866, 264], [868, 420], [884, 590]);
  pencil(ctx, [770, 150], [832, 86], [892, 146]);
  for (let x = 30; x < 660; x += 74) spike(ctx, x, 592, 24);
  hero(ctx, 56, 124);
  goal(ctx, 838, 206);
  stars(ctx, [250, 292], [516, 356], [726, 250]);
});

const drawHouse = page((ctx) => {
  pencilCloud(ctx, 72, 90, 0.8);
  pencil(ctx, [690, 60], [700, 30], [680, 8]);
  // Mái và hai bức tường
  wall(ctx, [70, 178], [450, 22], [830, 178]);
  wall(ctx, [112, 170], [112, 582], [790, 582], [790, 170]);
  // Bốn tầng, mỗi tầng hở một đầu
  wall(ctx, [112, 196], [690, 196]);
  wall(ctx, [790, 326], [218, 326]);
  wall(ctx, [112, 456], [690, 456]);
  // Cửa sổ, tranh, ghế
  pencil(ctx, [420, 110], [480, 110], [480, 156], [420, 156], [420, 110]);
  pencil(ctx, [600, 226], [670, 226], [670, 286], [600, 286], [600, 226]);
  pencil(ctx, [170, 356], [230, 356], [230, 410], [170, 410], [170, 356]);
  pencil(ctx, [636, 576], [636, 520], [700, 520], [700, 576]);
  spike(ctx, 410, 190, 28);
  spike(ctx, 470, 320, 30);
  spike(ctx, 322, 320, 30);
  spike(ctx, 300, 450, 30);
  spike(ctx, 520, 450, 30);
  hero(ctx, 300, 150);
  goal(ctx, 176, 536);
  stars(ctx, [508, 130], [396, 256], [410, 392]);
});

const drawFirstRoad = page((ctx) => {
  pencilSun(ctx, 120, 90, 34);
  pencilCloud(ctx, 420, 84, 1.1);
  pencilTree(ctx, 268, 420, 0.95);
  pencilTree(ctx, 832, 318, 0.9);
  // Đường làng, lòng suối, dốc sang bờ bên kia
  ink(
    ctx, [8, 452], [110, 456], [210, 436], [300, 420], [366, 446], [404, 520], [470, 552], [548, 524], [588, 452],
    [660, 388], [742, 332], [820, 318], [894, 322]
  );
  curve(ctx, PEN.spring, 16, [[420, 490], [452, 482], [486, 490], [520, 482], [556, 490]]);
  pencilWaves(ctx, 440, 540, 522);
  car(ctx, 112, 418);
  hero(ctx, 112, 340);
  goal(ctx, 846, 262);
  stars(ctx, [318, 330], [488, 300], [668, 292]);
});

const drawVolcano = page((ctx) => {
  pencil(ctx, [430, 236], [410, 190], [440, 150], [412, 104], [450, 60]);
  pencil(ctx, [486, 236], [500, 186], [476, 146], [510, 98], [484, 48]);
  pencilTree(ctx, 60, 506, 0.8);
  // Sườn núi, miệng núi, sườn bên kia
  ink(ctx, [8, 516], [96, 516], [180, 496], [280, 420], [386, 302]);
  ink(ctx, [386, 302], [412, 356], [462, 372], [512, 356], [540, 306]);
  ink(ctx, [540, 306], [632, 404], [724, 480], [800, 506], [894, 508]);
  curve(ctx, PEN.spike, 13, [[424, 336], [444, 326], [464, 336], [484, 326], [502, 336]]);
  curve(ctx, PEN.turbo, 14, [[196, 474], [286, 402], [372, 306]]);
  spike(ctx, 690, 448, 32, 8);
  pencil(ctx, [250, 520], [300, 540], [360, 520]);
  pencil(ctx, [560, 470], [610, 500], [660, 520]);
  car(ctx, 82, 480, 'tent');
  hero(ctx, 82, 400);
  goal(ctx, 838, 448);
  stars(ctx, [462, 200], [596, 250], [716, 336]);
});

const drawBridge = page((ctx) => {
  pencilSun(ctx, 812, 84, 30);
  // Trụ và dây treo
  pencil(ctx, [252, 372], [252, 130]);
  pencil(ctx, [676, 372], [676, 130]);
  pencil(ctx, [30, 330], [252, 134], [464, 320], [676, 134], [890, 320]);
  for (const x of [320, 380, 440, 500, 560, 620]) pencil(ctx, [x, 262 + Math.abs(464 - x) * -0.55 + 60], [x, 374]);
  // Hai bờ
  ink(ctx, [8, 366], [110, 372], [214, 392], [226, 470], [206, 584]);
  ink(ctx, [894, 350], [800, 368], [706, 392], [694, 470], [716, 584]);
  // Hai nhịp cầu lắc lư
  line(ctx, PEN.wall, 16, [254, 400], [440, 400]);
  dot(ctx, PEN.wheel, 347, 400, 16);
  line(ctx, PEN.wall, 16, [484, 400], [670, 400]);
  dot(ctx, PEN.wheel, 577, 400, 16);
  // Hàm cá sấu
  for (let x = 282; x <= 650; x += 46) spike(ctx, x, 578, 38);
  pencil(ctx, [236, 548], [262, 520], [300, 512]);
  spike(ctx, 764, 372, 28);
  car(ctx, 96, 334, 'truck');
  hero(ctx, 96, 250);
  goal(ctx, 838, 294);
  stars(ctx, [346, 300], [462, 236], [578, 300]);
});

const drawCaterpillar = page((ctx) => {
  pencilCloud(ctx, 150, 92);
  // Con sâu đang bò
  const humps: Pt[] = [];
  for (let i = 0; i < 5; i++) {
    const x = 70 + i * 104;
    humps.push([x, 446], [x + 22, 392], [x + 52, 372], [x + 82, 392]);
  }
  ink(ctx, ...humps, [590, 440], [600, 380], [642, 336], [696, 340], [724, 390], [708, 440], [652, 462], [560, 470], [340, 474], [120, 472], [70, 446]);
  dot(ctx, PEN.wall, 672, 382, 9);
  ink(ctx, [676, 420], [694, 412]);
  pencil(ctx, [650, 330], [636, 276], [616, 262]);
  pencil(ctx, [684, 332], [700, 276], [722, 266]);
  for (let i = 0; i < 6; i++) pencil(ctx, [110 + i * 96, 482], [106 + i * 96, 520]);
  // Cây nấm và chiếc lá
  curve(ctx, PEN.spring, 16, [[748, 520], [776, 492], [812, 484], [848, 494], [874, 520]]);
  pencil(ctx, [796, 534], [794, 590]);
  pencil(ctx, [830, 534], [832, 590]);
  ink(ctx, [894, 226], [820, 216], [748, 246]);
  for (let x = 250; x <= 700; x += 90) spike(ctx, x, 592, 24);
  spike(ctx, 330, 374, 30);
  hero(ctx, 100, 310);
  goal(ctx, 838, 166);
  stars(ctx, [330, 262], [522, 290], [700, 232]);
});

const drawCastle = page((ctx) => {
  pencil(ctx, [394, 34], [394, 8], [430, 16], [394, 24]);
  pencilCloud(ctx, 160, 80);
  pencil(ctx, [600, 120], [600, 60], [640, 60], [640, 120]);
  // Bãi cỏ trước thành
  ink(ctx, [8, 420], [90, 424], [190, 452], [280, 462], [352, 462]);
  // Tường thành có lỗ châu mai
  wall(ctx, [366, 592], [366, 70], [346, 70], [346, 40], [380, 40], [380, 58], [406, 58], [406, 40], [440, 40], [440, 70], [420, 70], [420, 176]);
  // Cầu thang trong thành
  wall(ctx, [420, 176], [560, 176], [560, 262], [690, 262], [690, 350], [800, 350]);
  wall(ctx, [892, 470], [620, 470]);
  pencil(ctx, [470, 592], [470, 420], [510, 380], [550, 420], [550, 592]);
  spike(ctx, 196, 446, 32);
  spike(ctx, 624, 256, 30);
  spike(ctx, 742, 464, 34);
  dot(ctx, PEN.portal, 310, 404, 22);
  dot(ctx, PEN.portal, 478, 116, 22);
  hero(ctx, 58, 364);
  goal(ctx, 654, 416);
  stars(ctx, [196, 330], [626, 168], [842, 300]);
});

const drawWindmill = page((ctx) => {
  pencilSun(ctx, 90, 80, 30);
  pencilCloud(ctx, 720, 80);
  // Thân cối
  pencil(ctx, [424, 250], [392, 590]);
  pencil(ctx, [496, 250], [530, 590]);
  pencil(ctx, [440, 590], [440, 520], [482, 520], [482, 590]);
  // Đồi bên trái và bên phải
  ink(ctx, [8, 268], [90, 274], [176, 306], [262, 330], [300, 400], [306, 584]);
  ink(ctx, [894, 392], [800, 396], [700, 390], [632, 402], [614, 470], [618, 584]);
  // Cánh quạt
  line(ctx, PEN.wall, 16, [330, 252], [590, 252]);
  dot(ctx, PEN.wheel, 460, 252, 17);
  // Cổng gỗ chốt ở trên
  line(ctx, PEN.wall, 15, [742, 262], [742, 362]);
  dot(ctx, PEN.wheel, 742, 262, 16);
  for (let x = 344; x <= 590; x += 49) spike(ctx, x, 588, 34);
  spike(ctx, 176, 300, 30);
  hero(ctx, 54, 214);
  goal(ctx, 846, 336);
  stars(ctx, [460, 128], [620, 306], [690, 332]);
});

const drawClouds = page((ctx) => {
  pencilSun(ctx, 822, 84, 34);
  pencilTree(ctx, 560, 566, 1);
  ink(ctx, [8, 516], [160, 520], [320, 512], [470, 516]);
  line(ctx, PEN.turbo, 15, [216, 506], [372, 502]);
  dot(ctx, PEN.portal, 432, 456, 22);
  dot(ctx, PEN.portal, 96, 116, 22);
  // Ba đám mây
  ink(
    ctx, [36, 224], [62, 204], [120, 202], [176, 208], [240, 204], [300, 204], [340, 222], [344, 250], [312, 262],
    [292, 282], [246, 270], [208, 294], [160, 274], [112, 288], [84, 264], [44, 256], [36, 224]
  );
  ink(
    ctx, [430, 280], [452, 258], [510, 254], [574, 260], [640, 256], [682, 270], [690, 298], [660, 312], [636, 334],
    [592, 318], [552, 342], [508, 318], [462, 328], [440, 304], [430, 280]
  );
  ink(ctx, [892, 232], [824, 228], [768, 236], [748, 258], [768, 280], [806, 278], [832, 300], [892, 292]);
  // Cầu vồng nối mây
  curve(ctx, PEN.spring, 15, [[596, 248], [630, 242], [662, 250]]);
  spike(ctx, 250, 206, 30);
  car(ctx, 88, 480, 'cab');
  hero(ctx, 88, 396);
  goal(ctx, 846, 172);
  stars(ctx, [250, 116], [390, 150], [716, 128]);
});

const drawDragon = page((ctx) => {
  pencilCloud(ctx, 110, 90);
  pencilCloud(ctx, 330, 130, 0.8);
  // Thân rồng: đuôi, hai cái lưng, cổ, đầu, rồi vòng bụng về lại đuôi
  ink(
    ctx, [14, 418], [60, 456], [124, 450], [186, 398], [250, 376], [318, 400], [372, 452], [450, 478], [540, 472],
    [612, 444], [670, 428], [716, 386], [738, 318], [736, 250], [764, 200], [826, 178], [884, 194], [890, 230],
    [846, 250], [816, 276], [812, 350], [790, 440], [726, 508], [620, 542], [480, 552], [360, 524], [270, 456],
    [196, 474], [124, 520], [50, 496], [14, 418]
  );
  dot(ctx, PEN.wall, 830, 212, 9);
  pencil(ctx, [842, 236], [866, 232], [884, 220]);
  pencil(ctx, [764, 188], [744, 142], [788, 172]);
  pencil(ctx, [560, 552], [552, 586], [578, 588]);
  pencil(ctx, [680, 538], [682, 584], [708, 584]);
  for (const [x, y] of [[250, 416], [430, 514], [540, 508], [640, 482], [730, 440], [776, 350], [776, 270]] as Pt[]) {
    pencil(ctx, [x - 13, y], [x, y + 11], [x + 13, y]);
  }
  // Cánh rồng là một nhịp cầu xoay bắc qua chỗ lõm đầy gai
  line(ctx, PEN.wall, 16, [392, 366], [572, 366]);
  dot(ctx, PEN.wheel, 482, 366, 16);
  pencil(ctx, [482, 390], [440, 450]);
  pencil(ctx, [482, 390], [530, 452]);
  spike(ctx, 122, 444, 34, 4);
  spike(ctx, 250, 368, 40);
  for (const x of [424, 482, 540]) spike(ctx, x, 470, 32);
  curve(ctx, PEN.spring, 15, [[330, 402], [350, 420], [368, 440]]);
  // Chui cổng dưới cổ, theo luồng gió xanh lên đỉnh đầu
  dot(ctx, PEN.portal, 690, 350, 20);
  dot(ctx, PEN.portal, 508, 132, 20);
  line(ctx, PEN.turbo, 14, [540, 226], [672, 194]);
  hero(ctx, 48, 372);
  goal(ctx, 830, 112);
  stars(ctx, [186, 292], [482, 268], [622, 126]);
});

export const SAMPLE_SHEETS: SampleSheet[] = [
  { id: 'whale', chapter: 1, name: 'Cá voi', description: 'Nhún vào vòi nước xanh trên lưng cá voi để với tới ngôi sao.', draw: drawWhale },
  { id: 'stego', chapter: 1, name: 'Khủng long', description: 'Lưng nó có bốn cái gai. Nhảy qua từng cái một, đừng vội.', draw: drawStego },
  { id: 'playground', chapter: 1, name: 'Sân chơi', description: 'Trượt xuống, qua bập bênh, rồi nhún thật cao lên nhà cây.', draw: drawPlayground },
  { id: 'house', chapter: 1, name: 'Nhà của Mực', description: 'Kéo thanh Nghiêng giấy để lăn từ gác mái xuống cửa.', draw: drawHouse },
  { id: 'first-road', chapter: 2, name: 'Qua suối', description: 'Chiếc xe đầu tiên. Lỡ xuống suối thì nước sẽ hất xe lên.', prefersVehicle: true, draw: drawFirstRoad },
  { id: 'volcano', chapter: 2, name: 'Núi lửa', description: 'Lấy đà trên dốc xanh ngọc rồi bay qua miệng núi.', prefersVehicle: true, draw: drawVolcano },
  { id: 'rope-bridge', chapter: 2, name: 'Cầu treo', description: 'Hai nhịp cầu lắc lư, và cá sấu đang chờ ở dưới.', prefersVehicle: true, draw: drawBridge },
  {
    id: 'caterpillar', chapter: 2, name: 'Con sâu', description: 'Trang này là một tấm ảnh chụp nghiêng, máy tự nắn lại cho phẳng.', isTiltedPhoto: true,
    draw: (ctx, w, h) => drawTiltedPaperOnDesk(ctx, w, h, drawCaterpillar)
  },
  { id: 'castle', chapter: 3, name: 'Lâu đài', description: 'Tường thành cao quá. Chui vào cổng hồng xem ra ở đâu.', draw: drawCastle },
  { id: 'windmill', chapter: 3, name: 'Cối xay gió', description: 'Đứng lên cánh quạt là nó xoay. Căn đúng lúc mà nhảy.', draw: drawWindmill },
  { id: 'clouds', chapter: 3, name: 'Trên mây', description: 'Phóng xe vào cổng dưới đất, bạn sẽ rơi xuống từ trên mây.', prefersVehicle: true, draw: drawClouds },
  { id: 'dragon', chapter: 3, name: 'Cưỡi rồng', description: 'Đi từ chóp đuôi lên tới đầu rồng. Mọi thứ bạn học được nằm cả ở đây.', draw: drawDragon }
];

/**
 * Vẽ tờ mẫu rồi làm run nhẹ nét mực, để trang mẫu trông như có người vẽ tay chứ không phải kẻ bằng máy.
 * Độ lệch dưới 3px nên màn chơi vẫn y như bản gốc.
 */
export function drawSampleByHand(
  sample: SampleSheet,
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): void {
  const flat = document.createElement('canvas');
  flat.width = w;
  flat.height = h;
  sample.draw(flat.getContext('2d')!, w, h);
  if (sample.isTiltedPhoto) {
    ctx.drawImage(flat, 0, 0);
    return;
  }
  // Dòng kẻ in sẵn thì thẳng, chỉ nét mực mới run tay
  const flatCtx = flat.getContext('2d')!;
  const page = flatCtx.getImageData(0, 0, w, h);
  page.data.set(splitInk(page.data, w, h).ink);
  flatCtx.putImageData(page, 0, 0);
  fillPaperBase(ctx, w, h);
  ctx.drawImage(wobbleCanvas(flat, sample.id.length * 1.37, 1.7), 0, 0);
}
