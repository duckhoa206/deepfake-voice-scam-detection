# AI-Scam | Hackathon UTE

AI-Scam là dự án web thuộc nhánh Anti-Scam của [đề thi Hackathon UTE 2026](docs/%C4%91%E1%BB%81%20thi.pdf). Nhóm đang tìm chủ đề cụ thể. Bản thử nghiệm hiện có luồng kiểm tra ảnh hoặc video nghi giả mạo người thân để yêu cầu chuyển tiền.

Giao diện và API đã có luồng chọn tệp và kiểm tra chất lượng đầu vào. Với tệp vượt qua bước kiểm tra, API trả `model_unavailable` trong lúc nhóm thử và chọn mô hình.

## Phân công nhóm

| Thành viên | Phụ trách | Thư mục | Phạm vi |
| --- | --- | --- | --- |
| **Khoa** | Frontend | [`frontend/`](frontend/README.md) | Thiết kế và triển khai giao diện web bằng React + Vite, kết nối giao diện với API. |
| **Quân** | Backend | [`backend/`](backend/README.md) | Xây dựng API Python và tích hợp mô hình vào hệ thống. |
| **Hoàng** | Dataset | [`data/`](data/README.md) | Tìm nguồn, chuẩn bị và kiểm tra dữ liệu cho mô hình. |
| **Thạch** | Model và AI cốt lõi | [`models/`](models/README.md) | Lựa chọn, thử nghiệm và đánh giá mô hình AI. |

[Thư mục `docs/`](docs/README.md) lưu tài liệu dùng chung. [Hợp đồng API hiện tại](backend/api/README.md) ghi định dạng dữ liệu giữa frontend và backend của bản thử nghiệm.

## Chạy trên máy

Cần Node.js 22.12 trở lên, npm và Python 3.11 trở lên. Dùng hai terminal, mỗi terminal bắt đầu từ gốc repo.

### Terminal 1 · Backend

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python server.py
```

Backend mặc định chạy tại [127.0.0.1:8000](http://127.0.0.1:8000/api/health).

### Terminal 2 · Frontend

```bash
cd frontend
npm ci
npm run dev
```

Mở [127.0.0.1:5173](http://127.0.0.1:5173) hoặc địa chỉ Vite in ra. Chọn ảnh hoặc video, rồi bấm **Kiểm tra tệp**. Vite chuyển các request `/api` đến backend.

## Kiểm tra nhanh

- Từ gốc repo, kiểm tra API bằng `curl --fail http://127.0.0.1:8000/api/health`. Kết quả là `{"status": "ok"}`.
- Thử một ảnh có cạnh ngắn dưới 160 px để kiểm tra thông báo **Chưa đủ chất lượng để đánh giá**. Thử ảnh rõ hơn để kiểm tra trạng thái **Chưa thể đánh giá deepfake** trong lúc chưa tích hợp mô hình.
- Để kiểm tra lỗi kết nối, dừng backend và bấm lại **Kiểm tra tệp**. Giao diện báo **Không gửi được yêu cầu**.
- Trong `frontend`, chạy `npm run build` để tạo bản build tại `frontend/dist/`.
- Nếu cổng backend 8000 đang bận, chạy `.venv/bin/python server.py --port 8001` trong `backend` và `BACKEND_URL=http://127.0.0.1:8001 npm run dev` trong `frontend`.

## Triển khai trên Vercel

Hai project đang chạy trên Vercel.

| Project | Thư mục | Framework | Link |
| --- | --- | --- | --- |
| `ai-scam-ute-backend` | `backend/` | Other | [Python API health](https://ai-scam-ute-backend.vercel.app/api/health) |
| `ai-scam-ute` | `frontend/` | Vite | [Web AI-Scam](https://ai-scam-ute.vercel.app) |

Từ gốc repo, chạy các lệnh sau bằng tài khoản có quyền deploy vào hai project trên. Có thể chỉ deploy phần đã sửa.

```bash
npx vercel --cwd backend deploy --prod --project ai-scam-ute-backend --yes
BACKEND_URL=https://ai-scam-ute-backend.vercel.app npx vercel --cwd frontend deploy --prod --project ai-scam-ute --yes
```

Frontend đã có `BACKEND_URL` cho Production và Preview. Khi đổi địa chỉ backend, cập nhật biến đó trên Vercel và trong lệnh deploy frontend. [`frontend/vercel.mjs`](frontend/vercel.mjs) chuyển `/api/*` từ tên miền web sang backend. [Vercel CLI](https://vercel.com/docs/cli/deploy) · [Cấu hình Vercel](https://vercel.com/docs/project-configuration/vercel-ts)

Sau khi deploy, mở web bằng cửa sổ ẩn danh và thử chọn ảnh hoặc video. Để kiểm tra tuyến API qua frontend, chạy `curl --fail https://ai-scam-ute.vercel.app/api/health`. Kết quả mong đợi là `{"status": "ok"}`.

## Thử mô hình

Đã chạy EfficientNet-B7 ONNX của Sense qua ONNX Runtime CPU trên ba cặp video gốc và video hoán đổi khuôn mặt từ SWAN-DF. Mỗi clip lấy sáu khung hình rải đều, nén JPEG như luồng web, rồi đưa vào mô hình theo tiền xử lý của tác giả. Trọng số phát hành trả 1.000 giá trị cho mỗi khung hình, trong khi mã suy luận của tác giả xử lý đầu ra như một điểm nghi vấn duy nhất. Chưa có ánh xạ được xác nhận giữa 1.000 giá trị và nhãn deepfake, nên ứng viên này chưa được tích hợp. [Trọng số Sense](https://github.com/sense-opensource/sense-deepfake-detector/releases/tag/v1.0.0) · [Mã suy luận Sense](https://github.com/sense-opensource/sense-deepfake-detector/blob/main/app.py) · [Mẫu SWAN-DF](https://swan-df.github.io/#swandf)

## Chuẩn bị demo

- Thử mô hình trên clip thật, clip deepfake đã biết nhãn và clip chất lượng thấp. Ưu tiên clip giống tình huống người thân nhờ chuyển tiền, có quyền sử dụng trong buổi thi.
- Quay demo theo luồng chọn clip, xem kết quả và gọi lại theo số quen thuộc để xác minh.
- Chuẩn bị link web, repo kèm README và video demo ngắn. Đối chiếu các đầu mục này với hướng dẫn nộp chính thức của BTC.
