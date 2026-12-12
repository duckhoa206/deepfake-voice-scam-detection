# Hướng dẫn làm việc trong repo

- Frontend React + Vite nằm trong `frontend/`. Backend Python nằm trong `backend/`.
- Dùng lệnh trong [README.md](README.md) để chạy và kiểm tra dự án.
- Xem [bảng phân công](README.md#phân-công-nhóm) để biết người phụ trách frontend, backend, dataset và mô hình.

## Cách Codex làm việc trong repo

Codex có thể dùng subagent trong phiên làm việc với Khoa khi có đầu việc độc lập, chẳng hạn đối chiếu một bài báo hoặc kiểm tra hợp đồng API. Chọn phạm vi theo yêu cầu cụ thể của phiên. Trách nhiệm phát triển và bàn giao từng phần thuộc về thành viên ghi trong bảng phân công nhóm.

- Khi đổi API, cập nhật [hợp đồng API](backend/api/README.md) với ví dụ đầu vào hợp lệ, phản hồi thành công và trường hợp lỗi. Kiểm tra cả nơi gửi lẫn nơi nhận.
- Luồng MVP dùng webcam thật hoặc camera ảo trên trình duyệt. Khi kiểm tra, phân biệt kết quả suy luận, hình ảnh chưa đủ chất lượng và mô hình chưa sẵn sàng.
- Sau khi sửa, chạy kiểm tra ở phần bị ảnh hưởng và thử luồng tích hợp. Ghi rõ lệnh, kết quả, điều kiện kiểm thử và phần cần người dùng thử trên thiết bị thật.
- Giữ đường dẫn `/api` nhất quán giữa proxy Vite ở local và rewrite trên Vercel. Khi được yêu cầu deploy, kiểm tra lại luồng chính từ URL đã triển khai.
- Extension Meet dùng trực tiếp backend Python tại `http://127.0.0.1:8000` ở chế độ Local. Khi sửa kết nối, kiểm tra `/api/health` và gửi mẫu âm thanh từ luồng extension. Cổng Vite chỉ phục vụ web.
- Khi chỉnh UI, dùng skill `unslop` để rà bố cục, chữ và hình ảnh; áp dụng `gsap-react` cho chuyển động trong React. Kiểm tra giao diện bằng Playwright CLI trên desktop và điện thoại, chụp các mốc cuộn khi thay đổi hiệu ứng.
