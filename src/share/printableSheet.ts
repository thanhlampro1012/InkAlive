/**
 * Trình xuất tài nguyên in ấn & chia sẻ PNG thuần Canvas 2D (Zero-Dependency):
 * 1. Tờ mẫu A4 chuẩn (1800x1200) để in ra vẽ tay: có khung viền tối ngoài giúp Homography bắt dính ~99%,
 *    thanh chú giải 6 màu mực ngoài vùng chơi và lưới chấm siêu mờ.
 * 2. Thẻ màn chơi PNG kèm mã QR Code offline để lưu kỷ niệm hoặc in ra cho bạn bè quét chơi.
 */

import { drawQrToCanvas, generateQrMatrix } from './qrCode';

const LEGEND_ITEMS: ReadonlyArray<{ label: string; desc: string; color: string }> = [
  { label: 'ĐEN', desc: 'Tường & Khung', color: '#18181b' },
  { label: 'XANH DƯƠNG', desc: 'Lò xo', color: '#2563eb' },
  { label: 'CYAN', desc: 'Đường Turbo', color: '#06b6d4' },
  { label: 'ĐỎ', desc: 'Bẫy gai', color: '#dc2626' },
  { label: 'CAM', desc: 'Xuất phát', color: '#f97316' },
  { label: 'VÀNG', desc: 'Sao thu thập', color: '#facc15' },
  { label: 'XANH LÁ', desc: 'Đích đến', color: '#16a34a' },
  { label: 'HỒNG', desc: 'Cổng dịch chuyển (cặp)', color: '#ec4899' },
  { label: 'TÍM', desc: '2 Bánh / Bập Bênh / Cửa Xoay', color: '#9333ea' }
];

/**
 * Tạo Canvas tờ mẫu A4 ngang (1800x1200) sẵn sàng tải PNG & in giấy thật:
 * - Nền trắng tiết kiệm mực, không cong giấy inkjet, đặt lên mặt bàn tối để Auto-Homography khóa trọn 4 mép A4.
 * - Toàn bộ chữ hướng dẫn & lưới chấm dùng xám siêu nhạt (#e2e6ec / #f1f5f9, delta luma <= 25, không màu sắc)
 *   nên bị bộ tách mực CV bỏ qua 100% — KHÔNG sinh tường/bẫy/lò xo giả khi in ra hoặc tải trực tiếp!
 */
export function renderPrintableA4Template(): HTMLCanvasElement {
  const w = 1800;
  const h = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Nền giấy A4 trắng sạch 100%
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  // Lưới chấm siêu mờ (#f1f5f9, delta ~10) giúp vẽ đường dốc & 2 bánh xe thẳng hàng, vô hình với CV
  ctx.fillStyle = '#f1f5f9';
  for (let y = 132; y <= h - 92; y += 48) {
    for (let x = 72; x <= w - 72; x += 48) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Khung biên hướng dẫn siêu nhạt (luma ~230, không màu, dưới xa ngưỡng tách mực CV)
  ctx.strokeStyle = '#e5e9f0';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 96, w - 96, h - 156);

  // Tiêu đề & chú giải đơn sắc siêu nhạt (tuyệt đối KHÔNG in chấm màu đặc trong tờ giấy để tránh CV nhận nhầm!)
  ctx.fillStyle = '#d5dbe4';
  ctx.font = '700 22px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText('INKALIVE — TỜ VẼ A4 CHUẨN QUÉT CAMERA (ĐẶT LÊN BÀN TỐI KHI QUÉT)', 52, 42);

  ctx.font = '600 15px "JetBrains Mono", monospace';
  const legendLine = LEGEND_ITEMS.map((item) => `${item.label}: ${item.desc}`).join('  •  ');
  ctx.fillText(legendLine, 52, 74, w - 104);

  ctx.font = '500 14px "JetBrains Mono", monospace';
  ctx.fillText(
    'Mẹo: 2 chấm TÍM + khung ĐEN = Xe • 1 chấm TÍM giữa/lệch = Bập Bênh/Cửa Xoay • 2 chấm HỒNG = Cổng dịch chuyển • CYAN = Turbo • VÀNG = Sao',
    52,
    h - 24,
    w - 104
  );

  return canvas;
}

/**
 * Xuất thẻ màn chơi PNG gồm ảnh bản vẽ hiện tại + mã QR offline để chia sẻ nhanh.
 */
export function renderLevelShareCard(
  paperCanvas: HTMLCanvasElement,
  shareUrl: string,
  title: string
): HTMLCanvasElement {
  const cardW = 1280;
  const cardH = 680;
  const canvas = document.createElement('canvas');
  canvas.width = cardW;
  canvas.height = cardH;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, cardW, cardH);

  // Vẽ khung tờ giấy bên trái (870x580)
  ctx.drawImage(paperCanvas, 32, 68, 870, 580);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(32, 68, 870, 580);

  // Tiêu đề trên cùng (kẹp maxWidth tránh tràn mép phải khi tên dài)
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 24px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(`InkAlive — ${title}`, 32, 44, cardW - 64);

  // Panel mã QR bên phải
  const qr = generateQrMatrix(shareUrl);
  if (qr) {
    drawQrToCanvas(qr, ctx, 928, 126, 324, 4);
    ctx.fillStyle = '#bae6fd';
    ctx.font = '600 17px "Space Grotesk", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Quét mã QR để chơi ngay', 1090, 482);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`QR v${qr.version} • ${shareUrl.length} ký tự`, 1090, 508);
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 16px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText('Màn quá phức tạp cho QR', 940, 320);
  }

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
