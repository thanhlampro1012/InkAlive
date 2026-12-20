# PRD & Kiến trúc Kỹ thuật — InkAlive v6

## 1. Giá trị cốt lõi
Kết hợp trực tiếp **Computer Vision chạy hoàn toàn trên trình duyệt (Web Worker)** và **2D Physics Game (Matter.js 120Hz)**: người chơi vẽ đường đua, mê cung, bẫy, lò xo, **cổng dịch chuyển Hồng**, **cửa xoay/bập bênh Tím** hoặc **xe 2 bánh tự chế** trên giấy A4 thật, đưa trước camera (kể cả góc nghiêng) và chơi ngay — thậm chí đặt thêm bút/thước thật làm cầu tạm trong lúc chơi!

## 2. Kiến trúc Module v6
```text
src/
├── app/
│   ├── brushes.ts             # 9 màu mực, 7 Quick Stamps, công cụ hình học, calibration hue
│   ├── cameraController.ts    # Camera getUserMedia, Live Quad Preview (Worker), Auto-Shutter, Loupe 2.5×
│   ├── campaignController.ts  # Chiến dịch 12 màn (3 Chapter, Huy chương) & Ghost Challenge
│   └── libraryController.ts   # Danh sách 12 màn + Visual InkVault (thumbnail, JSON, Undo)
├── game/
│   ├── physicsTypes.ts        # Kiểu dữ liệu & hằng số vật lý dùng chung
│   ├── vehicleBuilder.ts      # Dựng collider tĩnh, bập bênh/cửa xoay, xe ghép & tách giao cắt
│   ├── physicsRenderer.ts     # Render Canvas 2D (Portal xoáy, Hinge, Ghost VS, Speedrun/Campaign HUD)
│   ├── physicsWorld.ts        # Vòng lặp Matter.js 120Hz (2 substep), Portal warp, Turbo, Nitro, Flip
│   ├── soundEngine.ts         # WebAudio synth 0-dependency (thêm Portal Warp & Campaign Fanfare)
│   └── vaultStore.ts          # localStorage (InkVault, Draft, Calibration, CampaignRecord, Ghost tuple)
├── share/
│   ├── levelCodec.ts          # Level Codec v3 (tương thích ngược v1/v2, Portals + Hinge bit 0x80)
│   ├── ghostCodec.ts          # Ghost Challenge Codec `G1_` (4B/frame + CRC-16)
│   ├── qrCode.ts              # Offline QR Code ISO/IEC 18004 (v1–v30)
│   └── printableSheet.ts      # Xuất tờ A4 trắng sạch nhiễu 9 màu & Thẻ QR PNG
├── ui/
│   ├── drawingHistory.ts      # Stack Undo/Redo
│   └── icons.ts               # Inline SVG icons
└── vision/
    ├── homography.ts          # Otsu 2-pass -> Convex Hull -> Quad -> DLT Homography 3×3
    ├── inkPipeline.ts         # Area Pooling + nền 2D + 9 màu HSV + Marching Squares + Portals BFS
    ├── vehicleDetector.ts     # Draw & Weld (2 bánh tím) + Bập bênh / Cửa xoay PCA (1 chấm tím)
    ├── xrayRenderer.ts        # Lớp phủ X-Ray 9 màu + khung xe + bập bênh/cửa xoay
    ├── liveArController.ts    # Gain+Offset + Pearson r >= 0.72 chống bàn tay đứng yên
    ├── cvWorker.ts            # Dedicated Web Worker (scan / detectQuad / warp)
    ├── cvWorkerClient.ts      # Client 0-copy transferable + latest-wins tag + Node sync fallback
    └── sampleSheets.ts        # 12 màn World Tour (3 Chapter)
```

## 3. Pipeline xử lý ảnh (Zero-Dependency TypeScript CV + Web Worker)
```text
Ảnh giấy A4 (Camera / Upload / Giấy ảo / URL chia sẻ)
        │
        ▼
[0] Web Worker (src/vision/cvWorker.ts)
    Otsu 2-pass -> Morphological Closing -> Andrew's Convex Hull
    -> Homography 3×3 (DLT + Gaussian Pivoting) -> Bilinear Perspective Warp
        │
        ▼
[1] Downsample kép (Dark/Chroma Pooling + Bright Pooling) + Ước lượng nền 2D (64-bin histogram)
        │
        ▼
[2] Phân loại 9 màu mực HSV cân bằng trắng + Hồ sơ hiệu chuẩn 1-chạm X-Ray
    (Đen=wall/chassis/bar, Đỏ=hazard, Cam=spawn, Vàng=star, Xanh lá=goal,
     Cyan=turbo, Xanh dương=bounce, Tím=wheel/pivot, Hồng=portal)
        │
        ▼
[3] Draw & Weld + Bập bênh / Cửa xoay PCA (src/vision/vehicleDetector.ts)
    - 2 chấm tím = Xe ghép (loại trừ chốt đơn lẻ bằng `isStandaloneSeesawPivot`)
    - 1 chấm tím giữa = Bập bênh (`seesaw`); lệch tâm >= 0.42 = Cửa xoay/Cầu sập (`hinge`)
        │
        ▼
[4] Marching Squares + RDP + Multi-zone BFS (Sao Vàng & Cặp Cổng Hồng A/B)
        │
        ▼
[5] Nạp vào Matter.js 120Hz (src/game/physicsWorld.ts)
    - Codec v3 (`version=3`, bit `0x40` Portals, bit `0x80` Hinge) tương thích ngược v1/v2
    - Ghost Challenge Codec `G1_` (4 byte/frame + CRC-16) nhét trực tiếp vào URL hash
```

## 4. Lộ trình đã hoàn thành (v2 → v6)
- **v2–v3:** Homography 3×3, Draw & Weld xe 2 bánh, Live-AR 1s hot-swap, Level Codec v1.
- **v4:** Offline QR ISO/IEC 18004 (v1–v30), Tờ in A4 sạch nhiễu, InkVault + Auto-Save Draft, Ghost Replay 15Hz, X-Ray CV Inspector, Kính lúp 2.5×, Dock mobile.
- **v5:** 8 màu mực (Sao Vàng + Turbo Cyan), Bập bênh 1 chấm tím, Nitro Flip, Slow-Mo Finish, Codec v2, Visual InkVault JSON/Undo, 8 màn 2 Chapter, Camera Auto-Shutter, Hiệu chuẩn 1-chạm, Theater Mode (`F`).
- **v6:** Web Worker CV Pipeline + Modular Refactor (`src/app/`, `src/game/`), Màu thứ 9 **Cổng dịch chuyển Hồng (Portal Pair A/B)**, **Cửa xoay / Con lắc Tím lệch tâm (`hinge`)**, **Codec v3**, **Chiến dịch 12 màn (3 Chapter) + Huy chương**, **Ghost Challenge `G1_` + Live Ghost Delta HUD**, 54/54 tests PASS & Public GitHub Repo.
