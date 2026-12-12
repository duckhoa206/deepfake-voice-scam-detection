# Frontend

**Phụ trách** Khoa. Trao đổi với Quân về hợp đồng API và luồng kiểm tra đầu cuối. [Bảng phân công](../README.md#phân-công-nhóm) · [Hợp đồng API](../backend/api/README.md)

Giao diện dùng React và Vite. Mã giao diện nằm trong [`src/`](src/README.md).

Từ thư mục `frontend/`, chạy các lệnh sau.

```bash
npm ci
npm run dev
```

Mở địa chỉ Vite để vào thẳng **Kiểm tra trong cuộc gọi**. Mic và camera đều tắt khi mở trang. Bật riêng từng thiết bị rồi cấp quyền khi trình duyệt hỏi. **Tùy chọn kiểm tra** mở sẵn bên cạnh khung xem trước trên máy tính và nằm bên dưới trên điện thoại. Tại đây bạn có thể chọn camera thật, camera ảo hoặc **Chạy demo không cần thiết bị** với kịch bản âm thanh hay video. Bấm **Dừng kiểm tra** để tắt hai thiết bị hoặc dừng demo. Trình duyệt yêu cầu HTTPS hoặc localhost để truy cập mic và camera.

Hình camera chỉ hiển thị trên thiết bị. Nhánh này chưa phân tích video trực tiếp. Khi bật mic, trình duyệt gửi lần lượt các đoạn khoảng 5 giây tới `/api/analyze`. Trang không lưu hay phát lại bản ghi. Nguồn thu là đầu vào mic của thiết bị. Trang không thu trực tiếp âm thanh hệ thống hoặc tiếng của người bên kia cuộc gọi.

Cảnh báo âm thanh xuất hiện khi máy chủ trả mức nghi vấn cao. Backend nhận WAV PCM16 từ mic và cần checkpoint cục bộ để phân tích. Nếu máy chủ báo mô hình chưa sẵn sàng, giao diện báo lý do và tắt mic. Có thể xem trước cảnh báo qua chế độ mô phỏng. [Hợp đồng API và hướng dẫn chuẩn bị checkpoint](../backend/api/README.md)

Mã kiểm tra tệp được lưu riêng trong [`UploadAnalysis.jsx`](src/UploadAnalysis.jsx) để dùng lại. [`vite.config.js`](vite.config.js) chuyển yêu cầu `/api` tới [backend Python](../backend/README.md) khi chạy local, còn [`vercel.mjs`](vercel.mjs) làm việc đó khi deploy.

Chạy `npm run build` để kiểm tra bản build. Xem [README gốc](../README.md) để cấu hình Vercel.
