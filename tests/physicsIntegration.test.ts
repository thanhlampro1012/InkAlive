import { afterEach, describe, expect, it, vi } from 'vitest';
import { InkPhysicsWorld } from '../src/game/physicsWorld';
import { InkSoundEngine } from '../src/game/soundEngine';
import { buildShareUrl, decodeLevelFromToken } from '../src/share/levelCodec';
import {
  applyHomography,
  computeHomography,
  detectPaperQuad,
  warpPerspectiveImageData,
  type ImageLike,
  type QuadCorners
} from '../src/vision/homography';
import { scanPaperImage, type InkScanResult } from '../src/vision/inkPipeline';

function createMockCanvas(width = 900, height = 600): HTMLCanvasElement {
  const noop = () => {};
  const ctx = {
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    measureText: (t: string) => ({ width: t.length * 7 }),
    drawImage: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    quadraticCurveTo: noop,
    ellipse: noop,
    lineTo: noop,
    closePath: noop,
    stroke: noop,
    fill: noop,
    arc: noop,
    translate: noop,
    scale: noop,
    strokeText: noop,
    rotate: noop,
    setLineDash: noop,
    fillText: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    createLinearGradient: () => ({ addColorStop: noop })
  };

  return {
    width,
    height,
    getContext: () => ctx,
    addEventListener: noop,
    removeEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height })
  } as unknown as HTMLCanvasElement;
}

function setupDomStubs() {
  const listeners = new Map<string, Set<EventListener>>();
  const stubWindow = {
    addEventListener: (type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    }
  };

  const stubDocument = {
    hidden: false,
    createElement: () => createMockCanvas(900, 600),
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  let rafCb: ((now: number) => void) | null = null;
  vi.stubGlobal('window', stubWindow);
  vi.stubGlobal('document', stubDocument);
  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => {
    rafCb = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    rafCb = null;
  });

  return {
    stepFrames(count: number, startMs = 1000) {
      let now = startMs;
      for (let i = 0; i < count; i++) {
        now += 16.6;
        rafCb?.(now);
      }
    }
  };
}

function createWhitePaper(width: number, height: number): ImageLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 248;
    data[i * 4 + 1] = 247;
    data[i * 4 + 2] = 242;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function drawRect(
  img: ImageLike,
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

function drawCircle(
  img: ImageLike,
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Integration End-to-End: Matter.js Physics + Live-AR + Full v3 Pipeline', () => {
  it('lắp ráp xe Draw & Weld trong Matter.js và giữ nguyên trạng thái người chơi khi Live-AR cập nhật cầu mới', () => {
    const dom = setupDomStubs();
    const gameCanvas = createMockCanvas(900, 600);
    const paperCanvas = createMockCanvas(900, 600);

    const world = new InkPhysicsWorld(gameCanvas, {
      onWin: () => {},
      onHazardHit: () => {}
    });

    const scanWithVehicle: InkScanResult = {
      width: 900,
      height: 600,
      segments: [
        { role: 'wall', x1: 40, y1: 440, x2: 860, y2: 440, thickness: 12 }
      ],
      zones: [{ role: 'goal', x: 800, y: 380, radius: 28 }],
      spawnPoint: { x: 150, y: 280 },
      goalZone: { role: 'goal', x: 800, y: 380, radius: 28 },
      vehicle: {
        wheels: [
          { x: 110, y: 320, radius: 22, circularity: 0.96 },
          { x: 210, y: 320, radius: 22, circularity: 0.96 }
        ],
        chassisRects: [
          { x: 160, y: 300, width: 110, height: 16 },
          { x: 160, y: 274, width: 52, height: 24 }
        ],
        chassisCentroid: { x: 160, y: 292 },
        chassisPixels: 48,
        hasDrawnChassis: true
      },
      stats: {
        processingMs: 7,
        wallPixels: 120,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 15,
        spawnPixels: 0,
        wheelPixels: 40,
        contourLoops: 1,
        finalSegments: 1
      }
    };

    world.loadFromScan(scanWithVehicle, paperCanvas);
    expect(world.getActiveEntityType()).toBe('vehicle');

    // Cho xe rơi đáp nhẹ xuống mặt đường trong 30 khung hình
    dom.stepFrames(30, 100);

    // Chế độ Live-AR: đặt thêm cầu mới (kể cả sát vị trí xe) mà không reset xe
    const arScan: InkScanResult = {
      ...scanWithVehicle,
      segments: [
        { role: 'wall', x1: 40, y1: 440, x2: 860, y2: 440, thickness: 12 },
        { role: 'wall', x1: 80, y1: 365, x2: 320, y2: 365, thickness: 14 },
        { role: 'bounce', x1: 460, y1: 420, x2: 580, y2: 420, thickness: 14 }
      ]
    };

    const arInfo = world.updateStaticFromScan(arScan, paperCanvas);
    expect(arInfo.segmentCount).toBe(3);
    expect(world.getActiveEntityType()).toBe('vehicle');

    // Chuyển sang chế độ chỉ viên bi -> xác nhận chống kẹt khi cầu đặt đè đúng vị trí viên bi
    world.setPreferredMode('ball');
    world.loadFromScan(scanWithVehicle, paperCanvas);
    expect(world.getActiveEntityType()).toBe('ball');
    world.dropPlayerAt(300, 300);

    const overlappingBridge: InkScanResult = {
      ...scanWithVehicle,
      segments: [
        { role: 'wall', x1: 200, y1: 300, x2: 400, y2: 300, thickness: 20 }
      ]
    };
    const overlapInfo = world.updateStaticFromScan(overlappingBridge, paperCanvas);
    expect(overlapInfo.nudgedPlayer).toBe(true);

    world.destroy();
  });

  it('xe Draw & Weld 12 mảnh khung lái mượt về phía trước (không tự nổ xoay) và dropPlayerAt reset được trạng thái thắng', () => {
    const dom = setupDomStubs();
    const gameCanvas = createMockCanvas(900, 600);
    const paperCanvas = createMockCanvas(900, 600);
    let winCount = 0;
    let lastGhostLen = 0;
    let lastUsedDrop = false;

    const world = new InkPhysicsWorld(gameCanvas, {
      onWin: (summary) => {
        winCount++;
        lastGhostLen = summary.ghostFrames.length;
        lastUsedDrop = summary.usedDropAssist;
      },
      onHazardHit: () => {}
    });

    // Mô phỏng xe 12 mảnh nhỏ (giống kết quả CV trên mẫu draw-weld-buggy từng gây nổ inertia)
    const chassisRects = Array.from({ length: 12 }, (_, i) => ({
      x: 105 + (i % 6) * 18,
      y: i < 6 ? 275 : 250,
      width: 18,
      height: 12
    }));

    const scan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [
        { role: 'wall', x1: 20, y1: 380, x2: 880, y2: 380, thickness: 14 }
      ],
      zones: [{ role: 'goal', x: 350, y: 315, radius: 34 }],
      spawnPoint: { x: 150, y: 260 },
      goalZone: { role: 'goal', x: 350, y: 315, radius: 34 },
      vehicle: {
        wheels: [
          { x: 100, y: 292, radius: 22, circularity: 0.95 },
          { x: 204, y: 292, radius: 22, circularity: 0.95 }
        ],
        chassisRects,
        chassisCentroid: { x: 152, y: 268 },
        chassisPixels: 90,
        hasDrawnChassis: true
      },
      stats: {
        processingMs: 6,
        wallPixels: 100,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 20,
        spawnPixels: 0,
        wheelPixels: 45,
        contourLoops: 1,
        finalSegments: 1
      }
    };

    world.loadFromScan(scan, paperCanvas);
    dom.stepFrames(25, 1000); // Đáp đất
    const posBeforeDrive = world.getPrimaryDebugPosition()!;

    // Nhấn ga sang phải trong 120 bước (2 giây)
    world.setVirtualControl('right', true);
    dom.stepFrames(120, 1500);
    world.setVirtualControl('right', false);

    const posAfterDrive = world.getPrimaryDebugPosition()!;
    expect(posAfterDrive.x).toBeGreaterThan(posBeforeDrive.x + 80);
    expect(posAfterDrive.y).toBeGreaterThan(150);
    expect(posAfterDrive.y).toBeLessThan(420);
    expect(winCount).toBe(1);
    expect(lastGhostLen).toBeGreaterThan(5);
    expect(lastUsedDrop).toBe(false);

    // Thả lại xe gần đích (anti-cheat ngăn click trực tiếp trong GOAL thắng 0.0s, trừ khi allowInsideGoal=true)
    world.dropPlayerAt(350, 315, false);
    dom.stepFrames(5, 3800);
    expect(winCount).toBe(1);

    world.dropPlayerAt(350, 315, true);
    dom.stepFrames(5, 4200);
    expect(winCount).toBe(2);
    expect(lastUsedDrop).toBe(true);

    world.destroy();
  });

  it('chạy xuyên suốt toàn luồng v3: Ảnh A4 nghiêng -> Homography 3×3 -> Draw & Weld -> Share URL -> Decode', () => {
    // 1. Vẽ tờ A4 phẳng chứa xe Draw & Weld + đường đua + đích
    const flat = createWhitePaper(450, 300);
    drawRect(flat, 25, 225, 400, 14, [20, 20, 24]);        // Đường chạy đen
    drawRect(flat, 80, 112, 95, 12, [20, 20, 24]);         // Khung xe đen
    drawCircle(flat, 88, 132, 16, [147, 51, 234]);         // Bánh xe tím 1
    drawCircle(flat, 168, 132, 16, [147, 51, 234]);        // Bánh xe tím 2
    drawCircle(flat, 385, 175, 20, [22, 163, 74]);         // Đích xanh lá

    // 2. Chiếu phối cảnh nghiêng lên bàn gỗ tối
    const deskData = new Uint8ClampedArray(450 * 300 * 4);
    for (let i = 0; i < 450 * 300; i++) {
      deskData[i * 4] = 28;
      deskData[i * 4 + 1] = 22;
      deskData[i * 4 + 2] = 18;
      deskData[i * 4 + 3] = 255;
    }
    const tiltedQuad: QuadCorners = [
      { x: 68, y: 34 },
      { x: 388, y: 48 },
      { x: 416, y: 264 },
      { x: 36, y: 244 }
    ];
    const flatQuad: QuadCorners = [
      { x: 0, y: 0 },
      { x: 449, y: 0 },
      { x: 449, y: 299 },
      { x: 0, y: 299 }
    ];
    const H = computeHomography(tiltedQuad, flatQuad)!;
    for (let y = 0; y < 300; y++) {
      for (let x = 0; x < 450; x++) {
        const p = applyHomography(H, { x, y });
        if (p.x < 0 || p.y < 0 || p.x >= 449 || p.y >= 299) continue;
        const sIdx = (Math.round(p.y) * 450 + Math.round(p.x)) * 4;
        const dIdx = (y * 450 + x) * 4;
        deskData[dIdx] = flat.data[sIdx];
        deskData[dIdx + 1] = flat.data[sIdx + 1];
        deskData[dIdx + 2] = flat.data[sIdx + 2];
        deskData[dIdx + 3] = 255;
      }
    }
    const deskPhoto: ImageLike = { data: deskData, width: 450, height: 300 };

    // 3. Tự tìm 4 góc A4 & nắn phẳng bằng Homography 3×3
    const det = detectPaperQuad(deskPhoto);
    expect(det.found).toBe(true);
    const rectified = warpPerspectiveImageData(deskPhoto, det.corners, 450, 300);

    // 4. Quét CV & nhận diện xe Draw & Weld
    const scan = scanPaperImage(rectified, { gridWidth: 180, enableVehicleDetection: true });
    expect(scan.vehicle).not.toBeNull();
    expect(scan.vehicle!.hasDrawnChassis).toBe(true);
    expect(scan.goalZone).not.toBeNull();
    expect(scan.segments.some((s) => s.role === 'wall')).toBe(true);

    // 5. Đóng gói chia sẻ URL (~< 1.5 KB) & giải mã lại vẹn nguyên
    const share = buildShareUrl(scan, 'https://inkalive.app/');
    expect(share.charLength).toBeLessThan(1500);

    const decoded = decodeLevelFromToken(share.token);
    expect(decoded).not.toBeNull();
    expect(decoded!.vehicle).not.toBeNull();
    expect(decoded!.goalZone).not.toBeNull();
    expect(decoded!.segments.length).toBe(scan.segments.length);
  });

  it('InkSoundEngine hoạt động an toàn không lỗi khi chạy không có AudioContext và lưu trạng thái tắt/bật tiếng', () => {
    const sound = new InkSoundEngine();
    expect(typeof sound.isMuted()).toBe('boolean');
    sound.setMuted(true);
    expect(sound.isMuted()).toBe(true);
    expect(() => {
      sound.playJump();
      sound.playBounce();
      sound.playFlip();
      sound.playHazard();
      sound.playWin();
      sound.playScan();
      sound.playStarCollect(1);
      sound.playTurbo();
      sound.playNitro();
      sound.playFlipBonus();
      sound.playPortalWarp();
      sound.playCampaignFanfare();
    }).not.toThrow();
    expect(sound.toggleMute()).toBe(false);
  });

  it('vận hành mượt các cơ chế v5: Đường Turbo Cyan tăng tốc, ăn Sao Vàng & Bập Bênh xoay động', () => {
    const dom = setupDomStubs();
    const gameCanvas = createMockCanvas(900, 600);
    const sourceCanvas = createMockCanvas(900, 600);
    let starsHit = 0;
    let turboHit = 0;
    const world = new InkPhysicsWorld(gameCanvas, {
      onWin: () => {},
      onHazardHit: () => {},
      onStarCollect: (collected) => {
        starsHit = collected;
      },
      onTurbo: () => {
        turboHit++;
      }
    });

    const scan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [
        { role: 'turbo', x1: 60, y1: 240, x2: 460, y2: 260, thickness: 14 },
        { role: 'wall', x1: 480, y1: 420, x2: 880, y2: 420, thickness: 14 }
      ],
      zones: [{ role: 'spawn', x: 110, y: 185, radius: 18 }],
      spawnPoint: { x: 110, y: 185 },
      goalZone: { role: 'goal', x: 820, y: 360, radius: 28 },
      vehicle: null,
      stars: [
        { x: 240, y: 215, radius: 20 },
        { x: 380, y: 225, radius: 20 }
      ],
      seesaws: [
        {
          pivotX: 560,
          pivotY: 320,
          pivotRadius: 14,
          cx: 560,
          cy: 320,
          length: 190,
          thickness: 14,
          angle: 0
        }
      ],
      stats: {
        processingMs: 4,
        wallPixels: 80,
        hazardPixels: 0,
        bouncePixels: 0,
        turboPixels: 80,
        goalPixels: 20,
        spawnPixels: 15,
        starPixels: 30,
        wheelPixels: 15,
        contourLoops: 2,
        finalSegments: 2
      }
    };

    world.loadFromScan(scan, sourceCanvas);
    dom.stepFrames(80);

    // Bi rơi lên dốc Turbo Cyan phải lao mạnh sang phải & ăn ít nhất 1 Sao Vàng trên đường!
    const pos = world.getPrimaryDebugPosition();
    expect(pos).not.toBeNull();
    expect(pos!.x).toBeGreaterThan(260);
    expect(turboHit).toBeGreaterThanOrEqual(1);
    expect(starsHit).toBeGreaterThanOrEqual(1);
    expect(world.getStarProgress().total).toBe(2);

    world.destroy();
  });

  it('dịch chuyển tức thời qua Cổng Hồng (Ball & Compound Vehicle) kèm cooldown chống lặp và Cửa Xoay hinge', () => {
    const dom = setupDomStubs();
    const gameCanvas = createMockCanvas(900, 600);
    const sourceCanvas = createMockCanvas(900, 600);
    let warpCount = 0;
    const world = new InkPhysicsWorld(gameCanvas, {
      onWin: () => {},
      onHazardHit: () => {},
      onPortalWarp: () => {
        warpCount++;
      }
    });

    // 1. Test Ball teleport
    const ballPortalScan: InkScanResult = {
      width: 900,
      height: 600,
      segments: [{ role: 'wall', x1: 60, y1: 420, x2: 840, y2: 420, thickness: 14 }],
      zones: [{ role: 'spawn', x: 200, y: 200, radius: 18 }],
      spawnPoint: { x: 200, y: 200 },
      goalZone: { role: 'goal', x: 820, y: 360, radius: 28 },
      vehicle: null,
      portals: [
        { x: 200, y: 280, radius: 24, pairId: 0 },
        { x: 640, y: 180, radius: 24, pairId: 0 }
      ],
      seesaws: [
        {
          pivotX: 700,
          pivotY: 280,
          pivotRadius: 16,
          cx: 700,
          cy: 330,
          length: 100,
          thickness: 14,
          angle: Math.PI / 2,
          kind: 'hinge'
        }
      ],
      stats: {
        processingMs: 1,
        wallPixels: 40,
        hazardPixels: 0,
        bouncePixels: 0,
        goalPixels: 10,
        spawnPixels: 10,
        portalPixels: 40,
        wheelPixels: 15,
        contourLoops: 1,
        finalSegments: 1
      }
    };

    world.loadFromScan(ballPortalScan, sourceCanvas);
    expect(world.getPortalCount()).toBe(2);
    dom.stepFrames(30);
    const posAfterWarp = world.getPrimaryDebugPosition();
    expect(warpCount).toBe(1);
    expect(posAfterWarp).not.toBeNull();
    expect(posAfterWarp!.x).toBeGreaterThan(560);

    // 2. Test Compound Vehicle teleport
    warpCount = 0;
    const carPortalScan: InkScanResult = {
      ...ballPortalScan,
      vehicle: {
        wheels: [
          { x: 160, y: 230, radius: 18, circularity: 0.96 },
          { x: 240, y: 230, radius: 18, circularity: 0.96 }
        ],
        chassisRects: [{ x: 200, y: 215, width: 90, height: 14, angle: 0 }],
        chassisCentroid: { x: 200, y: 215 },
        chassisPixels: 40,
        hasDrawnChassis: true
      }
    };
    world.loadFromScan(carPortalScan, sourceCanvas);
    dom.stepFrames(30);
    const carPos = world.getPrimaryDebugPosition();
    expect(warpCount).toBe(1);
    expect(carPos).not.toBeNull();
    expect(carPos!.x).toBeGreaterThan(560);

    world.destroy();
  });

  it('nét sàn vẽ run tay: Mực đứng đúng trên mép mực và chạy một mạch không kẹt', () => {
    setupDomStubs();
    const img = createWhitePaper(900, 600);
    const top = (x: number) => Math.round(400 + 5 * Math.sin(x / 23) + 3 * Math.sin(x / 9 + 1));
    for (let x = 30; x < 870; x++) drawRect(img, x, top(x), 1, 13, [24, 24, 27]);
    drawCircle(img, 90, 350, 16, [249, 115, 22]);

    const world = new InkPhysicsWorld(createMockCanvas(), { onWin: () => {}, onHazardHit: () => {} });
    world.setRunning(false);
    let clock = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const tick = world as unknown as { stepFixedPhysics(): void };
    const step = (n: number) => {
      for (let i = 0; i < n; i++) {
        clock += 1000 / 60;
        tick.stepFixedPhysics();
      }
    };

    world.loadFromScan(scanPaperImage(img, { rdpEpsilon: 2.4 }), createMockCanvas());
    world.respawnPlayer(true);
    clock += 2000;
    step(90);
    const rest = world.getPrimaryDebugPosition()!;
    // Bán kính 15: chân Mực cách mép mực không quá vài px, không lơ lửng, không lún
    expect(Math.abs(rest.y + 15 - top(Math.round(rest.x)))).toBeLessThan(4);

    world.setVirtualControl('right', true);
    step(60);
    expect(world.getPrimaryDebugPosition()!.x - rest.x).toBeGreaterThan(60);
    step(150);
    expect(world.getPrimaryDebugPosition()!.x).toBeGreaterThan(780);
    world.destroy();
    vi.restoreAllMocks();
  });
});
