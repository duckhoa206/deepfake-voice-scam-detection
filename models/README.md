# Model và AI cốt lõi

**Phụ trách** Thạch. Hoàng cung cấp thông tin và dữ liệu đầu vào. Quân tiếp nhận mô hình và thông tin cần thiết để tích hợp vào backend. [Bảng phân công](../README.md#phân-công-nhóm) · [Dataset](../data/README.md) · [Backend](../backend/README.md)

Thư mục này dành cho mã xử lý mô hình, cấu hình, hướng dẫn tái lập và kết quả đánh giá tóm tắt. Khi bàn giao mô hình cho backend, ghi rõ phiên bản, định dạng đầu vào và ý nghĩa của đầu ra.

Lưu trọng số cục bộ trong `models/checkpoints/` và đầu ra thử nghiệm trong `models/runs/`. Hai thư mục này đã được thêm vào `.gitignore`.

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

from models.visual import FaceCropError, VisualDetector

checkpoint = "models/checkpoints/dima806/deepfake_vs_real_image_detection/29e4cf9efc543845610045f6ba7e88e5cf9d9301"
detector = VisualDetector(checkpoint, mode="face_crop")
with Image.open("frame.jpg") as frame:
    try:
        print(detector.predict(frame))
    except FaceCropError as error:
        print(error.reason)
```

`predict(pil_image)` trả điểm softmax lớp `Fake` trong `[0, 1]`. Trong chế độ crop, `FaceCropError.reason` là `no_face` hoặc `multiple_faces`. `ModelUnavailableError` khi khởi tạo báo lỗi checkpoint, runtime hoặc bộ dò mặt. Khi tích hợp, Backend có thể ánh xạ hai lỗi này lần lượt sang `insufficient_quality` và `model_unavailable`. Ngưỡng cảnh báo và chính sách chọn chế độ cần kết quả trên các clip có nhãn. [Hợp đồng Backend hiện tại](../backend/api/README.md) · [Giao thức đánh giá](../PLAN.md#3-quy-tắc-so-sánh-và-tính-kết-quả)

Chạy test adapter bằng ảnh và checkpoint nhỏ được tạo trong test.

```powershell
.\models\.venv\Scripts\python.exe -B -m unittest models.test_visual models.test_visual_temporal -v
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
