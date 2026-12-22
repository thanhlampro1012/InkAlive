/**
 * Chín cây bút, công cụ kẻ hình và các mẫu dán nhanh.
 */

import { drawStarPath } from '../vision/sampleSheets';

export interface BrushDef {
  id: string;
  label: string;
  roleDesc: string;
  color: string;
}

export type DrawTool = 'freehand' | 'line' | 'circle';

export const PAPER_ERASER_COLOR = '#faf9f5';

export const BRUSHES: BrushDef[] = [
  { id: 'wall', label: 'Tường', roleDesc: 'Mực đen: nền, tường, khung xe', color: '#18181b' },
  { id: 'bounce', label: 'Lò xo', roleDesc: 'Mực xanh dương: chạm vào là nảy lên', color: '#2563eb' },
  { id: 'turbo', label: 'Tăng tốc', roleDesc: 'Mực xanh ngọc: đẩy đi nhanh hơn', color: '#06b6d4' },
  { id: 'hazard', label: 'Gai', roleDesc: 'Mực đỏ: chạm vào là phải làm lại', color: '#dc2626' },
  { id: 'spawn', label: 'Mực', roleDesc: 'Mực cam: nhân vật của bạn', color: '#f97316' },
  { id: 'star', label: 'Sao', roleDesc: 'Mực vàng: sao để nhặt', color: '#facc15' },
  { id: 'goal', label: 'Đích', roleDesc: 'Mực xanh lá: nơi cần tới', color: '#16a34a' },
  { id: 'wheel', label: 'Bánh xe', roleDesc: 'Mực tím: hai chấm là xe, một chấm trên thanh đen là trục xoay', color: '#9333ea' },
  { id: 'portal', label: 'Cổng', roleDesc: 'Mực hồng: vẽ hai chấm để đi từ cổng này sang cổng kia', color: '#ec4899' }
];

export const TARGET_HUE_BY_ROLE: Record<string, number> = {
  hazard: 2,
  spawn: 30,
  star: 58,
  goal: 135,
  turbo: 188,
  bounce: 224,
  wheel: 280,
  portal: 330
};

export function computeSampleHue(
  r: number,
  g: number,
  b: number,
  bgR: number,
  bgG: number,
  bgB: number
): number {
  const wbR = Math.min(255, (r / Math.max(36, bgR)) * 255) / 255;
  const wbG = Math.min(255, (g / Math.max(36, bgG)) * 255) / 255;
  const wbB = Math.min(255, (b / Math.max(36, bgB)) * 255) / 255;
  const max = Math.max(wbR, wbG, wbB);
  const min = Math.min(wbR, wbG, wbB);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === wbR) h = ((wbG - wbB) / d) % 6;
  else if (max === wbG) h = (wbB - wbR) / d + 2;
  else h = (wbR - wbG) / d + 4;
  return (((h * 60) % 360) + 360) % 360;
}

export function snapLineEnd(
  start: { x: number; y: number },
  end: { x: number; y: number },
  shiftKey: boolean
): { x: number; y: number } {
  if (!shiftKey) return end;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: start.x + Math.cos(snapped) * len,
    y: start.y + Math.sin(snapped) * len
  };
}

export function drawShapeOnContext(
  ctx: CanvasRenderingContext2D,
  tool: DrawTool,
  start: { x: number; y: number },
  end: { x: number; y: number },
  color: string | CanvasPattern,
  size: number,
  isPreview: boolean,
  isEraserPreview = false
): void {
  ctx.save();
  if (isPreview) ctx.globalAlpha = 0.7;

  if (tool === 'line') {
    ctx.strokeStyle = isEraserPreview ? '#38bdf8' : color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    if (isEraserPreview) ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  } else if (tool === 'circle') {
    const r = Math.max(size * 0.6, Math.hypot(end.x - start.x, end.y - start.y));
    ctx.fillStyle = isEraserPreview ? 'rgba(56, 189, 248, 0.25)' : color;
    ctx.beginPath();
    ctx.arc(start.x, start.y, r, 0, Math.PI * 2);
    ctx.fill();
    if (isPreview) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function stampBlueprintOnPaper(
  ctx: CanvasRenderingContext2D,
  kind: string,
  stampIndex: number
): string | null {
  const shiftX = (stampIndex % 4) * 58;
  const shiftY = Math.floor((stampIndex % 8) / 4) * 44;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let toast: string | null = null;

  if (kind === 'car') {
    const cx = 180 + shiftX;
    const cy = 220 + shiftY;
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(cx - 55, cy - 14);
    ctx.lineTo(cx + 55, cy - 14);
    ctx.moveTo(cx - 32, cy - 14);
    ctx.lineTo(cx - 12, cy - 52);
    ctx.lineTo(cx + 28, cy - 52);
    ctx.lineTo(cx + 42, cy - 14);
    ctx.stroke();
    ctx.fillStyle = '#9333ea';
    ctx.beginPath();
    ctx.arc(cx - 52, cy, 21, 0, Math.PI * 2);
    ctx.arc(cx + 52, cy, 21, 0, Math.PI * 2);
    ctx.fill();
    toast = 'Có một chiếc xe rồi đó. Bấm Cho chạy thử xem.';
  } else if (kind === 'seesaw') {
    const cx = 420 + (shiftX % 120);
    const cy = 340 + shiftY;
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(cx - 120, cy);
    ctx.lineTo(cx + 120, cy);
    ctx.stroke();
    ctx.fillStyle = '#9333ea';
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fill();
    toast = 'Đã dán một cái bập bênh.';
  } else if (kind === 'hinge') {
    const cx = 360 + (shiftX % 180);
    const cy = 210 + shiftY;
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + 96);
    ctx.stroke();
    ctx.fillStyle = '#9333ea';
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fill();
    toast = 'Đã dán một cánh cửa xoay.';
  } else if (kind === 'portal') {
    const x1 = 290 + (shiftX % 140);
    const y1 = 300 + shiftY;
    const x2 = x1 + 240;
    const y2 = Math.max(120, y1 - 110);
    ctx.fillStyle = '#ec4899';
    ctx.beginPath();
    ctx.arc(x1, y1, 21, 0, Math.PI * 2);
    ctx.arc(x2, y2, 21, 0, Math.PI * 2);
    ctx.fill();
    toast = 'Đã dán hai cổng. Vào cổng này sẽ ra cổng kia.';
  } else if (kind === 'turbo') {
    const x0 = 260 + shiftX;
    const y0 = 360 + shiftY;
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + 180, y0 - 38);
    ctx.stroke();
    toast = 'Đã dán một đoạn đường tăng tốc.';
  } else if (kind === 'bounce') {
    const x0 = 340 + shiftX;
    const y0 = 430 + shiftY;
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + 120, y0);
    ctx.stroke();
    toast = 'Đã dán một cái lò xo.';
  } else if (kind === 'star') {
    const cx = 240 + (((stampIndex + 1) * 110) % 540);
    const cy = 190 + (((stampIndex + 1) * 47) % 190);
    ctx.fillStyle = '#facc15';
    drawStarPath(ctx, cx, cy, 21);
    ctx.fill();
    toast = 'Đã dán một ngôi sao.';
  }

  ctx.restore();
  return toast;
}
