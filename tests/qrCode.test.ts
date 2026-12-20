import { describe, expect, it } from 'vitest';
import { drawQrToCanvas, generateQrMatrix } from '../src/share/qrCode';

describe('Offline QR Code Generator (ISO/IEC 18004 Pure TypeScript)', () => {
  it('sinh đúng ma trận Version 1 (21x21) và Version 2 (25x25) với đủ Finder, Timing & Dark Module', () => {
    const v1 = generateQrMatrix('INKALIVE');
    expect(v1).not.toBeNull();
    expect(v1!.version).toBe(1);
    expect(v1!.size).toBe(21);

    const qr = generateQrMatrix('https://inkalive.dev');
    expect(qr).not.toBeNull();
    expect(qr!.version).toBe(2); // 20 bytes > 17 bytes capacity of V1
    expect(qr!.size).toBe(qr!.version * 4 + 17);

    const at = (x: number, y: number) => qr!.modules[y * qr!.size + x];

    // Kiểm tra 3 Finder Pattern 7x7 (góc trên-trái, trên-phải, dưới-trái): tâm 3x3 đen, viền 7x7 đen
    const finderOrigins = [
      [0, 0],
      [qr!.size - 7, 0],
      [0, qr!.size - 7]
    ];
    for (const [ox, oy] of finderOrigins) {
      expect(at(ox, oy)).toBe(1);
      expect(at(ox + 6, oy + 6)).toBe(1);
      expect(at(ox + 3, oy + 3)).toBe(1); // Tâm đen
      expect(at(ox + 1, oy + 1)).toBe(0); // Vòng trắng bên trong
    }

    // Kiểm tra Timing Pattern hàng 6 & cột 6 xen kẽ đen-trắng
    expect(at(8, 6)).toBe(1);
    expect(at(9, 6)).toBe(0);
    expect(at(10, 6)).toBe(1);
    expect(at(6, 8)).toBe(1);
    expect(at(6, 9)).toBe(0);

    // Dark module cố định tại (8, size - 8)
    expect(at(8, qr!.size - 8)).toBe(1);
  });

  it('mã hóa mượt các URL màn chơi InkAlive dài 600–1500 ký tự (Version 18..28)', () => {
    const shortUrl = `https://inkalive.dev/#level=${'A'.repeat(450)}`;
    const qrShort = generateQrMatrix(shortUrl);
    expect(qrShort).not.toBeNull();
    expect(qrShort!.version).toBeGreaterThanOrEqual(14);
    expect(qrShort!.version).toBeLessThanOrEqual(20);

    const largeUrl = `https://inkalive.dev/#level=${'B'.repeat(1400)}`;
    const qrLarge = generateQrMatrix(largeUrl);
    expect(qrLarge).not.toBeNull();
    expect(qrLarge!.version).toBeGreaterThanOrEqual(25);
    expect(qrLarge!.version).toBeLessThanOrEqual(30);
    expect(qrLarge!.modules.length).toBe(qrLarge!.size * qrLarge!.size);

    // Tỷ lệ ô đen sau mask phải cân đối (~35%..65%)
    let dark = 0;
    for (let i = 0; i < qrLarge!.modules.length; i++) dark += qrLarge!.modules[i];
    const ratio = dark / qrLarge!.modules.length;
    expect(ratio).toBeGreaterThan(0.35);
    expect(ratio).toBeLessThan(0.65);
  });

  it('vẽ sắc nét pixel nguyên với Quiet Zone 4 ô (không nuốt vòng trắng Finder Pattern trên v27+)', () => {
    const denseUrl = `https://inkalive.dev/#level=${'C'.repeat(1420)}`;
    const qr = generateQrMatrix(denseUrl)!;
    expect(qr).not.toBeNull();
    expect(qr.version).toBeGreaterThanOrEqual(25);

    const quietZone = 4;
    const totalCells = qr.size + quietZone * 2;
    const drawSize = totalCells * 2 + 17; // cố tình truyền kích thước lẻ không chia hết
    const pixels = new Uint8Array(drawSize * drawSize); // 0 = white, 1 = dark

    let fillStyle = '#ffffff';
    const mockCtx = {
      save: () => {},
      restore: () => {},
      get fillStyle() {
        return fillStyle;
      },
      set fillStyle(v: string) {
        fillStyle = v;
      },
      fillRect: (rx: number, ry: number, rw: number, rh: number) => {
        const val = fillStyle.toLowerCase() === '#ffffff' ? 0 : 1;
        for (let py = Math.max(0, Math.floor(ry)); py < Math.min(drawSize, Math.ceil(ry + rh)); py++) {
          for (let px = Math.max(0, Math.floor(rx)); px < Math.min(drawSize, Math.ceil(rx + rw)); px++) {
            pixels[py * drawSize + px] = val;
          }
        }
      }
    } as unknown as CanvasRenderingContext2D;

    drawQrToCanvas(qr, mockCtx, 0, 0, drawSize, quietZone);

    const cellPx = Math.floor(drawSize / totalCells);
    expect(cellPx).toBe(2);
    const ox = Math.floor((drawSize - cellPx * totalCells) * 0.5);
    const oy = Math.floor((drawSize - cellPx * totalCells) * 0.5);

    // 1. Quiet zone góc (0, 0) phải hoàn toàn trắng
    expect(pixels[oy * drawSize + ox]).toBe(0);

    // 2. Tâm vòng trắng bên trong Finder Pattern trên-trái (col=1, row=1) phải còn 100% pixel trắng!
    const ringX = ox + (quietZone + 1) * cellPx;
    const ringY = oy + (quietZone + 1) * cellPx;
    let whitePixelsInRing = 0;
    for (let dy = 0; dy < cellPx; dy++) {
      for (let dx = 0; dx < cellPx; dx++) {
        if (pixels[(ringY + dy) * drawSize + (ringX + dx)] === 0) whitePixelsInRing++;
      }
    }
    expect(whitePixelsInRing).toBe(cellPx * cellPx);

    // 3. Tâm đen Finder Pattern (col=3, row=3) phải đen đặc 100%
    const coreX = ox + (quietZone + 3) * cellPx;
    const coreY = oy + (quietZone + 3) * cellPx;
    expect(pixels[coreY * drawSize + coreX]).toBe(1);
  });

  it('trả về null an toàn nếu chuỗi vượt sức chứa Version 30 (>1735 byte)', () => {
    expect(generateQrMatrix('X'.repeat(2000))).toBeNull();
  });
});
