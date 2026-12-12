# Hướng dẫn làm việc trong repo

- Frontend React + Vite nằm trong `frontend/`. Backend Python nằm trong `backend/`.
- Dùng lệnh trong [README.md](README.md) để chạy và kiểm tra dự án.
- Xem [bảng phân công](README.md#phân-công-nhóm) để biết người phụ trách frontend, backend, dataset và mô hình.

## Phân vai khi đề yêu cầu xây dựng và deploy một sản phẩm

Agent chính đọc yêu cầu và chốt luồng demo với người phụ trách. Trước khi giao việc song song, thống nhất endpoint, ví dụ request, phản hồi thành công và phản hồi lỗi.

| Vai trò | Phạm vi sửa | Việc cần bàn giao |
| --- | --- | --- |
| Subagent 1 · Backend | `backend/` | Xử lý logic, dữ liệu và API theo hợp đồng đã chốt. Kiểm tra một đầu vào hợp lệ và một trường hợp lỗi. |
| Subagent 2 · Frontend | `frontend/` | Dựng luồng nhập liệu, gửi yêu cầu và hiển thị kết quả hoặc lỗi. Dùng dữ liệu mẫu theo hợp đồng khi chờ API. |

Mỗi subagent ghi lại tệp đã sửa, lệnh kiểm tra, kết quả và vấn đề còn vướng. Nếu cần đổi hợp đồng API hoặc sửa ngoài phạm vi, báo agent chính để phối hợp. Agent chính kiểm tra diff, nối frontend với API thật và chạy luồng demo từ đầu đến cuối.

Agent chính điều phối thay đổi cấu hình deploy. Giữ cách gọi `/api` nhất quán giữa proxy Vite ở local và rewrite trên Vercel. Khi có link deploy thử, kiểm tra luồng chính từ chính link đó trước khi chốt bản nộp.
