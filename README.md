# AI-Scam | Hackathon UTE

AI-Scam là dự án web thuộc nhánh Anti-Scam của [đề thi Hackathon UTE 2026](docs/%C4%91%E1%BB%81%20thi.pdf).

## MVP

Web phân tích luồng video trực tiếp và hiển thị cảnh báo nghi vấn deepfake ngay trong phiên. Khi hình ảnh chưa đủ chất lượng để đánh giá, web thông báo cho người dùng. Trong tình huống nghi giả mạo người thân để yêu cầu chuyển tiền, cảnh báo hướng dẫn người dùng gọi lại theo số quen thuộc để xác minh.

Nhóm sẽ kiểm thử trực tiếp với người tham gia và thiết bị thật, gồm một phiên có hình ảnh thật và một phiên mô phỏng giả mạo. Nguồn video trực tiếp và cách kết nối với web sẽ được nhóm chốt sau.

**Hiện trạng** Bản đang chạy trên Vercel là nguyên mẫu kiểm tra tệp. API kiểm tra chất lượng đầu vào và trả `model_unavailable` với tệp đủ chất lượng. Phân tích video trực tiếp thuộc MVP đang xây dựng.

## Phân công nhóm

| Thành viên | Phụ trách | Thư mục | Phạm vi |
| --- | --- | --- | --- |
| **Khoa** | Frontend | [`frontend/`](frontend/README.md) | Thiết kế và triển khai giao diện web bằng React + Vite, kết nối giao diện với API. |
| **Quân** | Backend | [`backend/`](backend/README.md) | Xây dựng API Python và tích hợp mô hình vào hệ thống. |
| **Hoàng** | Dataset | [`data/`](data/README.md) | Tìm nguồn, chuẩn bị và kiểm tra dữ liệu cho mô hình. |
| **Thạch** | Model và AI cốt lõi | [`models/`](models/README.md) | Lựa chọn, thử nghiệm và đánh giá mô hình AI. |

[Thư mục `docs/`](docs/README.md) lưu tài liệu dùng chung. [Hợp đồng API hiện tại](backend/api/README.md) ghi định dạng dữ liệu giữa frontend và backend của bản thử nghiệm.

## Chạy nguyên mẫu hiện tại trên máy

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

Trong project `ai-scam-ute`, chọn **Root Directory** là `frontend` và **Production Branch** là `main`. [`frontend/vercel.mjs`](frontend/vercel.mjs) cấu hình Vite, `npm ci`, `npm run build` và thư mục đầu ra `dist`. Cấu hình này tắt tự deploy từ Git cho `frontend` và `main` để nhóm chủ động phát hành. [Cấu hình Git trên Vercel](https://vercel.com/docs/project-configuration/git-configuration)

Đặt `BACKEND_URL` trong **Environment Variables** cho môi trường cần deploy. Giá trị là HTTPS origin của backend, ví dụ `https://api.example.com`. Vercel chuyển `/api/*` sang cùng đường dẫn trên backend. Để phân tích thật, dùng backend đã nạp checkpoint theo [hướng dẫn backend CPU](backend/api/README.md#chạy-và-triển-khai-cpu). Endpoint `/api/health` của [backend Vercel hiện có](https://ai-scam-ute-backend.vercel.app/api/health) xác nhận máy chủ phản hồi. Kiểm tra thêm `POST /api/analyze` với một mẫu hợp lệ để xác nhận suy luận.

Khi sẵn sàng, vào **Deployments → Create Deployment** và chọn commit trên `main`. Nếu deploy bằng CLI từ checkout `main`, chạy `npx vercel --cwd frontend deploy --prod` và chọn đúng project `ai-scam-ute` nếu CLI hỏi. [Tạo deployment từ Git ref](https://vercel.com/docs/git#creating-a-deployment-from-a-git-reference) · [Vercel CLI](https://vercel.com/docs/cli/deploy)

Sau khi deploy, mở [web AI-Scam](https://ai-scam-ute.vercel.app), kiểm tra `/api/health` trên tên miền web rồi thử tải một tệp hoặc bật mic để xác nhận tuyến phân tích.

## Kết quả thử mô hình trên clip mẫu

Đã chạy EfficientNet-B7 ONNX của Sense qua ONNX Runtime CPU trên ba cặp video gốc và video hoán đổi khuôn mặt từ SWAN-DF. Mỗi clip lấy sáu khung hình rải đều, nén JPEG như luồng web, rồi đưa vào mô hình theo tiền xử lý của tác giả. Trọng số phát hành trả 1.000 giá trị cho mỗi khung hình, trong khi mã suy luận của tác giả xử lý đầu ra như một điểm nghi vấn duy nhất. Chưa có ánh xạ được xác nhận giữa 1.000 giá trị và nhãn deepfake, nên ứng viên này chưa được tích hợp. [Trọng số Sense](https://github.com/sense-opensource/sense-deepfake-detector/releases/tag/v1.0.0) · [Mã suy luận Sense](https://github.com/sense-opensource/sense-deepfake-detector/blob/main/app.py) · [Mẫu SWAN-DF](https://swan-df.github.io/#swandf)

## Kiểm thử và demo MVP

- Kiểm thử trên luồng video đang chạy của phiên thật và phiên mô phỏng deepfake. Kiểm tra cả trường hợp hình ảnh chưa đủ chất lượng.
- Quay demo theo luồng bắt đầu phiên kiểm tra, xem cảnh báo khi video đang chạy và gọi lại theo số quen thuộc để xác minh.
- Chuẩn bị link web, repo kèm README và video demo ngắn. Đối chiếu các đầu mục này với hướng dẫn nộp chính thức của BTC.
