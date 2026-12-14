# CallGuard – Anti-Scam: Phát hiện dấu hiệu deepfake và lời thoại lừa đảo trong cuộc gọi

CallGuard là dự án web thuộc nhánh Anti-Scam của [đề thi Hackathon UTE 2026](docs/%C4%91%E1%BB%81%20thi.pdf).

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
.venv/bin/python ../models/provision_checkpoints.py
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

Cấu hình mặc định nhóm chọn là **Xception + YuNet, padding 0%, camera lấy một khung mỗi 500 ms**. Camera dùng điểm trực tiếp từng khung và ba mức baseline 0,40 / 0,70. [Hướng dẫn chạy thử Xception + YuNet](backend/api/README.md#chạy-thử-xception--yunet)

## Thử bảo vệ cuộc gọi Meet

Xem [cách cài tiện ích Chrome và chạy demo Meet](extension/README.md).

## Kiểm tra nhanh

- Từ gốc repo, kiểm tra API bằng `curl --fail http://127.0.0.1:8000/api/health`. Kết quả là `{"status": "ok"}`.
- Thử một ảnh có cạnh ngắn dưới 160 px để kiểm tra thông báo **Chưa đủ chất lượng để đánh giá**. Thử ảnh rõ hơn để kiểm tra trạng thái **Chưa thể đánh giá deepfake** trong lúc chưa tích hợp mô hình.
- Để kiểm tra lỗi kết nối, dừng backend và bấm lại **Kiểm tra tệp**. Giao diện báo **Không gửi được yêu cầu**.
- Trong `frontend`, chạy `npm run build` để tạo bản build tại `frontend/dist/`.
- Nếu cổng backend 8000 đang bận, chạy `.venv/bin/python server.py --port 8001` trong `backend` và `BACKEND_URL=http://127.0.0.1:8001 npm run dev` trong `frontend`.

## Triển khai trên Vercel

Đặt **Root Directory** của project Vercel là gốc repo và **Production Branch** là `main`. [`vercel.json`](vercel.json) định nghĩa hai service. `frontend` build Vite từ `frontend/`. `backend` dùng [Dockerfile](Dockerfile) ở gốc repo để đưa cả mã Python và tài nguyên mô hình vào cùng container. Đặt biến `PORT=8000` trên Vercel để khớp cổng HTTP của container.

Trình duyệt gọi `/api/analyze` trên cùng tên miền. Vercel chuyển `/api/*` trực tiếp vào `backend`; các đường dẫn khác vào `frontend`. Các mô hình được nạp trong tiến trình Python. Hai service không gọi nhau qua URL nội bộ, nên cấu hình không khai báo binding. `BACKEND_URL` chỉ dùng khi chạy Vite riêng qua [proxy local](frontend/vite.config.js).

Chạy `npx vercel@latest dev --local` ở gốc repo để thử routing hai service. Docker daemon phải đang chạy. Cấu hình cho phép Vercel tự deploy từ `main` và tắt tự deploy từ `frontend`. Kiểm tra **Settings → Environments → Production** đang theo dõi `main`. [Vercel Services](https://vercel.com/docs/services)

Dockerfile tải và xác minh checkpoint khi build từ Git theo [hướng dẫn backend CPU](backend/api/README.md#chạy-và-triển-khai-cpu). Sau khi deploy, kiểm tra `GET /api/health` trên tên miền production rồi thử tải một ảnh rõ nét và một đoạn âm thanh có lời nói. Kiểm tra kết quả phân tích và, với âm thanh, trạng thái của từng nhánh trong `POST /api/analyze`. Health chỉ xác nhận API đang chạy.

## Kết quả thử mô hình trên clip mẫu

Đã chạy EfficientNet-B7 ONNX của Sense qua ONNX Runtime CPU trên ba cặp video gốc và video hoán đổi khuôn mặt từ SWAN-DF. Mỗi clip lấy sáu khung hình rải đều, nén JPEG như luồng web, rồi đưa vào mô hình theo tiền xử lý của tác giả. Trọng số phát hành trả 1.000 giá trị cho mỗi khung hình, trong khi mã suy luận của tác giả xử lý đầu ra như một điểm nghi vấn duy nhất. Chưa có ánh xạ được xác nhận giữa 1.000 giá trị và nhãn deepfake, nên ứng viên này chưa được tích hợp. [Trọng số Sense](https://github.com/sense-opensource/sense-deepfake-detector/releases/tag/v1.0.0) · [Mã suy luận Sense](https://github.com/sense-opensource/sense-deepfake-detector/blob/main/app.py) · [Mẫu SWAN-DF](https://swan-df.github.io/#swandf)

## Kiểm thử và demo MVP

- Kiểm thử trên luồng video đang chạy của phiên thật và phiên mô phỏng deepfake. Kiểm tra cả trường hợp hình ảnh chưa đủ chất lượng.
- Quay demo theo luồng bắt đầu phiên kiểm tra, xem cảnh báo khi video đang chạy và gọi lại theo số quen thuộc để xác minh.
- Chuẩn bị link web, repo kèm README và video demo ngắn. Đối chiếu các đầu mục này với hướng dẫn nộp chính thức của BTC.
