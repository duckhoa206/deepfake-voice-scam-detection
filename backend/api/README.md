# API

[`health.py`](health.py) xử lý `GET /api/health` và trả `{"status":"ok"}`. [`analyze.py`](analyze.py) xử lý `POST /api/analyze` trên Vercel và thông qua [server local](../server.py).

## `POST /api/analyze`

Gửi JSON với `media_type` là `image` hoặc `video` và `frames` là mảng JPEG mã hóa base64, bỏ tiền tố `data:`. Gửi một ảnh hoặc tối đa sáu khung hình video, mỗi khung hình có cạnh dài tối đa 768 px. Giới hạn request là 4 MiB. Ví dụ dưới đây rút gọn phần dữ liệu base64.

```json
{"media_type":"image","frames":["<JPEG base64>"]}
```

| HTTP | Phản hồi | Khi nào xảy ra |
| --- | --- | --- |
| `200` | `{"status":"insufficient_quality"}` | Ảnh hoặc video có quá ít khung hình đủ độ phân giải và có chênh lệch độ sáng |
| `503` | `{"status":"model_unavailable"}` | Tệp qua bước kiểm tra đầu vào, mô hình chưa được kết nối |
| `400` hoặc `415` | `{"status":"invalid_media"}` | JSON, định dạng hoặc nội dung khung hình sai |
| `413` | `{"status":"payload_too_large"}` | Request vượt giới hạn |

Khi tích hợp mô hình, giao diện hỗ trợ phản hồi `200` dạng `{"status":"analyzed","risk":"high"}` với `risk` là `high`, `uncertain` hoặc `low`. Backend chỉ trả các giá trị này khi có kết quả phân tích.

Xem [hướng dẫn backend](../README.md) để chạy thử API hiện tại.
