# Frontend

**Phụ trách** Khoa. Trao đổi với Quân về hợp đồng API và luồng kiểm tra đầu cuối. [Bảng phân công](../README.md#phân-công-nhóm) · [Hợp đồng API](../backend/api/README.md)

Giao diện dùng React và Vite. Mã giao diện nằm trong [`src/`](src/README.md).

Từ thư mục `frontend/`, chạy các lệnh sau.

```bash
npm ci
npm run dev
```

Khởi động [backend Python](../backend/README.md), mở địa chỉ Vite, chọn ảnh hoặc video và bấm **Kiểm tra tệp**. [`vite.config.js`](vite.config.js) chuyển yêu cầu `/api` khi chạy local, còn [`vercel.mjs`](vercel.mjs) làm việc đó khi deploy.

Chạy `npm run build` để kiểm tra bản build. Xem [README gốc](../README.md) để cấu hình Vercel.
