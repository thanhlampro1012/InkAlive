import { describe, expect, it } from 'vitest';
import {
  classifyInkPixel,
  ramerDouglasPeucker,
  scanPaperImage
} from '../src/vision/inkPipeline';

function createSyntheticPaper(width: number, height: number, withShadow = false) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Mô phỏng bóng đổ dần từ trái sáng sang phải hơi tối
      const shadow = withShadow ? Math.round((x / width) * 52) : 0;
      data[i * 4] = 248 - shadow;
      data[i * 4 + 1] = 247 - shadow;
      data[i * 4 + 2] = 242 - shadow;
      data[i * 4 + 3] = 255;
    }
  }
  return { data, width, height };
}

function drawRect(
  img: { data: Uint8ClampedArray; width: number; height: number },
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number]
) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      const idx = (yy * img.width + xx) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

function drawThickLine(
  img: { data: Uint8ClampedArray; width: number; height: number },
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
  rgb: [number, number, number]
) {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = Math.round(x1 + (x2 - x1) * t);
    const cy = Math.round(y1 + (y2 - y1) * t);
    drawRect(img, cx - radius, cy - radius, radius * 2, radius * 2, rgb);
  }
}

describe('InkAlive Computer Vision Pipeline (Marching Squares + HSV)', () => {
  it('phân loại chính xác 5 màu mực và bỏ qua nền giấy trắng', () => {
    expect(classifyInkPixel(245, 244, 240, 245, 38)).toBe('none');
    expect(classifyInkPixel(24, 24, 27, 245, 38)).toBe('wall');
    expect(classifyInkPixel(220, 38, 38, 245, 38)).toBe('hazard');
    expect(classifyInkPixel(37, 99, 235, 245, 38)).toBe('bounce');
    expect(classifyInkPixel(22, 163, 74, 245, 38)).toBe('goal');
    expect(classifyInkPixel(249, 115, 22, 245, 38)).toBe('spawn');
  });

  it('đơn giản hóa đường gấp khúc bằng Ramer-Douglas-Peucker', () => {
    const collinear = [
      { x: 0, y: 0 },
      { x: 10, y: 0.2 },
      { x: 20, y: -0.1 },
      { x: 30, y: 0 }
    ];
    const simplified = ramerDouglasPeucker(collinear, 1.0);
    expect(simplified.length).toBe(2);
    expect(simplified[0]).toEqual({ x: 0, y: 0 });
    expect(simplified[1]).toEqual({ x: 30, y: 0 });
  });

  it('trích xuất đúng cầu dốc nghiêng mượt (không bị bậc thang ngang) và xử lý nền giấy có bóng đổ', () => {
    const img = createSyntheticPaper(300, 200, true);
    // Vẽ cầu dốc nghiêng từ (30, 60) -> (250, 140)
    drawThickLine(img, 30, 60, 250, 140, 6, [20, 20, 24]);

    const res = scanPaperImage(img, { gridWidth: 150, rdpEpsilon: 2.5 });
    const wallSegs = res.segments.filter((s) => s.role === 'wall');
    expect(wallSegs.length).toBeGreaterThan(0);
    // Phải có ít nhất một cạnh dài nghiêng thực sự (cả dx và dy đều đáng kể)
    const hasSmoothSlope = wallSegs.some(
      (s) => Math.abs(s.x2 - s.x1) > 40 && Math.abs(s.y2 - s.y1) > 12
    );
    expect(hasSmoothSlope).toBe(true);
    // Số segment sau RDP phải gọn (không bị vỡ thành hàng chục bậc thang)
    expect(wallSegs.length).toBeLessThan(16);
  });

  it('chọn đúng vùng lớn nhất cho Goal & Spawn dù có vết mực nhỏ rơi ở góc khác', () => {
    const img = createSyntheticPaper(300, 200);
    drawRect(img, 30, 120, 160, 10, [20, 20, 24]);
    drawRect(img, 200, 140, 60, 10, [37, 99, 235]);
    drawRect(img, 40, 175, 110, 10, [220, 38, 38]);
    // Spawn chính ở góc trái trên
    drawRect(img, 40, 40, 26, 26, [249, 115, 22]);
    // Goal chính ở góc phải trên + 1 vết lem xanh nhỏ ở góc trái dưới
    drawRect(img, 230, 45, 30, 30, [22, 163, 74]);
    drawRect(img, 12, 182, 8, 8, [22, 163, 74]);

    const res = scanPaperImage(img, { gridWidth: 150 });
    expect(res.segments.some((s) => s.role === 'wall')).toBe(true);
    expect(res.segments.some((s) => s.role === 'bounce')).toBe(true);
    expect(res.segments.some((s) => s.role === 'hazard')).toBe(true);
    expect(res.goalZone).not.toBeNull();
    // Tâm goal phải nằm đúng vùng chính (~245, 60), không bị kéo lệch về vết lem (12, 182)
    expect(res.goalZone!.x).toBeGreaterThan(215);
    expect(res.goalZone!.y).toBeLessThan(90);
    expect(res.spawnPoint.x).toBeGreaterThan(30);
    expect(res.spawnPoint.x).toBeLessThan(80);
  });

  it('khử bóng râm đậm (luma ~ 100), đèn vàng ấm và không nhận nhầm bút bi đen ánh xanh thành bệ bật', () => {
    // Bút bi đen hơi ánh xanh/vàng phải luôn là tường đen (wall), không thành bounce/spawn
    expect(classifyInkPixel(38, 46, 62, 245, 38)).toBe('wall');
    expect(classifyInkPixel(60, 48, 38, 245, 38)).toBe('wall');
    // Giấy ngà dưới bóng đèn vàng ấm vẫn phải là nền trống (none)
    expect(classifyInkPixel(215, 190, 148, 240, 38, 242, 215, 168)).toBe('none');
    // Bút dạ quang vàng sáng được nhận thành Sao Vàng thu thập (star v5)
    expect(classifyInkPixel(248, 240, 140, 248, 38)).toBe('star');
    // Bút Cyan / Xanh ngọc được nhận thành Đường trượt Turbo (turbo v5)
    expect(classifyInkPixel(6, 182, 212, 248, 38)).toBe('turbo');
    // Mực tím đậm trong phòng tối (paperLuma = 90) vẫn được nhận là bánh xe tím (wheel)
    expect(classifyInkPixel(56, 22, 82, 90, 38)).toBe('wheel');

    // Tờ giấy có nửa phải bị bóng râm đậm kéo xuống luma ~ 100 (trước đây biến thành tường đen!)
    const width = 300;
    const height = 200;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const shade = x > 160 ? 105 : 242;
        const idx = (y * width + x) * 4;
        data[idx] = shade;
        data[idx + 1] = shade;
        data[idx + 2] = shade - 3;
        data[idx + 3] = 255;
      }
    }
    const shadedPaper = { data, width, height };
    // Vẽ 1 nét bút mảnh 3px ở nửa sáng để kiểm tra Area Pooling không đánh rơi nét mảnh
    drawRect(shadedPaper, 25, 100, 100, 3, [18, 18, 20]);

    const res = scanPaperImage(shadedPaper, { gridWidth: 150 });
    expect(res.segments.some((s) => s.role === 'wall')).toBe(true);
    // Vùng bóng râm bên phải (x > 180) không được biến thành tường đen
    const falseShadowWalls = res.segments.filter((s) => s.x1 > 185 && s.x2 > 185);
    expect(falseShadowWalls.length).toBe(0);
  });

  it('giữ đúng bút xanh dương dưới đèn vàng 2700K, nét mảnh 1px và không khoét rỗng mảng bẫy đỏ lớn', () => {
    // Đèn vàng 2700K bg=(240,195,115): bút xanh dương (48,62,69) vẫn là bounce, còn bút đen (42,35,21) là wall
    expect(classifyInkPixel(48, 62, 69, 198, 38, 240, 195, 115)).toBe('bounce');
    expect(classifyInkPixel(42, 35, 21, 198, 38, 240, 195, 115)).toBe('wall');
    // Bút nâu đậm không cướp điểm xuất phát cam
    expect(classifyInkPixel(110, 65, 35, 245, 38)).toBe('wall');

    // Nét ngang siêu mảnh 1px ở y=101 trên ảnh 900x600 không được bị nhảy bước bỏ sót
    const thinImg = createSyntheticPaper(900, 600);
    drawRect(thinImg, 120, 101, 220, 1, [20, 20, 24]);
    const thinScan = scanPaperImage(thinImg);
    expect(thinScan.stats.wallPixels).toBeGreaterThan(20);

    // Mảng bẫy đỏ tô đặc rộng 200x160 không được đầu độc nền 2D tạo lỗ trắng giữa ruột (chỉ 1 contour loop!)
    const solidImg = createSyntheticPaper(900, 600);
    drawRect(solidImg, 320, 200, 200, 160, [220, 38, 38]);
    const solidScan = scanPaperImage(solidImg);
    expect(solidScan.stats.contourLoops).toBe(1);
    expect(solidScan.stats.hazardPixels).toBeGreaterThan(900);

    // Phát hiện nhiều Sao Vàng thu thập (multi-star BFS) & đường Turbo Cyan v5
    const v5Img = createSyntheticPaper(900, 600);
    drawRect(v5Img, 120, 220, 220, 16, [6, 182, 212]); // Đường Turbo Cyan
    drawRect(v5Img, 180, 120, 28, 28, [250, 204, 21]); // Sao 1
    drawRect(v5Img, 440, 150, 28, 28, [250, 204, 21]); // Sao 2
    drawRect(v5Img, 700, 100, 28, 28, [250, 204, 21]); // Sao 3
    const v5Scan = scanPaperImage(v5Img);
    expect(v5Scan.segments.some((s) => s.role === 'turbo')).toBe(true);
    expect(v5Scan.stars?.length).toBe(3);
  });

  it('phân loại chính xác màu mực thứ 9 Hồng Portal (#ec4899) và tự ghép cặp A/B', () => {
    // Hồng tươi là 'portal', đỏ thuần vẫn là 'hazard', tím vẫn là 'wheel'
    expect(classifyInkPixel(236, 72, 153, 248, 38)).toBe('portal');
    expect(classifyInkPixel(220, 38, 38, 248, 38)).toBe('hazard');
    expect(classifyInkPixel(147, 51, 234, 248, 38)).toBe('wheel');
    // Hồng dưới đèn vàng 2700K vẫn là portal (không bị trôi sang đỏ/tường)
    expect(classifyInkPixel(215, 58, 86, 198, 38, 240, 195, 115)).toBe('portal');

    const img = createSyntheticPaper(900, 600);
    const fillCircle = (cx: number, cy: number, r: number, color: [number, number, number]) => {
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (Math.hypot(x - cx, y - cy) <= r) {
            const idx = (y * img.width + x) * 4;
            img.data[idx] = color[0];
            img.data[idx + 1] = color[1];
            img.data[idx + 2] = color[2];
            img.data[idx + 3] = 255;
          }
        }
      }
    };
    // 4 cổng Hồng: 2 ở nửa trên (pairId=0), 2 ở nửa dưới (pairId=1)
    fillCircle(200, 180, 21, [236, 72, 153]);
    fillCircle(650, 180, 21, [236, 72, 153]);
    fillCircle(240, 440, 21, [236, 72, 153]);
    fillCircle(700, 440, 21, [236, 72, 153]);

    const res = scanPaperImage(img);
    expect(res.portals).toBeDefined();
    expect(res.portals!.length).toBe(4);
    expect(res.portals!.filter((p) => p.pairId === 0).length).toBe(2);
    expect(res.portals!.filter((p) => p.pairId === 1).length).toBe(2);
  });
});
