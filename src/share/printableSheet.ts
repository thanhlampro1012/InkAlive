/**
 * Hai thứ mang ra khỏi màn hình được: tờ A4 để in rồi vẽ tay, và tấm ảnh bản vẽ kèm mã QR.
 */

import { drawQrToCanvas, generateQrMatrix } from './qrCode';

const HAND = '"Patrick Hand", "Segoe Print", cursive';

const PEN_GUIDE = [
  'đen: tường',
  'xanh dương: lò xo',
  'xanh ngọc: tăng tốc',
  'đỏ: gai',
  'cam: Mực',
  'vàng: sao',
  'xanh lá: đích',
  'tím: bánh xe, trục xoay',
  'hồng: cổng'
];

/**
 * Tờ A4 ngang (1800x1200). Mọi chữ và chấm đều xám rất nhạt nên máy quét bỏ qua,
 * chỉ nét bút của người vẽ mới được đọc thành màn chơi.
 */
export function renderPrintableA4Template(): HTMLCanvasElement {
  const w = 1800;
  const h = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#f1f5f9';
  for (let y = 132; y <= h - 92; y += 48) {
    for (let x = 72; x <= w - 72; x += 48) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#d5dbe4';
  ctx.font = `34px ${HAND}`;
  ctx.fillText('Vẽ bằng bút dạ màu, đặt lên bàn tối rồi chụp lại trong InkAlive.', 56, 62, w - 112);
  ctx.font = `26px ${HAND}`;
  ctx.fillText(`Bút ${PEN_GUIDE.join(',  ')}.`, 56, 100, w - 112);
  ctx.fillText(
    'Hai chấm tím với khung đen là một chiếc xe. Một chấm tím trên thanh đen là bập bênh. Hai chấm hồng là một cặp cổng.',
    56,
    h - 40,
    w - 112
  );
  return canvas;
}

/** Tấm ảnh để gửi đi: tờ giấy dán trên thảm cắt, mã QR ghi trên mẩu giấy nhỏ bên cạnh. */
export function renderLevelShareCard(
  paperCanvas: HTMLCanvasElement,
  shareUrl: string,
  title: string
): HTMLCanvasElement {
  // Dựng theo khung 1400x760 rồi phóng đôi, để mã QR dày nét vẫn quét được từ ảnh.
  const cardW = 1400;
  const cardH = 760;
  const zoom = 2;
  const canvas = document.createElement('canvas');
  canvas.width = cardW * zoom;
  canvas.height = cardH * zoom;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(zoom, zoom);

  ctx.fillStyle = '#1f4a43';
  ctx.fillRect(0, 0, cardW, cardH);
  for (let i = 0; i * 28 < cardW; i++) {
    ctx.fillStyle = i % 5 === 0 ? 'rgba(220, 244, 230, 0.17)' : 'rgba(220, 244, 230, 0.085)';
    ctx.fillRect(i * 28 + 13, 0, 1, cardH);
    if (i * 28 < cardH) ctx.fillRect(0, i * 28 + 13, cardW, 1);
  }

  const pinned = (x: number, y: number, w: number, h: number, angle: number, draw: () => void) => {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(angle);
    ctx.translate(-w / 2, -h / 2);
    ctx.shadowColor = 'rgba(8, 24, 19, 0.5)';
    ctx.shadowBlur = 26 * zoom;
    ctx.shadowOffsetY = 12 * zoom;
    ctx.fillStyle = '#fbf8ee';
    ctx.fillRect(0, 0, w, h);
    ctx.shadowColor = 'transparent';
    draw();
    ctx.restore();
  };
  const tape = (x: number, y: number, angle: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(238, 222, 170, 0.88)';
    ctx.fillRect(-52, -14, 104, 28);
    ctx.restore();
  };

  pinned(48, 100, 900, 600, -0.012, () => ctx.drawImage(paperCanvas, 0, 0, 900, 600));
  tape(58, 112, -0.66);
  tape(936, 102, 0.62);

  ctx.fillStyle = '#eaf3ea';
  ctx.font = `46px ${HAND}`;
  ctx.fillText(title, 130, 66, 800);

  const qr = generateQrMatrix(shareUrl);
  pinned(990, 150, 370, 470, 0.022, () => {
    ctx.textAlign = 'center';
    if (qr) {
      // Vẽ mã ra tờ riêng rồi mới dán nghiêng: vẽ thẳng từng ô sẽ hở khe trắng, máy quét khó đọc.
      const cells = qr.size + 8;
      const code = document.createElement('canvas');
      code.width = cells * 8;
      code.height = cells * 8;
      drawQrToCanvas(qr, code.getContext('2d')!, 0, 0, code.width, 4);
      ctx.drawImage(code, 12, 12, 346, 346);
      ctx.fillStyle = '#1d1c24';
      ctx.font = `36px ${HAND}`;
      ctx.fillText('Quét để chơi', 185, 398, 340);
      ctx.fillText('bản vẽ này', 185, 438, 340);
    } else {
      ctx.fillStyle = '#1d1c24';
      ctx.font = `34px ${HAND}`;
      ctx.fillText('Mở InkAlive', 185, 210, 340);
      ctx.fillText('để chơi bản vẽ này', 185, 252, 340);
    }
  });
  ctx.fillStyle = '#eaf3ea';
  ctx.font = `38px ${HAND}`;
  ctx.fillText('InkAlive', 1120, 694, 240);
  ctx.textAlign = 'left';
  return canvas;
}

export function triggerCanvasPngDownload(canvas: HTMLCanvasElement, filename: string): void {
  const triggerUrl = (url: string, revoke: boolean) => {
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (revoke) {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) {
        triggerUrl(URL.createObjectURL(blob), true);
      } else {
        triggerUrl(canvas.toDataURL('image/png'), false);
      }
    }, 'image/png');
  } else {
    triggerUrl(canvas.toDataURL('image/png'), false);
  }
}
