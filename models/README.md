# Model và AI cốt lõi

**Phụ trách** Thạch. Hoàng cung cấp thông tin và dữ liệu đầu vào. Quân tiếp nhận mô hình và thông tin cần thiết để tích hợp vào backend. [Bảng phân công](../README.md#phân-công-nhóm) · [Dataset](../data/README.md) · [Backend](../backend/README.md)

Thư mục này dành cho mã xử lý mô hình, cấu hình, hướng dẫn tái lập và kết quả đánh giá tóm tắt. Khi bàn giao mô hình cho backend, ghi rõ phiên bản, định dạng đầu vào và ý nghĩa của đầu ra.

Lưu trọng số cục bộ trong `models/checkpoints/` và đầu ra thử nghiệm trong `models/runs/`. Repo lưu hai checkpoint nhỏ `vi_whisper_probe.joblib` và `vi_scam_text_probe.joblib`.

## Huấn luyện probe giọng nói tiếng Việt

Từ gốc repo, dùng môi trường Python có PyTorch, Transformers, scikit-learn, PyArrow, Requests và tqdm. Cài FFmpeg có bộ mã hóa AAC và libmp3lame. Chuẩn bị checkpoint Whisper-base đã ghim trong [manifest](voice-checkpoints.json). Lệnh huấn luyện mặc định lấy 900 mẫu mỗi lớp.

```bash
.venv/bin/python -m pip install -r models/requirements.txt
.venv/bin/python models/train_vi_spoof_head.py
```

Script dùng encoder offline. CUDA chạy FP16 với batch 2 mặc định, CPU chạy FP32 với batch 4 và 4 luồng. Có thể đặt `--batch-size 1` trên GPU có ít bộ nhớ trống. Script tải từng shard parquet giới hạn dung lượng và chỉ đọc tối đa 12 giây đầu của mỗi cuộc gọi OneVoice. Thư mục `/tmp/vi_spoof_cache` được dọn khi hoàn tất hoặc khi Python gặp lỗi. Nếu Hub trả HTTP 429, script thử endpoint công khai dự phòng và các corpus tiếng Việt đã cấu hình. Có thể chạy từ snapshot cục bộ với `--onevoice-dir` và `--bonafide-parquet`.

Khi huấn luyện thành công, script lưu trọng số, thông số calibration và báo cáo validation trong `models/checkpoints/vi_whisper_probe.joblib`, rồi ghi SHA-256 vào manifest. `--output` cho phép lưu một probe thử nghiệm ở đường dẫn khác. Backend kiểm tra checksum trước khi đọc joblib. [Thiết kế và cách đọc kết quả](../docs/voice_research.md#probe-whisper-base-cho-giọng-nói-tiếng-việt)

## Huấn luyện probe ý đồ lừa đảo tiếng Việt

Từ gốc repo, chuẩn bị checkpoint `intfloat/multilingual-e5-small` theo [manifest](voice-checkpoints.json) và dùng môi trường Python có các phụ thuộc trong `models/requirements.txt`.

```bash
.venv/bin/python models/train_vi_scam_text_head.py
```

Script dùng checkpoint E5 cục bộ. PyTorch tự chọn CUDA nếu khả dụng, hoặc CPU. Script in tên thiết bị, thời gian huấn luyện và VRAM đỉnh trên CUDA. E5 mã hóa theo batch 128 với tối đa 96 token. Script đọc SMS và VIVOS theo luồng, giới hạn số mẫu giữ lại và gom các SMS gần trùng trước khi chia train và validation. [Vietnamese SMS Dataset (CC BY 4.0)](https://huggingface.co/datasets/trannguyenthaituan/vietnamese_sms_dataset) · [VIVOS (CC BY-NC-SA 4.0)](https://doi.org/10.5281/zenodo.7068130) · [Hội thoại biên soạn](vi_scam_text_examples.tsv)

Dữ liệu train che tên địa điểm, tổ chức và số tiền bằng nhãn chung. Backend mã hóa câu gốc và câu đã che thực thể trong cùng một batch, rồi lấy điểm cao hơn theo từng ý định. Sáu bộ hiệu chỉnh logistic kết hợp điểm probe với biên tương đồng cosine so với tâm cụm và ba prototype gần nhất. Mỗi dự đoán dùng để hiệu chỉnh được tính từ fold giữ mẫu đó ngoài probe và kho prototype. Mốc hiệu chỉnh 0,72 ưu tiên precision theo F0,5. API tiếp tục trả `high` theo ngưỡng 0,70 hiện hành.

Script in kết quả validation và lưu checkpoint v2 vào `checkpoints/vi_scam_text_probe.joblib`. Backend kiểm tra SHA-256 và revision của encoder qua manifest. Khi nguồn tải lỗi, script tiếp tục với dữ liệu có sẵn. Dùng `--offline` để chỉ dùng hội thoại biên soạn hoặc `--output` để lưu một bản thử riêng.

## Face Detection và Face Crop trong backend

Backend mặc định dùng **Xception + YuNet, padding 0%**. Camera gửi một khung mỗi 500 ms khi xử lý kịp và dùng điểm trực tiếp từng khung, với ngưỡng baseline 0,40 / 0,70. Chưa áp dụng EMA. Backend vẫn hỗ trợ dima806 với `FACE_INPUT=full_frame` làm baseline và `FACE_INPUT=face_crop` dùng YuNet. Xception cũng dùng chung bộ crop YuNet. `FACE_PADDING` đặt lề mỗi phía, mặc định 0% với Xception và 15% với dima806 crop, và có thể thử 0% / 15% / 30%. Bộ crop trả ảnh RGB cho processor riêng của từng classifier, cần đúng một mặt và giữ hộp trong biên ảnh. [Cách chạy và chuẩn bị checkpoint](../backend/api/README.md#thử-face-detection-và-face-crop-với-dima806)

Khi đánh giá, cố định classifier, chế độ crop, padding và cách tổng hợp thời gian trước khi chọn hai ngưỡng trên validation. Kiểm tra kích thước và độ tương phản đầu vào hiện có là bước kiểm tra chất lượng cơ bản. Đánh giá độ mờ, chất lượng mặt, tổng hợp thời gian trên luồng trực tiếp và hiệu chỉnh hai ngưỡng còn cần kiểm chứng riêng. `VisualWindow` dưới đây hiện là công cụ tổng hợp và hiệu chỉnh offline.

## Chạy adapter dima806 trên CPU

Chạy từ gốc repo bằng PowerShell với Python 3.12 và `uv`.

```powershell
uv venv --python 3.12 models/.venv
uv pip install --python models/.venv/Scripts/python.exe --index https://download.pytorch.org/whl/cpu torch==2.8.0
uv pip install --python models/.venv/Scripts/python.exe -r models/requirements.txt
.\models\.venv\Scripts\python.exe -B models/benchmark.py --model dima806
```

Script benchmark đã ghim revision và dùng cùng thư mục checkpoint với backend. Thêm `--source modelscope` nếu Hugging Face trả HTTP 429. Script đối chiếu SHA-256 các tệp tải từ mirror. Khi đã có checkpoint, thêm `--offline` để chạy lại benchmark cục bộ. [Checkpoint chính thức và checksum](https://huggingface.co/dima806/deepfake_vs_real_image_detection/blob/main/model.safetensors) · [Script benchmark](benchmark.py)

Khởi tạo một lần cho mỗi worker. `full_frame` chấm toàn bộ frame, kể cả cảnh trống, để đo baseline. Khi luồng webcam yêu cầu đúng một khuôn mặt, chọn `face_crop` hoặc áp dụng bước kiểm tra mặt trước khi chấm toàn khung. `face_crop` dò mặt chính diện bằng OpenCV Haar và cắt thêm 20% mỗi bên, giới hạn theo biên ảnh. Cả hai chế độ dùng cùng processor và checkpoint.

```python
from PIL import Image

from models.visual import VisualDetector

checkpoint = "models/checkpoints/dima806/deepfake_vs_real_image_detection/29e4cf9efc543845610045f6ba7e88e5cf9d9301"
detector = VisualDetector(checkpoint, mode="full_frame")
with Image.open("data/benchmark-fake.jpg") as frame:
    print(detector.predict(frame))
```

`predict(pil_image)` trả điểm softmax lớp `Fake` trong `[0, 1]`. Trong chế độ crop, `FaceCropError.reason` là `no_face` hoặc `multiple_faces`. `ModelUnavailableError` khi khởi tạo báo lỗi checkpoint, runtime hoặc bộ dò mặt. Khi tích hợp, Backend có thể ánh xạ hai lỗi này lần lượt sang `insufficient_quality` và `model_unavailable`. Ngưỡng cảnh báo và chính sách chọn chế độ cần kết quả trên các clip có nhãn. [Hợp đồng Backend hiện tại](../backend/api/README.md) · [Giao thức đánh giá](../PLAN.md#3-quy-tắc-so-sánh-và-tính-kết-quả)

Chạy test adapter bằng ảnh và checkpoint nhỏ được tạo trong test.

```powershell
.\models\.venv\Scripts\python.exe -B -m unittest discover -s models -p 'test_*.py' -v
```

## Tổng hợp điểm video theo thời gian

`VisualWindow` nhận điểm từng frame theo timestamp media tính bằng mili giây. Tạo một đối tượng cho mỗi phiên video và cấp mẫu theo thứ tự tăng dần. Cửa sổ giữ bằng chứng trong khoảng `(t − 3000 ms, t]` dù tốc độ lấy mẫu thay đổi. Khi có ít nhất hai điểm, điểm tổng hợp bằng trung bình của `mean` và `max` trong cửa sổ. `fake_score=None` vẫn làm thời gian tiến lên và cho phép điểm cũ hết hạn.

```python
from models.visual_temporal import VisualWindow

window = VisualWindow(high_threshold=0.70)  # Ngưỡng đối chứng của pilot.
window.update(timestamp_ms=0, fake_score=0.84)
decision = window.update(timestamp_ms=500, fake_score=0.91)
```

`decision.high=None` biểu thị cửa sổ thiếu bằng chứng. `high_transition` chỉ bật khi cửa sổ lần đầu đủ bằng chứng và đạt ngưỡng, hoặc khi chuyển từ mức dưới ngưỡng trở lại mức cao. Cửa sổ thiếu bằng chứng không đặt lại trạng thái cảnh báo gần nhất. Với dữ liệu mới, hiệu chỉnh ngưỡng riêng trên `dev` rồi khóa ngưỡng trước khi đánh giá `test`.

## Chọn ngưỡng trên tập dev

Cần hai CSV đã chấm điểm từ manifest của Hoàng để chạy hai lệnh dưới đây. Mỗi dòng có các cột `split,source_id,clip_id,timestamp_ms,fake_score,fake_start_ms,fake_end_ms,person_id`. Dùng cùng `source_id` cho clip gốc và các biến thể, cùng `person_id` cho các clip của một người. Mỗi clip giả có một đoạn giả hình theo khoảng `[fake_start_ms, fake_end_ms)`. Để trống hai mốc ở clip thật và để trống `fake_score` nếu frame thiếu bằng chứng. Timestamp theo thời gian video và tăng dần trong mỗi clip.

```powershell
.\models\.venv\Scripts\python.exe -B -m models.visual_calibration calibrate dev_scores.csv threshold.lock.json --profile dima806-full-frame-1fps
.\models\.venv\Scripts\python.exe -B -m models.visual_calibration evaluate test_scores.csv threshold.lock.json --profile dima806-full-frame-1fps
```

Ghi revision model, chế độ tiền xử lý và FPS thực đo khi xuất điểm. `--profile` là mã cấu hình do người chạy đối chiếu với bản ghi đó. Lệnh `calibrate` chọn ngưỡng có tỷ lệ báo cao tối đa 10% trên các clip thật có quyết định cửa sổ và ưu tiên cảnh báo mới xuất hiện trên mẫu có điểm trong đoạn giả. Lệnh `evaluate` dùng ngưỡng đã ghi và từ chối trùng người, nguồn hoặc clip giữa hai tập. Báo độ phủ từng lớp, giữ mọi đoạn giả trong mẫu số và trả `null` nếu một tỷ lệ thiếu mẫu hợp lệ để tính. Phép thử offline dùng thời điểm lấy mẫu. Đo độ trễ trên web cần nhật ký lúc cảnh báo thực sự hiển thị. [Quy tắc đo demo](../PLAN.md#3-quy-tắc-so-sánh-và-tính-kết-quả)

Thêm `--unit frame` khi kế hoạch yêu cầu giới hạn báo nhầm theo **khung thật có điểm**. Chế độ này dùng điểm từng frame, lấy mẫu âm từ clip gốc và mẫu dương chỉ trong khoảng giả hình. Báo cáo vẫn giữ kết quả cảnh báo theo clip để kiểm tra tác động của cửa sổ 3 giây.

## Kết quả kiểm tra trước bàn giao

Benchmark offline ngày 12/12/2026 chạy trên CPU với Torch 2.8.0+cpu, 4 luồng, 3 lượt làm ấm và 15 lượt đo cho mỗi ảnh. Trung bình **92,60 ms/khung**. Ảnh benchmark thật có điểm Fake **0,8471**, ảnh giả **0,9950**. Cả hai đều vượt ngưỡng đối chứng 0,70. Số đo này xác nhận tốc độ suy luận trên hai ảnh và ghi nhận một ca báo nhầm. Webcam 60 giây, độ trễ hiển thị trên web và ca thay mặt 3 giây cần đo riêng.
