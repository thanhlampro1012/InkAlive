/**
 * CV Vision X-Ray Inspector (Zero-Dependency):
 * Vẽ lớp phủ bán trong suốt lên tờ giấy đầu vào hiển thị chính xác từng pixel
 * đã được bộ phân loại HSV + cân bằng trắng 2D gắn nhãn thành vai trò gì
 * (Tường / Lò xo / Bẫy / Xuất phát / Đích / Bánh xe tím).
 */

import type { InkDebugGrid, InkRole } from './inkPipeline';

const ROLE_RGBA: Record<InkRole, [number, number, number, number]> = {
  none: [0, 0, 0, 0],
  wall: [226, 232, 240, 185],
  bounce: [37, 99, 235, 215],
  turbo: [6, 182, 212, 220],
  hazard: [239, 68, 68, 215],
  spawn: [249, 115, 22, 215],
  star: [250, 204, 21, 225],
  goal: [34, 197, 94, 215],
  wheel: [168, 85, 247, 220],
  portal: [236, 72, 153, 235]
};
const CHASSIS_RGBA: [number, number, number, number] = [125, 211, 252, 230];
const SEESAW_RGBA: [number, number, number, number] = [163, 230, 53, 225];

let scratchCanvas: HTMLCanvasElement | null = null;
let scratchImgData: ImageData | null = null;

/**
 * Vẽ lớp phủ X-Ray phân loại mực từ `InkDebugGrid` lên canvas đích (0-alloc tái dùng ImageData,
 * phân biệt rõ tường tĩnh màu trắng sáng, khung xe màu xanh băng và Cổng Hồng #ec4899).
 */
export function renderXrayOverlay(
  debugGrid: InkDebugGrid | undefined,
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number
): void {
  ctx.clearRect(0, 0, targetW, targetH);
  if (!debugGrid) return;

  const { gw, gh, roles, chassisMask, seesawMask } = debugGrid;
  if (!scratchCanvas || scratchCanvas.width !== gw || scratchCanvas.height !== gh) {
    scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = gw;
    scratchCanvas.height = gh;
    scratchImgData = null;
  }
  const sCtx = scratchCanvas.getContext('2d');
  if (!sCtx) return;

  if (!scratchImgData || scratchImgData.width !== gw || scratchImgData.height !== gh) {
    scratchImgData = sCtx.createImageData(gw, gh);
  }
  const out = scratchImgData.data;
  for (let i = 0; i < roles.length; i++) {
    const rgba =
      chassisMask && chassisMask[i]
        ? CHASSIS_RGBA
        : seesawMask && seesawMask[i]
          ? SEESAW_RGBA
          : ROLE_RGBA[roles[i]];
    const o = i * 4;
    out[o] = rgba[0];
    out[o + 1] = rgba[1];
    out[o + 2] = rgba[2];
    out[o + 3] = rgba[3];
  }
  sCtx.putImageData(scratchImgData, 0, 0);

  ctx.save();
  ctx.fillStyle = 'rgba(7, 10, 18, 0.42)';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scratchCanvas, 0, 0, targetW, targetH);
  ctx.restore();
}
