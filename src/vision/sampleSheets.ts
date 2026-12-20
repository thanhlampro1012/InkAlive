import { computeHomography, type QuadCorners } from './homography';

export interface SampleSheet {
  id: string;
  name: string;
  description: string;
  /** Chặng chiến dịch Paper World Tour v6: 1 = Bi Lăn, 2 = Xưởng Xe, 3 = Cổng Hồng & Cơ Khí */
  chapter: 1 | 2 | 3;
  badge?: string;
  /** Nếu true, đây là ảnh chụp mô phỏng tờ A4 nghiêng trên bàn tối để test Homography 3x3 */
  isTiltedPhoto?: boolean;
  /** Nếu true, ưu tiên bật chế độ ghép xe Draw & Weld */
  prefersVehicle?: boolean;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

function drawPaperPortal(ctx: CanvasRenderingContext2D, cx: number, cy: number, r = 21): void {
  ctx.save();
  ctx.fillStyle = '#ec4899';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPaperStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r = 18): void {
  ctx.save();
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function fillPaperBase(ctx: CanvasRenderingContext2D, w: number, h: number): void {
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

export const SAMPLE_SHEETS: SampleSheet[] = [
  // ================= CHẶNG 1: BI LĂN (4 MÀN) =================
  {
    id: 'roller-ramp',
    chapter: 1,
    name: '1. Cầu trượt Khởi động',
    description: 'Màn mở đầu: lăn qua 3 tầng cầu dốc, thu thập 3 Sao Vàng & bật lò xo về đích.',
    badge: 'Chặng 1',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(10, 190);
      ctx.lineTo(355, 280);
      ctx.moveTo(310, 415);
      ctx.lineTo(555, 390);
      ctx.moveTo(740, 345);
      ctx.lineTo(890, 335);
      ctx.stroke();

      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(575, 495);
      ctx.lineTo(715, 495);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(15, 558);
      ctx.lineTo(890, 558);
      ctx.stroke();

      drawPaperStar(ctx, 240, 210);
      drawPaperStar(ctx, 455, 345);
      drawPaperStar(ctx, 645, 390);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(105, 120, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(805, 275, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'turbo-canyon',
    chapter: 1,
    name: '2. Hẻm núi Turbo Cyan',
    description: 'Lao vút trên đường băng tăng tốc Cyan vượt hẻm bẫy gai đỏ & ăn 3 Sao Vàng trên không!',
    badge: 'Turbo v5',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(10, 240);
      ctx.lineTo(130, 260);
      ctx.moveTo(705, 275);
      ctx.lineTo(890, 260);
      ctx.stroke();

      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(125, 262);
      ctx.lineTo(315, 360);
      ctx.lineTo(430, 325);
      ctx.moveTo(510, 385);
      ctx.lineTo(680, 330);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(160, 558);
      ctx.lineTo(885, 558);
      ctx.stroke();

      drawPaperStar(ctx, 270, 290);
      drawPaperStar(ctx, 470, 255);
      drawPaperStar(ctx, 640, 255);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(68, 175, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(815, 200, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'seesaw-catapult',
    chapter: 1,
    name: '3. Bập Bênh Giấy (1 Chấm Tím)',
    description: 'Thanh mực đen gắn đúng 1 chấm tím tự biến thành cầu bập bênh xoay động cực vui!',
    badge: 'Bập Bênh v5',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(12, 240);
      ctx.lineTo(240, 285);
      ctx.moveTo(680, 340);
      ctx.lineTo(888, 320);
      ctx.stroke();

      // Cơ cấu Bập Bênh 1 chấm tím
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(310, 375);
      ctx.lineTo(600, 375);
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(455, 375, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(590, 495);
      ctx.lineTo(710, 480);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(20, 560);
      ctx.lineTo(540, 560);
      ctx.moveTo(750, 560);
      ctx.lineTo(885, 560);
      ctx.stroke();

      drawPaperStar(ctx, 210, 225);
      drawPaperStar(ctx, 455, 315);
      drawPaperStar(ctx, 645, 425);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(85, 175, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(800, 255, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'tilt-maze',
    chapter: 1,
    name: '4. Mê cung Trọng lực',
    description: 'Kết hợp kéo thanh nghiêng trọng lực, bệ bật nghiêng & phím mũi tên qua mê cung ziczac.',
    badge: 'Trọng lực',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(10, 165);
      ctx.lineTo(710, 195);
      ctx.moveTo(190, 315);
      ctx.lineTo(890, 290);
      ctx.moveTo(10, 450);
      ctx.lineTo(700, 475);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(790, 95);
      ctx.lineTo(790, 195);
      ctx.moveTo(105, 240);
      ctx.lineTo(105, 345);
      ctx.moveTo(320, 545);
      ctx.lineTo(320, 588);
      ctx.stroke();

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(765, 560);
      ctx.lineTo(865, 530);
      ctx.stroke();

      drawPaperStar(ctx, 450, 140);
      drawPaperStar(ctx, 540, 260);
      drawPaperStar(ctx, 480, 415);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(100, 95, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(110, 535, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },

  // ================= CHẶNG 2: XƯỞNG XE DRAW & WELD (4 MÀN) =================
  {
    id: 'draw-weld-buggy',
    chapter: 2,
    name: '5. Xe Buggy Vượt Vực',
    description: '2 bánh xe màu tím + khung nối mực đen tự ghép thành xe chạy vượt dốc & bệ nhảy!',
    badge: 'Draw & Weld',
    prefersVehicle: true,
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(12, 375);
      ctx.lineTo(185, 392);
      ctx.lineTo(270, 368);
      ctx.lineTo(365, 412);
      ctx.moveTo(595, 420);
      ctx.lineTo(705, 362);
      ctx.lineTo(888, 355);
      ctx.stroke();

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(378, 412);
      ctx.lineTo(470, 386);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(350, 558);
      ctx.lineTo(635, 558);
      ctx.stroke();

      drawPaperStar(ctx, 295, 315);
      drawPaperStar(ctx, 515, 270);
      drawPaperStar(ctx, 685, 300);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(54, 315, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(95, 275);
      ctx.lineTo(205, 275);
      ctx.moveTo(118, 275);
      ctx.lineTo(138, 232);
      ctx.lineTo(182, 232);
      ctx.lineTo(198, 275);
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(98, 290, 22, 0, Math.PI * 2);
      ctx.arc(204, 290, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(800, 285, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'nitro-flip-hills',
    chapter: 2,
    name: '6. Đồi Nhào Lộn Nitro Flip',
    description: 'Giữ Shift phun Nitro xe ghép, phóng từ đường Turbo Cyan nhào lộn trên không nạp +35% Nitro!',
    badge: 'Nitro v5',
    prefersVehicle: true,
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(10, 410);
      ctx.lineTo(220, 425);
      ctx.moveTo(570, 445);
      ctx.lineTo(725, 375);
      ctx.lineTo(890, 365);
      ctx.stroke();

      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(225, 425);
      ctx.lineTo(385, 355);
      ctx.stroke();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(395, 560);
      ctx.lineTo(605, 560);
      ctx.stroke();

      drawPaperStar(ctx, 365, 280);
      drawPaperStar(ctx, 495, 220);
      drawPaperStar(ctx, 640, 325);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(48, 355, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(80, 320);
      ctx.lineTo(195, 320);
      ctx.moveTo(110, 320);
      ctx.lineTo(145, 282);
      ctx.lineTo(185, 320);
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(85, 336, 21, 0, Math.PI * 2);
      ctx.arc(192, 336, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(810, 295, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'seesaw-bridge-car',
    chapter: 2,
    name: '7. Cầu Bập Bênh Xe Tải',
    description: 'Kết hợp 2 bánh tím ghép xe + chấm tím thứ 3 tạo cầu Bập Bênh động bắc qua vực gai!',
    badge: 'Xe + Bập Bênh',
    prefersVehicle: true,
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(12, 385);
      ctx.lineTo(295, 395);
      ctx.moveTo(645, 385);
      ctx.lineTo(888, 365);
      ctx.stroke();

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(335, 395);
      ctx.lineTo(605, 395);
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(470, 395, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(300, 558);
      ctx.lineTo(655, 558);
      ctx.stroke();

      drawPaperStar(ctx, 275, 325);
      drawPaperStar(ctx, 470, 320);
      drawPaperStar(ctx, 685, 315);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(45, 325, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(85, 295);
      ctx.lineTo(195, 295);
      ctx.moveTo(145, 295);
      ctx.lineTo(145, 255);
      ctx.lineTo(192, 255);
      ctx.lineTo(192, 295);
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(88, 310, 21, 0, Math.PI * 2);
      ctx.arc(192, 310, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(805, 295, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'tilted-a4-homography',
    chapter: 2,
    name: '8. Chung kết Giấy A4 Nghiêng',
    description: 'Ảnh chụp A4 nghiêng trên bàn gỗ — tự nắn phẳng 3×3 kết hợp Đường Turbo Cyan, Lò xo & Sao Vàng!',
    badge: 'Homography',
    isTiltedPhoto: true,
    draw: (ctx, w, h) => {
      drawTiltedPaperOnDesk(ctx, w, h, (flatCtx, fw, fh) => {
        fillPaperBase(flatCtx, fw, fh);
        flatCtx.save();
        flatCtx.scale(fw / 900, fh / 600);
        flatCtx.lineCap = 'round';
        flatCtx.lineJoin = 'round';

        flatCtx.strokeStyle = '#18181b';
        flatCtx.lineWidth = 15;
        flatCtx.beginPath();
        flatCtx.moveTo(15, 175);
        flatCtx.lineTo(155, 240);
        flatCtx.moveTo(420, 370);
        flatCtx.lineTo(575, 370);
        flatCtx.moveTo(715, 255);
        flatCtx.lineTo(885, 265);
        flatCtx.stroke();

        flatCtx.strokeStyle = '#06b6d4';
        flatCtx.lineWidth = 16;
        flatCtx.beginPath();
        flatCtx.moveTo(155, 240);
        flatCtx.lineTo(265, 300);
        flatCtx.stroke();

        flatCtx.strokeStyle = '#2563eb';
        flatCtx.lineWidth = 17;
        flatCtx.beginPath();
        flatCtx.moveTo(270, 425);
        flatCtx.lineTo(400, 425);
        flatCtx.moveTo(595, 390);
        flatCtx.lineTo(705, 390);
        flatCtx.stroke();

        flatCtx.strokeStyle = '#dc2626';
        flatCtx.lineWidth = 14;
        flatCtx.beginPath();
        flatCtx.moveTo(20, 545);
        flatCtx.lineTo(880, 545);
        flatCtx.stroke();

        drawPaperStar(flatCtx, 335, 315);
        drawPaperStar(flatCtx, 505, 310);
        drawPaperStar(flatCtx, 650, 295);

        flatCtx.fillStyle = '#f97316';
        flatCtx.beginPath();
        flatCtx.arc(85, 115, 23, 0, Math.PI * 2);
        flatCtx.fill();

        flatCtx.fillStyle = '#16a34a';
        flatCtx.beginPath();
        flatCtx.arc(805, 190, 30, 0, Math.PI * 2);
        flatCtx.fill();
        flatCtx.restore();
      });
    }
  },
  {
    id: 'portal-leap-ball',
    chapter: 3,
    name: '9. Cổng Hồng Xuyên Tường',
    description: 'Chạy vào Cổng Hồng A bên trái tường chắn để dịch chuyển xuyên tường tới bệ lò xo & Đích!',
    badge: 'Cổng Hồng',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Sàn trượt trái + tường chắn kín giữa màn + sàn đích phải
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(20, 210);
      ctx.lineTo(290, 340);
      ctx.lineTo(420, 340);
      // Tường chắn cao
      ctx.moveTo(435, 90);
      ctx.lineTo(435, 515);
      // Sàn bên phải
      ctx.moveTo(485, 420);
      ctx.lineTo(880, 420);
      ctx.stroke();

      // Dốc Turbo dẫn vào Cổng A
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(240, 340);
      ctx.lineTo(340, 340);
      ctx.stroke();

      // Lò xo hất bóng từ Cổng B tới Sao & Đích
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(560, 415);
      ctx.lineTo(665, 415);
      ctx.stroke();

      // Bẫy đỏ ở khe đáy phải
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(20, 560);
      ctx.lineTo(880, 560);
      ctx.stroke();

      // Cặp Cổng Hồng A1 -> A2
      drawPaperPortal(ctx, 375, 295, 22);
      drawPaperPortal(ctx, 515, 210, 22);

      drawPaperStar(ctx, 610, 260);
      drawPaperStar(ctx, 725, 285);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(72, 165, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(815, 360, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'hinged-gate-pendulum',
    chapter: 3,
    name: '10. Cửa Xoay & Cầu Sập',
    description: 'Húc mở Cửa Xoay dọc có chốt Tím lệch tâm, lăn qua Cầu Sập ngang lấy trọn 3 Sao Vàng!',
    badge: 'Cửa Xoay',
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(15, 215);
      ctx.lineTo(255, 315);
      ctx.lineTo(445, 315);
      ctx.moveTo(645, 335);
      ctx.lineTo(885, 335);
      ctx.stroke();

      // Turbo lấy đà húc cửa xoay
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(120, 260);
      ctx.lineTo(245, 312);
      ctx.stroke();

      // Cửa xoay dọc (chốt Tím lệch tâm ở đỉnh trên, hở đáy 28px so với sàn y=315)
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(355, 185);
      ctx.lineTo(355, 282);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(355, 185, 16, 0, Math.PI * 2);
      ctx.fill();

      // Cầu sập ngang (chốt Tím lệch đầu trái, tách biệt hẳn tường tĩnh)
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(485, 325);
      ctx.lineTo(615, 325);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(492, 325, 16, 0, Math.PI * 2);
      ctx.fill();

      // Bẫy đỏ dưới hố giữa
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(430, 555);
      ctx.lineTo(660, 555);
      ctx.stroke();

      drawPaperStar(ctx, 295, 265);
      drawPaperStar(ctx, 555, 255);
      drawPaperStar(ctx, 725, 275);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(68, 165, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(815, 275, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'portal-nitro-car',
    chapter: 3,
    name: '11. Xe Dịch Chuyển Không Trung',
    description: 'Phóng xe qua đường Turbo vào Cổng Hồng tầng dưới để vọt ra không trung, lộn nhào lấy Nitro!',
    badge: 'Xe + Portal',
    prefersVehicle: true,
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Tầng dưới phóng xe vào Cổng A1
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(15, 485);
      ctx.lineTo(520, 485);
      // Tầng trên đón xe từ Cổng A2 lao tới đích
      ctx.moveTo(220, 265);
      ctx.lineTo(885, 295);
      ctx.stroke();

      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(240, 480);
      ctx.lineTo(435, 480);
      ctx.stroke();

      // Cặp Cổng Hồng tầng dưới -> tầng trên
      drawPaperPortal(ctx, 485, 435, 23);
      drawPaperPortal(ctx, 275, 195, 23);

      // Lò xo bật cuối tầng trên
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(575, 278);
      ctx.lineTo(685, 283);
      ctx.stroke();

      drawPaperStar(ctx, 375, 420);
      drawPaperStar(ctx, 445, 200);
      drawPaperStar(ctx, 645, 180);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(48, 425, 16, 0, Math.PI * 2);
      ctx.fill();

      // Xe ghép 2 bánh tím + khung đen
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(85, 405);
      ctx.lineTo(195, 405);
      ctx.moveTo(118, 405);
      ctx.lineTo(148, 368);
      ctx.lineTo(182, 405);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(88, 420, 21, 0, Math.PI * 2);
      ctx.arc(192, 420, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(815, 225, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  },
  {
    id: 'grand-finale-v6',
    chapter: 3,
    name: '12. Đại Thử Thách InkAlive v6',
    description: 'Màn tổng hợp: Xe ghép + Turbo + Cửa Xoay lệch tâm + Bập Bênh + Cổng Hồng + 3 Sao Vàng!',
    badge: 'Finale v6',
    prefersVehicle: true,
    draw: (ctx, w, h) => {
      fillPaperBase(ctx, w, h);
      ctx.save();
      ctx.scale(w / 900, h / 600);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Sàn trái, khoảng trống đặt bập bênh, sàn phải
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(15, 395);
      ctx.lineTo(445, 395);
      ctx.moveTo(715, 390);
      ctx.lineTo(885, 390);
      ctx.stroke();

      // Turbo đoạn đầu
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(225, 390);
      ctx.lineTo(345, 390);
      ctx.stroke();

      // Cửa xoay dọc trên đầu đường trái (tách sàn y=395 khoảng 80px để xe dễ húc)
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(315, 225);
      ctx.lineTo(315, 320);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(315, 225, 16, 0, Math.PI * 2);
      ctx.fill();

      // Bập bênh giữa vực (chốt tím trung tâm)
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(490, 395);
      ctx.lineTo(670, 395);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(580, 395, 16, 0, Math.PI * 2);
      ctx.fill();

      // Bẫy đỏ đáy vực
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(455, 558);
      ctx.lineTo(705, 558);
      ctx.stroke();

      // Cổng Hồng đường tắt trên cao từ trước vực tới gần đích
      drawPaperPortal(ctx, 415, 330, 22);
      drawPaperPortal(ctx, 745, 215, 22);

      drawPaperStar(ctx, 270, 325);
      drawPaperStar(ctx, 580, 320);
      drawPaperStar(ctx, 785, 265);

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(46, 335, 16, 0, Math.PI * 2);
      ctx.fill();

      // Xe ghép 2 bánh tím + khung đen
      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(85, 315);
      ctx.lineTo(195, 315);
      ctx.moveTo(140, 315);
      ctx.lineTo(140, 276);
      ctx.lineTo(188, 276);
      ctx.lineTo(188, 315);
      ctx.stroke();
      ctx.fillStyle = '#9333ea';
      ctx.beginPath();
      ctx.arc(88, 330, 21, 0, Math.PI * 2);
      ctx.arc(192, 330, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.arc(825, 325, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
];
