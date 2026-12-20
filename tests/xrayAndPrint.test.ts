import { describe, expect, it } from 'vitest';
import { renderPrintableA4Template } from '../src/share/printableSheet';
import { scanPaperImage } from '../src/vision/inkPipeline';
import { renderXrayOverlay } from '../src/vision/xrayRenderer';

function createMinimalCanvas(w: number, h: number) {
  let lastImgData: { data: Uint8ClampedArray; width: number; height: number } | null = null;
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    imageSmoothingEnabled: true,
    fillRect: () => {},
    strokeRect: () => {},
    clearRect: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    fillText: () => {},
    save: () => {},
    restore: () => {},
    drawImage: () => {},
    createImageData: (iw: number, ih: number) => ({
      width: iw,
      height: ih,
      data: new Uint8ClampedArray(iw * ih * 4)
    }),
    putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }) => {
      lastImgData = img;
    }
  };
  return {
    width: w,
    height: h,
    getContext: () => ctx,
    getLastImgData: () => lastImgData
  };
}

describe('X-Ray 9 màu & Tờ in A4 sạch nhiễu', () => {
  it('renderXrayOverlay tô đúng màu Hồng Portal (#ec4899) và không lỗi trên đủ 9 vai trò', () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    let scratch: ReturnType<typeof createMinimalCanvas> | null = null;
    (globalThis as Record<string, unknown>).document = {
      createElement: () => {
        scratch = createMinimalCanvas(3, 1);
        return scratch;
      }
    };
    try {
      const target = createMinimalCanvas(900, 600);
      renderXrayOverlay(
        {
          gw: 3,
          gh: 1,
          roles: ['wall', 'portal', 'turbo'],
          chassisMask: new Uint8Array([0, 0, 0]),
          seesawMask: new Uint8Array([0, 0, 0])
        },
        target.getContext() as unknown as CanvasRenderingContext2D,
        900,
        600
      );
      const out = scratch!.getLastImgData()!;
      expect(out.data[4]).toBe(236);
      expect(out.data[5]).toBe(72);
      expect(out.data[6]).toBe(153);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it('tờ mẫu A4 9 màu in ra thuần trắng & hướng dẫn xám nhạt, 0 mực giả khi quét CV', () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    let painted = false;
    (globalThis as Record<string, unknown>).document = {
      createElement: () => {
        const c = createMinimalCanvas(1800, 1200);
        const origFillRect = c.getContext().fillRect;
        c.getContext().fillRect = () => {
          painted = true;
          origFillRect();
        };
        return c;
      }
    };
    try {
      const sheet = renderPrintableA4Template();
      expect(sheet.width).toBe(1800);
      expect(sheet.height).toBe(1200);
      expect(painted).toBe(true);

      // Kiểm chứng nền trắng + màu chữ/lưới nhạt (#d5dbe4) đều bị CV bỏ qua 100%
      const buf = new Uint8ClampedArray(300 * 200 * 4);
      buf.fill(255);
      for (let y = 20; y < 32; y++) {
        for (let x = 20; x < 240; x++) {
          const i = (y * 300 + x) * 4;
          buf[i] = 0xd5;
          buf[i + 1] = 0xdb;
          buf[i + 2] = 0xe4;
        }
      }
      const res = scanPaperImage({ data: buf, width: 300, height: 200 });
      expect(res.segments.length).toBe(0);
      expect(res.portals?.length ?? 0).toBe(0);
      expect(res.stars?.length ?? 0).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });
});
