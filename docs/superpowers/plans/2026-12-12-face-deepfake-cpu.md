# Kế hoạch benchmark Deepfake khuôn mặt trên CPU

1. Đối chiếu `id2label` và checkpoint công khai của hai ứng viên ViT tại Hugging Face. Dùng `dima806/deepfake_vs_real_image_detection` làm mốc CPU với nhãn `0 = Real`, `1 = Fake`.
2. Viết `models/benchmark.py` để lưu bộ tệp đã ghim phiên bản dưới `models/checkpoints/`, nạp mô hình một lần trên CPU và kiểm tra JPEG base64 bằng `src.media.check_media`.
3. Chạy với một JPEG thật và một JPEG Deepfakes có nguồn công khai. Sau khi làm nóng, đo từ lúc nhận base64 đến lúc trả hai xác suất softmax. Chạy lại ở chế độ offline để kiểm tra khả năng tái sử dụng checkpoint. Giữ toàn bộ tích hợp API cho bước sau.

## Lệnh kiểm chứng

```bash
python -m venv .venv
.venv/bin/python -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
.venv/bin/python -m pip install transformers==4.55.4 pillow==13.0.0
.venv/bin/python models/benchmark.py --model dima806
.venv/bin/python models/benchmark.py --model prithiv
.venv/bin/python models/benchmark.py --model dima806 --offline
.venv/bin/python models/benchmark.py --model prithiv --offline
```

Có thể thêm `--source modelscope` cho lần chạy tải checkpoint khi Hugging Face giới hạn truy cập. Script xác minh SHA-256 của các tệp tải từ bản sao. Hai JPEG lấy nguyên byte từ tập `test` của [FaceForensics++ Image Dataset](https://huggingface.co/datasets/terrich1/ff-images-dataset): dòng 0 (`original`, video `001`, frame 0) và dòng 3232 (`Deepfakes`, video `158_379`, frame 0).
