# InkAlive

Vẽ một con khủng long. Rồi trèo lên lưng nó mà chạy.

![Khủng long vẽ tay, nhân vật Mực đang chạy trên lưng nó](public/og-card.png)

**Chơi ngay:** https://thanhlampro1012.github.io/InkAlive/

Bạn vẽ trên màn hình, hoặc vẽ lên giấy thật rồi chụp lại. Bấm **Cho chạy** thì chính nét bút đó sống dậy: chấm cam mở mắt, chiếc xe bạn vẽ lăn bánh, thanh đen có chấm tím thành bập bênh.

## Chín cây bút

| Bút | Thành gì |
| --- | --- |
| Đen | Mặt đất, tường, khung xe |
| Xanh dương | Lò xo, chạm vào là nảy lên |
| Xanh ngọc | Đường tăng tốc |
| Đỏ | Gai, chạm vào là làm lại |
| Cam | Mực, nhân vật của bạn |
| Vàng | Sao để nhặt |
| Xanh lá | Đích |
| Tím | Hai chấm với khung đen là xe. Một chấm trên thanh đen là trục xoay |
| Hồng | Hai chấm là một cặp cổng: vào bên này, ra bên kia |

## Chơi thế nào

- **A, D** hoặc mũi tên để chạy, **Space** để nhảy. Nhấn nhẹ nhảy thấp, giữ lâu nhảy cao, trên không nhảy thêm được một lần.
- Lái xe thì giữ **Shift** để phóng. Nhào lộn trên không sẽ đầy lại bình.
- **R** làm lại, **F** phóng to tờ giấy, **M** tắt tiếng, **Esc** quay về vẽ tiếp.
- Trên điện thoại có nút bấm ngay dưới tờ giấy.

Tới đích bạn được chấm điểm như bài kiểm tra, kèm lời phê của cô giáo.

## Làm được gì nữa

- **Vẽ trong lúc chạy.** Đang rơi thì vẽ vội một cây cầu, nó đỡ bạn thật.
- **Chơi trên giấy thật.** Bật camera rồi đặt thêm cây bút, cái thước lên giấy để làm cầu.
- **Quay lại thành phim** để gửi cho người khác xem.
- **Gửi bản vẽ** bằng link hoặc mã QR, không cần tài khoản. Bạn cũng có thể gửi kèm kỷ lục của mình để thách đấu.
- **In tờ giấy mẫu** khổ A4 để vẽ tay.
- Mất mạng vẫn chơi được sau lần mở đầu tiên.

Ảnh và bản vẽ chỉ nằm trên máy bạn. InkAlive không có máy chủ.

## Chạy trên máy mình

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd test
npm.cmd run build
```

Viết bằng TypeScript và Vite, phần vật lý dùng [Matter.js](https://brm.io/matter-js/). Phần đọc nét vẽ, nắn phẳng ảnh và tạo mã QR là mã tự viết trong thư mục `src/`. Cách hoạt động bên trong ghi ở [docs/PRD_AND_ARCHITECTURE.md](docs/PRD_AND_ARCHITECTURE.md).

Phông chữ: Patrick Hand và Playwrite Việt Nam, giấy phép SIL OFL 1.1.
