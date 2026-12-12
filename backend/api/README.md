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

## Chạy và triển khai CPU

Chạy theo [hướng dẫn ở gốc repo](../../README.md). Server đọc `HOST` (mặc định `127.0.0.1`), `PORT` (mặc định `8000`) và `MAX_CONCURRENCY` (mặc định `1`). `--port` ưu tiên hơn `PORT`. Server nạp checkpoint trước khi phục vụ HTTP. Dùng `PREWARM_MODELS=0` để nạp ở request đầu tiên.

Chuẩn bị bundle trong `models/checkpoints/` gồm AASIST-L, Whisper base, multilingual-e5-small và checkpoint hình dima806. Dùng đúng revision và SHA-256 trong [manifest âm thanh](../../models/voice-checkpoints.json) và đường dẫn checkpoint trong [detector hình ảnh](../src/detector.py). Git bỏ qua thư mục checkpoint, vì vậy bản build dùng Git cần lấy bundle từ kho artifact. Image chạy với `HF_HUB_OFFLINE=1` và lắng nghe trên `0.0.0.0:8000` theo mặc định.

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

### Thử HarmoChrono với mic trực tiếp hoặc Meet

Gửi `{"media_type":"audio","audio_wav":"<WAV PCM16 mono 48 kHz base64>","enhance_context":true}`. Trường `context_audio` là `harmochrono` khi lọc thành công hoặc `original` khi máy chủ dùng tiếng gốc. Gửi `"enhance_context":"true"` hoặc dùng trường này với video trả `400 invalid_media`.

Cài `harmochrono[resample]==1.0.0` và cấu hình `HARMOCHRONO_MODEL` trỏ tới [checkpoint Base INT8](https://huggingface.co/VoVanPhuc/HarmoChrono/blob/main/base/model_int8.onnx). Với mic trực tiếp, bật `VITE_HARMOCHRONO=1` khi chạy Vite. Với Meet, bật **Lọc nhiễu lời nói** trước khi bắt đầu phiên. Backend thử lọc đoạn WAV 48 kHz tối đa 5 giây trước Whisper và dùng bản gốc cho AASIST-L.
