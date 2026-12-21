# InkAlive v6 — Paper-to-Physics Computer Vision Game Studio

Biến bản vẽ trên giấy A4 (hoặc vẽ trực tiếp trên màn hình) thành màn chơi vật lý 2D ngay trên trình duyệt — **100% offline PWA, Zero-Dependency Computer Vision (Web Worker), WebAudio, Level Codec v3, Ghost Challenge & QR Code ISO/IEC 18004** chỉ phụ thuộc duy nhất `matter-js`.

> **Chơi trực tiếp (HTTPS — hỗ trợ Camera điện thoại & cài đặt PWA Offline):**
> **https://thanhlampro1012.github.io/InkAlive/**
> *(Trên điện thoại: mở link → nhấn "Thêm vào màn hình chính" để dùng cả khi không có mạng!)*

## Quy ước 9 màu mực v6 (bút lông / bút bi màu / bút dạ quang trên giấy A4 trắng)
- **Đen:** Tường cứng, cầu dốc, mặt sàn — khung xe Draw & Weld, thanh Bập Bênh hoặc Cửa Xoay
- **Xanh dương:** Bệ lò xo bật nảy mạnh (pha theo pháp tuyến va chạm 360°)
- **Cyan (Xanh ngọc):** Đường trượt tăng tốc **Turbo** ma sát siêu thấp kèm lực đẩy tiếp tuyến
- **Đỏ:** Bẫy gai (chạm vào nổ & hồi sinh)
- **Cam:** Điểm xuất phát của viên bi
- **Vàng (hoặc bút dạ quang vàng):** **Sao Vàng thu thập** (tối đa 8 sao/màn, nạp +25% Nitro!)
- **Xanh lá:** Vùng đích chiến thắng
- **Tím:** **2 hình tròn tím** + khung đen = Xe ghép tự chạy (**Draw & Weld**); **1 hình tròn tím ở giữa thanh đen** = **Bập Bênh**; **1 hình tròn tím lệch đầu thanh đen** = **Cửa Xoay / Con Lắc / Cầu Sập bản lề**
- **Hồng (`#ec4899`):** **Cổng dịch chuyển (Paper Portal Pair)** — vẽ theo cặp 2 chấm Hồng (tối đa 4 cổng / 2 cặp A & B) để dịch chuyển tức thì xuyên tường cho cả Viên bi và Xe ghép!

## Điểm mới nổi bật trong InkAlive v6
- **Kiến trúc Production Hardening (Hướng B):**
  - **Web Worker CV Pipeline (`src/vision/cvWorker.ts`, `cvWorkerClient.ts`):** Đưa toàn bộ quét CV & bám 4 góc Camera Live-AR ra khỏi main thread kèm transferable ArrayBuffer 0-copy và cơ chế latest-wins (`scanEpoch` chống race condition).
  - **Modular Architecture:** Tách gọn monolith thành `src/app/` (`brushes`, `cameraController`, `campaignController`, `libraryController`), `src/game/` (`physicsTypes`, `vehicleBuilder`, `physicsRenderer`, `physicsWorld`, `soundEngine`, `vaultStore`), `src/vision/`, và `src/share/`.
  - **54/54 kiểm thử tự động (12 test files):** Bao phủ CV 9 màu, Homography 3×3, Draw & Weld 4 chấm tím, Portal/Hinge physics, Codec v3, Ghost Challenge Codec, `CvWorkerClient`, X-Ray 9 màu & tờ in A4 sạch nhiễu.
- **Gameplay v6 (Hướng C):**
  - **Cổng dịch chuyển Hồng (Portal Pair A/B)** hoạt động mượt cho cả Ball & Compound Vehicle (dịch chuyển đồng bộ khung + 2 bánh + `resolvePlayerOverlap` + cooldown 450ms).
  - **Cửa Xoay / Con Lắc / Cầu Sập (`ink:hinge`)** tách trực tiếp bằng tỉ lệ lệch tâm PCA (`pivotOffsetRatio >= 0.42`) — không cần thêm màu mực mới.
  - **Chiến dịch 12 màn (3 Chapter) & Huy chương Vàng/Bạc/Đồng:** Theo dõi tổng thời gian & sao trên cả 12 màn (tự khóa sửa/thả bi để bảo toàn tính công bằng kỷ lục).
  - **Đua Ghost Challenge (`G1_`):** Nén quỹ đạo Ghost < 820 ký tự, chia sẻ trực tiếp qua link `#level=...&ghost=...`, hiển thị **Live Ghost Delta HUD** và nút bật/tắt Ghost song song.
- **Studio Pro & Chia sẻ Offline:** 9 màu mực (3×3 desktop, 9 nút gọn mobile 360px), 7 Quick Stamps (`+ Xe`, `+ Bập bênh`, `+ Cửa xoay`, `+ Cổng`, `+ Turbo`, `+ Lò xo`, `+ ★`), Lưới Snap 20px, Kính lúp 2.5×, Camera Auto-Shutter 0.8s, X-Ray 1-chạm, Theater Mode (`F`), Codec v3 (tương thích ngược v1/v2), Visual InkVault JSON/Undo và xuất tờ in A4 9 màu (1800×1200 PNG).

## Chạy nhanh & Kiểm thử
```powershell
npm.cmd install
npm.cmd run dev
npm.cmd test
npm.cmd run build
```

Xem chi tiết kiến trúc kỹ thuật tại [`docs/PRD_AND_ARCHITECTURE.md`](docs/PRD_AND_ARCHITECTURE.md).
