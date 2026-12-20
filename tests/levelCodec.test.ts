import { describe, expect, it } from 'vitest';
import {
  buildShareUrl,
  decodeLevelFromToken,
  encodeLevelToToken,
  extractLevelTokenFromLocation
} from '../src/share/levelCodec';
import { scanPaperImage, type InkScanResult } from '../src/vision/inkPipeline';

function createSyntheticLevelImage() {
  const width = 450;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 248;
    data[i * 4 + 1] = 247;
    data[i * 4 + 2] = 242;
    data[i * 4 + 3] = 255;
  }

  const paint = (x: number, y: number, w: number, h: number, rgb: [number, number, number]) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const idx = (yy * width + xx) * 4;
        data[idx] = rgb[0];
        data[idx + 1] = rgb[1];
        data[idx + 2] = rgb[2];
        data[idx + 3] = 255;
      }
    }
  };

  paint(30, 180, 180, 12, [20, 20, 24]);      // Tường đen
  paint(230, 200, 90, 12, [37, 99, 235]);     // Lò xo xanh dương
  paint(50, 255, 160, 12, [220, 38, 38]);     // Bẫy đỏ
  paint(45, 70, 28, 28, [249, 115, 22]);      // Spawn cam
  paint(370, 90, 34, 34, [22, 163, 74]);      // Goal xanh lá

  return { data, width, height };
}

describe('Chia sẻ màn chơi qua URL (Binary Polyline + 12-bit + CRC16)', () => {
  it('mã hóa & giải mã chính xác màn chơi quét từ giấy với kích thước gọn < 1.5 KB', () => {
    const scan = scanPaperImage(createSyntheticLevelImage(), { gridWidth: 160, rdpEpsilon: 2.5 });
    const encoded = encodeLevelToToken(scan);

    expect(encoded.charLength).toBeGreaterThan(20);
    expect(encoded.charLength).toBeLessThan(1500); // Đạt chuẩn 1–2 KB trong PRD

    const decoded = decodeLevelFromToken(encoded.token);
    expect(decoded).not.toBeNull();
    expect(decoded!.width).toBe(scan.width);
    expect(decoded!.height).toBe(scan.height);
    expect(decoded!.segments.length).toBe(scan.segments.length);
    expect(decoded!.goalZone).not.toBeNull();

    // Tọa độ spawn, goal và toàn bộ segment khớp với sai số < 0.5 px
    expect(Math.abs(decoded!.spawnPoint.x - scan.spawnPoint.x)).toBeLessThan(0.5);
    expect(Math.abs(decoded!.spawnPoint.y - scan.spawnPoint.y)).toBeLessThan(0.5);
    expect(Math.abs(decoded!.goalZone!.x - scan.goalZone!.x)).toBeLessThan(0.5);
    expect(Math.abs(decoded!.goalZone!.y - scan.goalZone!.y)).toBeLessThan(0.5);

    for (let i = 0; i < scan.segments.length; i++) {
      expect(decoded!.segments[i].role).toBe(scan.segments[i].role);
      expect(Math.abs(decoded!.segments[i].x1 - scan.segments[i].x1)).toBeLessThan(0.5);
      expect(Math.abs(decoded!.segments[i].y1 - scan.segments[i].y1)).toBeLessThan(0.5);
      expect(Math.abs(decoded!.segments[i].x2 - scan.segments[i].x2)).toBeLessThan(0.5);
      expect(Math.abs(decoded!.segments[i].y2 - scan.segments[i].y2)).toBeLessThan(0.5);
    }
  });

  it('mã hóa & giải mã trọn vẹn cả xe ghép Draw & Weld', () => {
    const mockScan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [
        { role: 'wall', x1: 40, y1: 420, x2: 450, y2: 460, thickness: 8 },
        { role: 'wall', x1: 450, y1: 460, x2: 860, y2: 390, thickness: 8 },
        { role: 'bounce', x1: 480, y1: 440, x2: 560, y2: 430, thickness: 9 }
      ],
      zones: [
        { role: 'spawn', x: 140, y: 260, radius: 18 },
        { role: 'goal', x: 800, y: 310, radius: 28 }
      ],
      spawnPoint: { x: 140, y: 260 },
      goalZone: { role: 'goal', x: 800, y: 310, radius: 28 },
      vehicle: {
        wheels: [
          { x: 100, y: 290, radius: 22, circularity: 0.95 },
          { x: 204, y: 290, radius: 22, circularity: 0.94 }
        ],
        chassisRects: [
          { x: 152, y: 274, width: 112, height: 14 },
          { x: 156, y: 244, width: 56, height: 28 }
        ],
        chassisCentroid: { x: 154, y: 264 },
        chassisPixels: 42,
        hasDrawnChassis: true
      },
      stats: {
        processingMs: 8,
        wallPixels: 100,
        hazardPixels: 0,
        bouncePixels: 20,
        goalPixels: 15,
        spawnPixels: 0,
        wheelPixels: 40,
        contourLoops: 2,
        finalSegments: 3
      }
    };

    const share = buildShareUrl(mockScan, 'https://inkalive.dev/studio');
    expect(share.url.startsWith('https://inkalive.dev/studio#level=')).toBe(true);

    const extracted = extractLevelTokenFromLocation(`#level=${share.token}`, '');
    expect(extracted).toBe(share.token);

    const decoded = decodeLevelFromToken(extracted!);
    expect(decoded).not.toBeNull();
    expect(decoded!.vehicle).not.toBeNull();
    expect(decoded!.vehicle!.hasDrawnChassis).toBe(true);
    expect(decoded!.vehicle!.chassisRects.length).toBe(2);
    expect(Math.abs(decoded!.vehicle!.wheels[0].x - 100)).toBeLessThan(0.5);
    expect(Math.abs(decoded!.vehicle!.wheels[1].x - 204)).toBeLessThan(0.5);
    expect(decoded!.vehicle!.wheels[0].radius).toBe(22);
  });

  it('từ chối an toàn các token bị sửa lỗi hoặc cắt cụt nhờ CRC-16', () => {
    const scan = scanPaperImage(createSyntheticLevelImage(), { gridWidth: 120 });
    const { token } = encodeLevelToToken(scan);

    // Sửa 1 ký tự ở giữa payload
    const mid = Math.floor(token.length / 2);
    const flippedChar = token[mid] === 'A' ? 'B' : 'A';
    const corrupted = token.slice(0, mid) + flippedChar + token.slice(mid + 1);
    expect(decodeLevelFromToken(corrupted)).toBeNull();

    // Cắt cụt cuối link
    expect(decodeLevelFromToken(token.slice(0, -4))).toBeNull();
    expect(decodeLevelFromToken('')).toBeNull();
    expect(decodeLevelFromToken('not@valid!token')).toBeNull();
  });

  it('hỗ trợ đọc token từ cả hash (#level=...) và query (?level=...) và bỏ khoảng trắng chèn khi copy', () => {
    expect(extractLevelTokenFromLocation('#level=abc123', '')).toBe('abc123');
    expect(extractLevelTokenFromLocation('', '?foo=1&level=xyz789')).toBe('xyz789');
    expect(extractLevelTokenFromLocation('', '')).toBeNull();

    const scan = scanPaperImage(createSyntheticLevelImage(), { gridWidth: 120 });
    const { token } = encodeLevelToToken(scan);
    const wrappedWithNewlines = `${token.slice(0, 20)}\n  ${token.slice(20)}`;
    expect(decodeLevelFromToken(wrappedWithNewlines)).not.toBeNull();
  });

  it('tự động rút gọn RDP theo ngân sách (Auto-Budget) khi bản vẽ tay quá dày đặc', () => {
    // Tạo đường cong rất dày đặc (~700 đoạn thẳng nhỏ)
    const denseSegs = [];
    for (let i = 0; i < 700; i++) {
      const t1 = i / 700;
      const t2 = (i + 1) / 700;
      denseSegs.push({
        role: 'wall' as const,
        x1: 30 + t1 * 840,
        y1: 300 + Math.sin(t1 * Math.PI * 6) * 80,
        x2: 30 + t2 * 840,
        y2: 300 + Math.sin(t2 * Math.PI * 6) * 80,
        thickness: 8
      });
    }
    const denseScan: InkScanResult = {
      width: 900,
      height: 600,
      segments: denseSegs,
      zones: [{ role: 'spawn', x: 80, y: 120, radius: 18 }],
      spawnPoint: { x: 80, y: 120 },
      goalZone: { role: 'goal', x: 820, y: 220, radius: 28 },
      vehicle: null,
      stats: {
        processingMs: 12,
        wallPixels: 900,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 20,
        spawnPixels: 15,
        wheelPixels: 0,
        contourLoops: 1,
        finalSegments: denseSegs.length
      }
    };

    const encoded = encodeLevelToToken(denseScan, { maxCharBudget: 1800 });
    expect(encoded.budgetCompressed).toBe(true);
    expect(encoded.charLength).toBeLessThanOrEqual(1800);

    const decoded = decodeLevelFromToken(encoded.token);
    expect(decoded).not.toBeNull();
    expect(decoded!.segments.length).toBeGreaterThan(8);
  });

  it('khôi phục đúng góc nghiêng thanh nối xe mặc định (hasDrawnChassis=false) sau URL round-trip', () => {
    const tiltedFallbackScan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [],
      zones: [{ role: 'spawn', x: 150, y: 200, radius: 18 }],
      spawnPoint: { x: 150, y: 200 },
      goalZone: null,
      vehicle: {
        wheels: [
          { x: 100, y: 260, radius: 20, circularity: 0.95 },
          { x: 200, y: 310, radius: 20, circularity: 0.95 }
        ],
        chassisRects: [{ x: 150, y: 280, width: 112, height: 14, angle: 0.464 }],
        chassisCentroid: { x: 150, y: 280 },
        chassisPixels: 0,
        hasDrawnChassis: false
      },
      stats: {
        processingMs: 2,
        wallPixels: 0,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 0,
        spawnPixels: 0,
        wheelPixels: 40,
        contourLoops: 0,
        finalSegments: 0
      }
    };

    const { token } = encodeLevelToToken(tiltedFallbackScan);
    const decoded = decodeLevelFromToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.vehicle!.hasDrawnChassis).toBe(false);
    expect(decoded!.vehicle!.chassisRects[0].angle).toBeCloseTo(Math.atan2(50, 100), 2);
  });

  it('mã hóa & giải mã trọn vẹn Codec v2 (Turbo Cyan + Sao Vàng + Bập Bênh) gọn trong ngân sách QR', () => {
    const v5Scan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [
        { role: 'wall', x1: 20, y1: 480, x2: 340, y2: 480, thickness: 10 },
        { role: 'turbo', x1: 350, y1: 480, x2: 650, y2: 430, thickness: 10 }
      ],
      zones: [
        { role: 'spawn', x: 80, y: 400, radius: 18 },
        { role: 'goal', x: 820, y: 260, radius: 28 }
      ],
      spawnPoint: { x: 80, y: 400 },
      goalZone: { role: 'goal', x: 820, y: 260, radius: 28 },
      vehicle: null,
      stars: [
        { x: 250, y: 360, radius: 18 },
        { x: 520, y: 310, radius: 18 },
        { x: 700, y: 240, radius: 18 }
      ],
      seesaws: [
        {
          pivotX: 460,
          pivotY: 360,
          pivotRadius: 14,
          cx: 460,
          cy: 360,
          length: 210,
          thickness: 14,
          angle: -0.15
        }
      ],
      stats: {
        processingMs: 5,
        wallPixels: 80,
        hazardPixels: 0,
        bouncePixels: 0,
        turboPixels: 60,
        goalPixels: 20,
        spawnPixels: 15,
        starPixels: 45,
        wheelPixels: 15,
        contourLoops: 2,
        finalSegments: 2
      }
    };

    const encoded = encodeLevelToToken(v5Scan, { maxCharBudget: 1520 });
    expect(encoded.charLength).toBeLessThan(300);
    const decoded = decodeLevelFromToken(encoded.token);
    expect(decoded).not.toBeNull();
    expect(decoded!.segments.some((s) => s.role === 'turbo')).toBe(true);
    expect(decoded!.stars?.length).toBe(3);
    expect(decoded!.seesaws?.length).toBe(1);
    expect(Math.abs(decoded!.seesaws![0].pivotX - 460)).toBeLessThan(1);
    expect(Math.abs(decoded!.seesaws![0].length - 210)).toBeLessThan(3);
  });

  it('mã hóa & giải mã trọn vẹn Codec v3 (Cổng Hồng Portal + Cửa Xoay hinge bit 0x80)', () => {
    const v6Scan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [{ role: 'wall', x1: 20, y1: 420, x2: 880, y2: 420, thickness: 12 }],
      zones: [
        { role: 'spawn', x: 80, y: 360, radius: 18 },
        { role: 'goal', x: 820, y: 360, radius: 28 }
      ],
      spawnPoint: { x: 80, y: 360 },
      goalZone: { role: 'goal', x: 820, y: 360, radius: 28 },
      vehicle: null,
      portals: [
        { x: 260, y: 340, radius: 22, pairId: 0 },
        { x: 660, y: 200, radius: 22, pairId: 0 }
      ],
      seesaws: [
        {
          pivotX: 430,
          pivotY: 190,
          pivotRadius: 16,
          cx: 430,
          cy: 240,
          length: 100,
          thickness: 15,
          angle: Math.PI / 2,
          kind: 'hinge'
        },
        {
          pivotX: 560,
          pivotY: 340,
          pivotRadius: 16,
          cx: 560,
          cy: 340,
          length: 180,
          thickness: 16,
          angle: 0,
          kind: 'seesaw'
        }
      ],
      stats: {
        processingMs: 3,
        wallPixels: 60,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 18,
        spawnPixels: 12,
        portalPixels: 40,
        wheelPixels: 20,
        contourLoops: 1,
        finalSegments: 1
      }
    };

    const { token, charLength } = encodeLevelToToken(v6Scan, { maxCharBudget: 1520 });
    expect(charLength).toBeLessThan(300);
    const decoded = decodeLevelFromToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.portals?.length).toBe(2);
    expect(decoded!.portals![0].pairId).toBe(0);
    expect(Math.abs(decoded!.portals![0].x - 260)).toBeLessThan(1);
    expect(decoded!.seesaws?.length).toBe(2);
    expect(decoded!.seesaws![0].kind).toBe('hinge');
    expect(decoded!.seesaws![1].kind).toBe('seesaw');
  });
});
