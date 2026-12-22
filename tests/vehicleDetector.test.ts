import { describe, expect, it } from 'vitest';
import { classifyInkPixel, scanPaperImage } from '../src/vision/inkPipeline';

function createWhitePaper(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 248;
    data[i * 4 + 1] = 247;
    data[i * 4 + 2] = 242;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function drawFilledCircle(
  img: { data: Uint8ClampedArray; width: number; height: number },
  cx: number,
  cy: number,
  r: number,
  rgb: [number, number, number]
) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = rgb[0];
        img.data[idx + 1] = rgb[1];
        img.data[idx + 2] = rgb[2];
        img.data[idx + 3] = 255;
      }
    }
  }
}

function drawRing(
  img: { data: Uint8ClampedArray; width: number; height: number },
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  rgb: [number, number, number]
) {
  for (let y = Math.floor(cy - outerR); y <= Math.ceil(cy + outerR); y++) {
    for (let x = Math.floor(cx - outerR); x <= Math.ceil(cx + outerR); x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      if (d2 <= outerR * outerR && d2 >= innerR * innerR) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = rgb[0];
        img.data[idx + 1] = rgb[1];
        img.data[idx + 2] = rgb[2];
        img.data[idx + 3] = 255;
      }
    }
  }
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

describe('Chế độ Draw & Weld (Ghép xe 2 bánh màu tím + khung nối mực đen)', () => {
  it('phân loại chính xác màu tím thành wheel mà không xung đột với xanh dương hay đỏ', () => {
    expect(classifyInkPixel(147, 51, 234, 246, 38)).toBe('wheel'); // #9333ea
    expect(classifyInkPixel(126, 34, 206, 246, 38)).toBe('wheel'); // #7e22ce
    expect(classifyInkPixel(37, 99, 235, 246, 38)).toBe('bounce'); // #2563eb
    expect(classifyInkPixel(220, 38, 38, 246, 38)).toBe('hazard'); // #dc2626
  });

  it('nhận diện 2 bánh xe tím đặc + tách khung mực đen khỏi tường tĩnh, giữ nguyên mặt đường bên dưới', () => {
    const img = createWhitePaper(450, 300);

    // Mặt đường mực đen nằm phía dưới (y = 225)
    drawRect(img, 20, 225, 410, 12, [20, 20, 24]);

    // Khung xe mực đen nối 2 bánh ở trên (y = 105..122, x = 80..175)
    drawRect(img, 80, 112, 95, 10, [20, 20, 24]);
    drawRect(img, 105, 90, 45, 24, [20, 20, 24]);

    // 2 bánh xe màu tím
    drawFilledCircle(img, 85, 130, 16, [147, 51, 234]);
    drawFilledCircle(img, 170, 130, 16, [147, 51, 234]);

    // Vùng đích xanh lá
    drawFilledCircle(img, 390, 185, 18, [22, 163, 74]);

    const res = scanPaperImage(img, { gridWidth: 180, enableVehicleDetection: true });
    expect(res.vehicle).not.toBeNull();
    expect(res.vehicle!.hasDrawnChassis).toBe(true);
    expect(res.vehicle!.chassisRects.length).toBeGreaterThan(0);

    const [w1, w2] = res.vehicle!.wheels;
    expect(w1.x).toBeGreaterThan(72);
    expect(w1.x).toBeLessThan(98);
    expect(w2.x).toBeGreaterThan(158);
    expect(w2.x).toBeLessThan(182);

    // Mặt đường tĩnh ở y ~ 225 phải được giữ lại
    const roadSegs = res.segments.filter((s) => s.role === 'wall' && s.y1 > 200);
    expect(roadSegs.length).toBeGreaterThan(0);

    // Khung xe ở vùng y < 150 phải đã được TÁCH khỏi tường tĩnh (không tạo tường ma treo lơ lửng)
    const ghostChassisSegs = res.segments.filter((s) => s.role === 'wall' && s.y1 < 160 && s.y2 < 160);
    expect(ghostChassisSegs.length).toBe(0);
  });

  it('hỗ trợ nhận diện 2 bánh xe vẽ nét vòng tròn rỗng màu tím', () => {
    const img = createWhitePaper(450, 300);
    drawRect(img, 20, 240, 400, 10, [20, 20, 24]);
    drawRect(img, 90, 118, 90, 10, [20, 20, 24]);
    drawRing(img, 95, 135, 18, 10, [147, 51, 234]);
    drawRing(img, 175, 135, 18, 10, [147, 51, 234]);

    const res = scanPaperImage(img, { gridWidth: 180, enableVehicleDetection: true });
    expect(res.vehicle).not.toBeNull();
    expect(res.vehicle!.hasDrawnChassis).toBe(true);
    expect(Math.abs(res.vehicle!.wheels[0].x - 95)).toBeLessThan(10);
    expect(Math.abs(res.vehicle!.wheels[1].x - 175)).toBeLessThan(10);
  });

  it('tự tổng hợp thanh nối mặc định nếu chỉ vẽ 2 bánh tím mà chưa vẽ khung đen', () => {
    const img = createWhitePaper(450, 300);
    drawRect(img, 20, 245, 400, 12, [20, 20, 24]);
    drawFilledCircle(img, 100, 140, 16, [147, 51, 234]);
    drawFilledCircle(img, 190, 140, 16, [147, 51, 234]);

    const res = scanPaperImage(img, { gridWidth: 180, enableVehicleDetection: true });
    expect(res.vehicle).not.toBeNull();
    expect(res.vehicle!.hasDrawnChassis).toBe(false);
    expect(res.vehicle!.chassisRects.length).toBe(1);
  });

  it('không ghép xe khi tắt enableVehicleDetection (chế độ chỉ viên bi)', () => {
    const img = createWhitePaper(450, 300);
    drawRect(img, 80, 112, 95, 10, [20, 20, 24]);
    drawFilledCircle(img, 85, 130, 16, [147, 51, 234]);
    drawFilledCircle(img, 170, 130, 16, [147, 51, 234]);

    const res = scanPaperImage(img, { gridWidth: 180, enableVehicleDetection: false });
    expect(res.vehicle).toBeNull();
    expect(res.segments.some((s) => s.role === 'wall')).toBe(true);
  });

  it('tách sạch khung xe ngay cả khi người dùng vẽ xe đậu chạm trực tiếp mặt đường đen và loại bỏ hình vuông tím', () => {
    const img = createWhitePaper(450, 300);

    // Mặt đường dài chạm trực tiếp đáy 2 bánh & có nét chân khung nối xuống đường
    drawRect(img, 15, 190, 420, 14, [20, 20, 24]);
    // Khung xe đen chạm xuống đường ở x = 125
    drawRect(img, 85, 150, 95, 12, [20, 20, 24]);
    drawRect(img, 125, 160, 12, 32, [20, 20, 24]);
    // 2 bánh xe tím đặt sát mặt đường
    drawFilledCircle(img, 90, 174, 16, [147, 51, 234]);
    drawFilledCircle(img, 174, 174, 16, [147, 51, 234]);

    // Vẽ thêm 1 hình vuông tím đặc lớn ở góc phải (không phải bánh xe tròn -> phải bị loại)
    drawRect(img, 360, 40, 38, 38, [147, 51, 234]);

    const res = scanPaperImage(img, { gridWidth: 180, enableVehicleDetection: true });
    expect(res.vehicle).not.toBeNull();
    expect(res.vehicle!.hasDrawnChassis).toBe(true);
    // Hai bánh được chọn phải là 2 hình tròn (x ~ 90, 174), không ghép nhầm hình vuông ở x = 379
    expect(res.vehicle!.wheels[1].x).toBeLessThan(220);
    // Mặt đường phía bên phải xe (x > 230) vẫn còn nguyên làm đường tĩnh
    expect(res.segments.some((s) => s.role === 'wall' && s.x2 > 260 && s.y1 > 180)).toBe(true);
  });

  it('nhận diện ổn định cả khi thanh khung đen mặc định 12px đè/cắt qua 2 bánh tím và khi vẽ bánh nhỏ r=11px', () => {
    // Trường hợp 1: Thanh đen 12px kéo đè ngang tâm 2 vòng bánh tím rỗng (lỗi hay gặp nhất khi vẽ tay!)
    const img1 = createWhitePaper(900, 600);
    const drawRing = (
      target: ReturnType<typeof createWhitePaper>,
      cx: number,
      cy: number,
      outerR: number,
      innerR: number
    ) => {
      for (let y = cy - outerR; y <= cy + outerR; y++) {
        for (let x = cx - outerR; x <= cx + outerR; x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d <= outerR && d >= innerR) {
            const idx = (y * target.width + x) * 4;
            target.data[idx] = 147;
            target.data[idx + 1] = 51;
            target.data[idx + 2] = 234;
            target.data[idx + 3] = 255;
          }
        }
      }
    };
    drawRing(img1, 140, 290, 26, 15);
    drawRing(img1, 260, 290, 26, 15);
    drawRect(img1, 130, 284, 140, 12, [20, 20, 24]); // Thanh khung 12px cắt xuyên 2 bánh!
    const res1 = scanPaperImage(img1, { enableVehicleDetection: true });
    expect(res1.vehicle).not.toBeNull();

    // Trường hợp 2: Bánh nhỏ r=11px trên 900x600 (trước đây bị loại bởi 16-sector pigeonhole!)
    const img2 = createWhitePaper(900, 600);
    drawFilledCircle(img2, 160, 280, 11, [147, 51, 234]);
    drawFilledCircle(img2, 230, 280, 11, [147, 51, 234]);
    drawRect(img2, 160, 268, 70, 8, [20, 20, 24]);
    const res2 = scanPaperImage(img2, { enableVehicleDetection: true });
    expect(res2.vehicle).not.toBeNull();
  });

  it('nhận diện Cơ cấu Bập Bênh (Paper Seesaw v5) từ 1 chấm tím + thanh đen cả khi tắt ghép xe', () => {
    const img = createWhitePaper(900, 600);
    // Mặt sàn dài bên dưới
    drawRect(img, 30, 500, 840, 14, [20, 20, 24]);
    // Thanh bập bênh mực đen dài 220px ở giữa + đúng 1 chấm tím làm trục xoay ở tâm!
    drawRect(img, 340, 320, 220, 16, [20, 20, 24]);
    drawFilledCircle(img, 450, 328, 16, [147, 51, 234]);

    const res = scanPaperImage(img, { enableVehicleDetection: false });
    expect(res.vehicle).toBeNull();
    expect(res.seesaws).toBeDefined();
    expect(res.seesaws!.length).toBe(1);
    expect(Math.abs(res.seesaws![0].pivotX - 450)).toBeLessThan(8);
    expect(res.seesaws![0].length).toBeGreaterThan(170);
    // Thanh bập bênh đã được tách khỏi tường tĩnh (không còn segment wall ở y ~ 320)
    const wallAtSeesaw = res.segments.filter((s) => s.role === 'wall' && s.y1 < 400);
    expect(wallAtSeesaw.length).toBe(0);
  });

  it('phân biệt Cửa Xoay / Cầu Sập chốt lệch tâm (hinge) và cảnh 4 chấm tím (Xe + Cửa xoay + Bập bênh)', () => {
    const img = createWhitePaper(900, 600);
    // Sàn trái & sàn phải tách hở
    drawRect(img, 15, 395, 430, 15, [20, 20, 24]);
    drawRect(img, 715, 390, 170, 15, [20, 20, 24]);

    // 1. Xe 2 bánh tím (r=21) + khung đen nối trên
    drawRect(img, 85, 308, 112, 14, [20, 20, 24]);
    drawRect(img, 138, 272, 48, 38, [20, 20, 24]);
    drawFilledCircle(img, 88, 330, 21, [147, 51, 234]);
    drawFilledCircle(img, 192, 330, 21, [147, 51, 234]);

    // 2. Cửa xoay dọc (chốt tím ở đỉnh trên -> kind === 'hinge')
    drawRect(img, 308, 225, 15, 95, [20, 20, 24]);
    drawFilledCircle(img, 315, 225, 16, [147, 51, 234]);

    // 3. Bập bênh ngang (chốt tím ở giữa -> kind === 'seesaw')
    drawRect(img, 490, 388, 180, 16, [20, 20, 24]);
    drawFilledCircle(img, 580, 395, 16, [147, 51, 234]);

    const res = scanPaperImage(img, { enableVehicleDetection: true });
    expect(res.vehicle).not.toBeNull();
    expect(res.vehicle!.wheels[0].x).toBeLessThan(120);
    expect(res.vehicle!.wheels[1].x).toBeLessThan(230);
    expect(res.seesaws).toBeDefined();
    expect(res.seesaws!.length).toBe(2);
    expect(res.seesaws!.some((s) => s.kind === 'hinge')).toBe(true);
    expect(res.seesaws!.some((s) => s.kind === 'seesaw')).toBe(true);
  });

  it('nhận diện đồng thời Xe 2 bánh + Bập Bênh chốt r=15px VÀ không ghép nhầm 2 Bập Bênh độc lập thành xe giả', () => {
    // Ca 1: Màn có 2 bánh xe r=21 + khung xe VÀ chốt bập bênh r=15 riêng biệt (giống màn #7 seesaw-bridge-car!)
    const imgCombo = createWhitePaper(900, 600);
    drawRect(imgCombo, 85, 290, 110, 14, [20, 20, 24]);
    drawFilledCircle(imgCombo, 88, 310, 21, [147, 51, 234]);
    drawFilledCircle(imgCombo, 192, 310, 21, [147, 51, 234]);
    drawRect(imgCombo, 335, 388, 270, 16, [20, 20, 24]);
    drawFilledCircle(imgCombo, 470, 395, 15, [147, 51, 234]);

    const resCombo = scanPaperImage(imgCombo, { enableVehicleDetection: true });
    expect(resCombo.vehicle).not.toBeNull();
    expect(resCombo.seesaws?.length).toBe(1);
    expect(Math.abs(resCombo.seesaws![0].pivotX - 470)).toBeLessThan(8);

    // Ca 2: Màn có 2 Bập Bênh rời rạc không có xe -> KHÔNG được ghép nhầm 2 chốt thành xe giả 300px!
    const imgTwoSeesaws = createWhitePaper(900, 600);
    drawRect(imgTwoSeesaws, 120, 280, 180, 16, [20, 20, 24]);
    drawFilledCircle(imgTwoSeesaws, 210, 288, 16, [147, 51, 234]);
    drawRect(imgTwoSeesaws, 440, 320, 180, 16, [20, 20, 24]);
    drawFilledCircle(imgTwoSeesaws, 530, 328, 16, [147, 51, 234]);

    const resTwo = scanPaperImage(imgTwoSeesaws, { enableVehicleDetection: true });
    expect(resTwo.vehicle).toBeNull();
    expect(resTwo.seesaws?.length).toBe(2);
  });

  it('chấm tím vẽ tay hơi bầu dục và nghiêng vẫn được nhận là trục xoay', () => {
    const img = createWhitePaper(900, 600);
    drawRect(img, 732, 262, 15, 105, [20, 20, 24]);
    const [cos, sin] = [Math.cos(-0.8), Math.sin(-0.8)];
    for (let y = 230; y < 295; y++) {
      for (let x = 705; x < 775; x++) {
        const u = ((x - 740) * cos + (y - 262) * sin) / 19;
        const v = ((y - 262) * cos - (x - 740) * sin) / 14;
        if (u * u + v * v <= 1) img.data.set([147, 51, 234, 255], (y * 900 + x) * 4);
      }
    }
    const res = scanPaperImage(img, { enableVehicleDetection: true });
    expect(res.seesaws?.map((s) => s.kind)).toEqual(['hinge']);
  });
});
