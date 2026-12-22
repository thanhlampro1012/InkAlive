# InkAlive hoạt động thế nào

Tài liệu cho người muốn sửa mã. Cách chơi nằm ở [README](../README.md).

## Ý tưởng

Thứ chạy trên màn hình phải là chính nét bút của người vẽ. Vì vậy game không thay hình vẽ bằng hình khác: nó cắt nét mực ra khỏi tờ giấy rồi cho từng mảnh cử động.

Ba quy tắc rút ra từ đó:

1. Không có bảng điều khiển đè lên giấy. Thời gian, sao, kỷ lục là chữ viết tay bên lề.
2. Mọi màn mẫu phải là một bức tranh có thật (con cá voi, cái nhà, con rồng), không phải bãi thử vật lý.
3. Dạng điểm số là phiếu chấm bài có lời phê, vì đó là thứ ai từng đi học cũng có cảm xúc.

## Từ tờ giấy thành màn chơi

```text
Ảnh chụp / nét vẽ / link chia sẻ
   │
   ├─ homography.ts       tìm bốn góc tờ giấy, nắn phẳng
   ├─ inkPipeline.ts      ước lượng màu giấy, chia chín màu mực, dò đường viền
   ├─ vehicleDetector.ts  hai chấm tím + khung đen = xe; một chấm tím trên thanh = trục xoay
   │      (ba bước trên chạy trong Web Worker: cvWorker.ts, cvWorkerClient.ts)
   │
   ├─ physicsWorld.ts     dựng vật thể Matter.js, chạy 120 bước mỗi giây
   └─ inkScene.ts         tách giấy và mực, cắt xe, bánh, sao, Mực thành mảnh riêng
          │
          └─ physicsRenderer.ts   đặt các mảnh đúng chỗ, vẽ mặt Mực và ghi chú bên lề
```

`inkScene.ts` đáng đọc trước tiên. `splitInk` đoán màu giấy theo từng ô 30 px để ảnh có bóng đổ vẫn tách đúng, `softenEdges` trả lại màu thật cho mép nét, `cutInk` lấy một mảnh ra khỏi lớp đứng yên, `findSeat` tìm ô cửa sổ của chiếc xe để Mực ngồi vào.

## Thư mục

| Thư mục | Việc |
| --- | --- |
| `src/main.ts` | Nối giao diện với phần còn lại |
| `src/app/` | Bút, camera, nắn góc giấy, sổ tay, chấm điểm (`gradeSheet.ts`), quay phim (`clipRecorder.ts`) |
| `src/game/` | Vật lý, vẽ cảnh, âm thanh, lưu trữ trên máy |
| `src/vision/` | Đọc nét vẽ, mười hai trang mẫu (`sampleSheets.ts`) |
| `src/share/` | Nén màn chơi vào link, mã QR, ảnh chia sẻ, tờ in |

## Dữ liệu

- Tất cả nằm trong `localStorage` của trình duyệt: bản nháp, bản đã lưu, kỷ lục, điểm cao nhất (`inkalive:scores:v1`).
- Link chia sẻ chứa toàn bộ màn chơi sau dấu `#level=`. Định dạng hiện tại là bản 3 và vẫn đọc được bản 1, 2.
- Link thách đấu có thêm `&ghost=`: đường chạy đã nén, mỗi khung 4 byte, kèm mã kiểm tra.
- Đổi định dạng thì phải tăng số phiên bản trong `levelCodec.ts` và giữ phần đọc bản cũ, vì link người ta đã gửi đi không sửa lại được.

## Khi thêm hoặc sửa trang mẫu

Nét trang trí dùng màu chì `#dad7cd`, máy đọc bỏ qua màu này. Sau khi sửa, hãy chơi thử tới đích và ăn đủ sao; trang nào cũng phải thắng được mà không chạm gai.

## Kiểm thử

`npm.cmd test` chạy phần không cần trình duyệt: đọc màu, nắn ảnh, xe, vật lý, link, mã QR, cắt mực, chấm điểm. Giao diện và quay phim cần mở trình duyệt để thử.
