# API

[Health](health.py) trả `GET /api/health` → `{"status":"ok"}`. [Analyze](analyze.py) nhận `POST /api/analyze` với `Content-Type: application/json` và body tối đa 4 MiB.

Xem [đầu ra frontend cho nhóm voice và hình ảnh](../../frontend/README.md#đầu-ra-frontend-cho-nhóm-voice-và-hình-ảnh) để biết FE gửi trường nào theo từng chế độ và cách xem payload trong trình duyệt.

## Request và response

| Đầu vào | Ví dụ request rút gọn | Ví dụ kết quả |
| --- | --- | --- |
| WAV tiếng Việt có yêu cầu đọc OTP | `{"media_type":"audio","audio_wav":"<WAV base64>","source_sample_rate_hz":48000}` | `200 analyzed`, F = `null`, V = 0,12, C = 0,90, R = 0,90, `request_otp` |
| WAV giọng tổng hợp, lời thoại trung tính | `{"media_type":"audio","audio_wav":"<WAV base64>"}` | `200 analyzed`, F = `null`, `voice_signal_score` = 0,84, V = 0,69, C = 0, R = 0,69 |
| Video có tiếng | `{"media_type":"video","frames":["<JPEG 1>","<JPEG 2>"],"audio_wav":"<WAV base64>"}` | `200 analyzed`, F = 0,20, V = 0,35, C = 0,55, R = 0,55 |
| Ảnh hoặc video cũ không tiếng | `{"frames":["<JPEG base64>"]}`, `{"media_type":"image","frames":[...]}` hoặc `{"media_type":"video","frames":[...]}` | `200`, `{"status":"analyzed","score":0.78,"risk_level":"high"}` |
| WAV sai hoặc base64 hỏng | `{"media_type":"audio","audio_wav":"!!!"}` | `400`, `{"status":"invalid_media"}` |

Các điểm trên minh họa schema. V là `voice_fake_score`, F là `face_fake_score`, C là `scam_intent_score` và R là `score`.

- Gửi base64 chuẩn, bỏ tiền tố `data:`. WAV phải là PCM16 little-endian, mono hoặc stereo, 8–48 kHz, tối đa 30 giây. Để vừa giới hạn body khi gửi kèm hình, frontend nên chuyển về mono 16 kHz. Chỉ gửi `source_sample_rate_hz` khi biết tần số gốc.
- Ảnh nhận một JPEG. Video nhận từ một đến sáu JPEG và cần ít nhất hai khung đủ chất lượng để chấm hình. Cạnh dài tối đa 768 px. Khung đủ chất lượng có cạnh ngắn từ 160 px và có chênh lệch độ sáng. Request chỉ có `frames` dùng quy tắc ảnh nếu có một khung và quy tắc video nếu có nhiều khung.
- Điểm hình là trung bình của giá trị trung bình và giá trị lớn nhất trong các khung hợp lệ. Với WAV hoặc video có tiếng, API lấy điểm lớn nhất trong các nhánh có kết quả. `risk_level` là `high` từ 0,70, `uncertain` từ 0,40 và `low` dưới 0,40.

Ví dụ response đầy đủ cho request có audio.

```json
{
  "status": "analyzed",
  "risk_level": "high",
  "score": 0.9,
  "face_fake_score": null,
  "voice_signal_score": 0.12,
  "voice_fake_score": 0.12,
  "scam_intent_score": 0.9,
  "branches": {"face": "absent", "voice": "ok", "context": "ok"},
  "reason_codes": ["request_otp"],
  "evidence": [{"rule": "request_otp", "start_s": 2.1, "end_s": 6.4}]
}
```


Mỗi nhánh có trạng thái `ok`, `absent`, `insufficient_quality` hoặc `model_unavailable`. Điểm của nhánh khác `ok` là `null`. Điểm ngữ cảnh lấy giá trị lớn hơn giữa quy tắc từ khóa và điểm ngữ nghĩa của bản chép lời Whisper. Điểm ngữ nghĩa dùng chung embedding E5 cho bộ phân loại và kho anchor. Nếu checkpoint embedding gặp lỗi, nhánh ngữ cảnh dùng điểm từ khóa. `reason_codes` và `evidence` mô tả dấu hiệu khớp. Mốc thời gian tính theo giây trên tệp gốc.

Với request có audio, `voice_signal_score` là điểm giọng trước khi backend điều chỉnh theo nội dung, hoặc `null` nếu nhánh giọng không có kết quả. Meet dùng `voice_fake_score` cho cảnh báo giọng tổng hợp, cùng điểm giọng đã điều chỉnh mà Realtime hiển thị. `risk_level` là mức rủi ro tổng hợp của API.

Mỗi nhánh có trạng thái `ok`, `absent`, `insufficient_quality` hoặc `model_unavailable`. Điểm của nhánh khác `ok` là `null`. Điểm ngữ cảnh lấy giá trị lớn hơn giữa quy tắc từ khóa và điểm tương đồng ngữ nghĩa của Whisper transcript. Nếu checkpoint embedding gặp lỗi, nhánh ngữ cảnh dùng điểm từ khóa. `reason_codes` và `evidence` mô tả dấu hiệu khớp. Mốc thời gian tính theo giây trên tệp gốc.


| HTTP | `status` | Điều kiện |
| --- | --- | --- |
| 200 | `analyzed` | Có điểm từ ít nhất một nhánh |
| 200 | `insufficient_quality` | Thiếu điểm do chất lượng hoặc phương thức đầu vào |
| 400 | `invalid_media` | JSON, trường dữ liệu, base64, JPEG hoặc WAV không hợp lệ |
| 413 | `payload_too_large` | Body vượt 4 MiB |
| 415 | `invalid_media` | Content-Type khác `application/json` |
| 503 | `model_unavailable` | Không nhánh nào có điểm và có ít nhất một lỗi mô hình |
| 503 | `busy` | Server đã dùng hết số lượt phân tích đồng thời |

Với request có audio, `insufficient_quality` và `model_unavailable` trả schema đầy đủ với `score` và `risk_level` là `null`. Request cũ chỉ có hình giữ schema cũ, gồm `status`, `score` và `risk_level` khi có điểm, hoặc chỉ `status` trong các trường hợp thiếu điểm.

Khi request hợp lệ, API gửi thời gian xử lý bằng header `Server-Timing`, tính theo mili giây. Ví dụ với một JPEG được Xception phân tích, header có thể chứa `jpeg;dur=2.1, face_detect;dur=9.3, face_prepare;dur=3.1, face_infer;dur=241.0, face_total;dur=254.0, api;dur=256.5`. `face_total` bao gồm các bước thuộc nhánh hình. Với khung thiếu mặt, Xception trả `200` và `{"status":"insufficient_quality"}`, kèm thời gian dò mặt. `api` đo từ lúc bắt đầu đọc JSON đã nhận đến khi có kết quả và không tính độ trễ đầu cuối trên web.

## Chạy và triển khai CPU

Chạy theo [hướng dẫn ở gốc repo](../../README.md). Server đọc `HOST` (mặc định `127.0.0.1`), `PORT` (mặc định `8000`) và `MAX_CONCURRENCY` (mặc định `1`). `--port` ưu tiên hơn `PORT`. Server nạp checkpoint trước khi phục vụ HTTP. Dùng `PREWARM_MODELS=0` để nạp ở request đầu tiên.

Chạy `python models/provision_checkpoints.py` từ gốc repo để chuẩn bị checkpoint trong `models/checkpoints/`. Dockerfile cũng chạy lệnh này khi build. Mặc định script chuẩn bị Xception + YuNet với SHA-256 ghim trong [script](../../models/provision_checkpoints.py), cùng [manifest âm thanh](../../models/voice-checkpoints.json). `FACE_MODEL=dima806` chọn [manifest baseline dima806](../../models/face-checkpoint.json). Script dùng lại các tệp đã khớp SHA-256. Git bỏ qua các tệp checkpoint. Container phân tích offline và lắng nghe trên `0.0.0.0:8000` theo mặc định.
Bundle âm thanh gồm AASIST-L, Whisper base và multilingual-e5-small.

Để chuẩn bị checkpoint embedding từ Hugging Face trên máy có mạng, chạy từ gốc repo.

```bash
python - <<'PY'
import json
from huggingface_hub import snapshot_download

repo = "intfloat/multilingual-e5-small"
with open("models/voice-checkpoints.json") as manifest:
    entry = json.load(manifest)[repo]
revision = entry["revision"]
snapshot_download(repo, revision=revision, allow_patterns=list(entry["sha256"]),
                  local_dir=f"models/checkpoints/{repo}/{revision}")
PY
```

```bash
docker build -t ai-scam-backend .
docker run --rm --cpus 2 --memory 4g -p 8000:8000 ai-scam-backend
curl --fail http://127.0.0.1:8000/api/health
```

[Cấu hình Vercel Services](../../vercel.json) định tuyến thẳng vào container và giữ đường dẫn `/api`. Cấu hình `frontend/vercel.mjs` cũ đọc `BACKEND_URL` để trỏ tới một backend HTTPS riêng. Với cấu hình Services hiện tại, `BACKEND_URL` chỉ dùng cho [proxy local của Vite](../../frontend/vite.config.js).

## Thử Face Detection và Face Crop với dima806

Baseline dima806 toàn khung vẫn chạy bằng `FACE_MODEL=dima806 FACE_INPUT=full_frame`. Để thử YuNet trước khi đưa ảnh vào dima806, chạy từ gốc repo.

```bash
backend/.venv/bin/python -m pip install opencv-python-headless==5.1.0.95
FACE_MODEL=dima806 FACE_INPUT=face_crop backend/.venv/bin/python models/provision_checkpoints.py
FACE_MODEL=dima806 FACE_INPUT=face_crop FACE_PADDING=0.15 OMP_NUM_THREADS=4 backend/.venv/bin/python backend/server.py --port 8013
```

`FACE_INPUT` nhận `full_frame` hoặc `face_crop` cho dima806. `FACE_PADDING` là phần lề mỗi phía so với chiều rộng và chiều cao hộp mặt. Có thể thử `0`, `0.15`, `0.30` trên cùng bộ ảnh. YuNet cần đúng một khuôn mặt ở ngưỡng dò 0,8. Khung không có mặt, có nhiều mặt hoặc hộp không hợp lệ trả điểm rỗng. API trả `insufficient_quality` khi mọi khung đều không dùng được. Lỗi tải detector hoặc checkpoint trả `model_unavailable` qua luồng xử lý lỗi hiện có.

Frontend chạy với `BACKEND_URL=http://127.0.0.1:8013 npm run dev` trong thư mục `frontend/`. Các lượt so sánh cần ghi model, `FACE_INPUT`, `FACE_PADDING` và phiên bản OpenCV. Ngưỡng 0,40 / 0,70 là baseline trong bước này. Ngưỡng mới cần được hiệu chỉnh trên validation sau khi chốt preprocessing và tổng hợp thời gian.

## Chạy thử Xception + YuNet

Từ gốc repo, dùng môi trường backend đã cài `backend/requirements.txt`. Phiên bản OpenCV dưới đây khớp với bản phát lại SWAN-DF.

```bash
backend/.venv/bin/python -m pip install opencv-python-headless==5.1.0.95
backend/.venv/bin/python models/provision_checkpoints.py --xception
OMP_NUM_THREADS=4 backend/.venv/bin/python backend/server.py --port 8011
```

Trong terminal khác, từ gốc repo, chạy `cd frontend && npm ci && BACKEND_URL=http://127.0.0.1:8011 npm run dev`. Mở địa chỉ Vite in ra, rồi chọn **Trực tiếp** hoặc **Tải tệp**.

Để thử cả mic, tải thêm checkpoint âm thanh bằng `backend/.venv/bin/python models/provision_checkpoints.py`.

Mỗi khung hình cần đúng một khuôn mặt do YuNet phát hiện. Khi mọi khung đều thiếu khuôn mặt dùng được, nhánh hình ảnh trả `insufficient_quality`. Checkpoint Xception của DeepfakeBench dùng giấy phép CC BY-NC 4.0 và cấu hình này dành cho thử nghiệm phi thương mại. [Báo cáo SWAN-DF](../../models/reports/swan-four-models/README.md) · [Checkpoint DeepfakeBench](https://github.com/SCLBD/DeepfakeBench/releases/tag/v1.0.1) · [Giấy phép DeepfakeBench](https://github.com/SCLBD/DeepfakeBench/blob/main/LICENSE)

**Cấu hình mặc định nhóm chọn** là Xception + YuNet, `FACE_PADDING=0` (không thêm lề), đúng một khuôn mặt, resize 256 × 256. Camera đặt chu kỳ gửi 500 ms (mục tiêu 2 FPS khi xử lý kịp), dùng điểm trực tiếp từng khung, chưa áp dụng EMA. Mic và camera vẫn dùng chung hàng chờ nên tốc độ thực tế phụ thuộc tải máy. Hai ngưỡng 0,40 / 0,70 giữ làm baseline, chưa phải ngưỡng đã hiệu chỉnh cho cấu hình này. Video tải lên nhiều khung vẫn tổng hợp điểm theo công thức đã mô tả.

Xception đọc `FACE_PADDING` nếu cần chạy đối chứng. Để tái lập pilot SWAN-DF cũ có padding 15%, đặt rõ `FACE_MODEL=xception FACE_PADDING=0.15`.

### Thử EfficientNet-B0 MLP Sprint ở local

Đặt `FACE_MODEL=b0-sprint` khi chạy backend. Model dùng [checkpoint RTFS Sprint](../../models/artifacts/rtfs-sprint/README.md) với YuNet và padding 0. Đặt `FACE_DEVICE=auto` để dùng CUDA khi có, hoặc chọn `cpu` để chạy trên CPU. Vite trỏ đến backend này bằng `BACKEND_URL`. Đặt lại `FACE_MODEL=xception` và khởi động lại backend để đối chiếu.

Với B0 Sprint, request `media_type="video"` cần ít nhất hai khung có điểm mặt. Điểm mặt của clip là trung bình của điểm trung bình và điểm cao nhất. Nhánh hình ảnh đạt `high` từ ngưỡng khóa 0,825670. Ví dụ clip không tiếng có điểm mặt 0,80 trả `{"status":"analyzed","score":0.8,"risk_level":"uncertain"}`. Clip chỉ có một khung mặt dùng được trả `{"status":"insufficient_quality"}` nếu không có điểm âm thanh. Nhánh âm thanh và ngữ cảnh vẫn xét mức `high` từ 0,70.

Ảnh đơn và khung camera trực tiếp tiếp tục dùng các mốc thử nghiệm 0,40 và 0,70. Hai mốc theo khung chưa được hiệu chỉnh cho B0 Sprint trên webcam.

### Thử HarmoChrono với mic trực tiếp hoặc Meet

Gửi `{"media_type":"audio","audio_wav":"<WAV PCM16 mono 48 kHz base64>","enhance_context":true}`. Trường `context_audio` là `harmochrono` khi lọc thành công hoặc `original` khi máy chủ dùng tiếng gốc. Gửi `"enhance_context":"true"` hoặc dùng trường này với video trả `400 invalid_media`.

Cài `harmochrono[resample]==1.0.0` và cấu hình `HARMOCHRONO_MODEL` trỏ tới [checkpoint Base INT8](https://huggingface.co/VoVanPhuc/HarmoChrono/blob/main/base/model_int8.onnx). Với mic trực tiếp, bật `VITE_HARMOCHRONO=1` khi chạy Vite. Với Meet, bật **Lọc nhiễu lời nói** trước khi bắt đầu phiên. Backend thử lọc đoạn WAV 48 kHz tối đa 5 giây trước Whisper và dùng bản gốc cho AASIST-L.
