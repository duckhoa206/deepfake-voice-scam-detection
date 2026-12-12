# API

[Health](health.py) trả `GET /api/health` → `{"status":"ok"}`. [Analyze](analyze.py) nhận `POST /api/analyze` với `Content-Type: application/json` và body tối đa 4 MiB.

Xem [đầu ra frontend cho nhóm voice và hình ảnh](../../frontend/README.md#đầu-ra-frontend-cho-nhóm-voice-và-hình-ảnh) để biết FE gửi trường nào theo từng chế độ và cách xem payload trong trình duyệt.

## Request và response

| Đầu vào | Ví dụ request rút gọn | Ví dụ kết quả |
| --- | --- | --- |
| WAV tiếng Việt có yêu cầu đọc OTP | `{"media_type":"audio","audio_wav":"<WAV base64>","source_sample_rate_hz":48000}` | `200 analyzed`, F = `null`, V = 0,12, C = 0,90, R = 0,90, `request_otp` |
| WAV giọng tổng hợp, lời thoại trung tính | `{"media_type":"audio","audio_wav":"<WAV base64>"}` | `200 analyzed`, F = `null`, V = 0,84, C = 0, R = 0,84 |
| Video có tiếng | `{"media_type":"video","frames":["<JPEG 1>","<JPEG 2>"],"audio_wav":"<WAV base64>"}` | `200 analyzed`, F = 0,20, V = 0,35, C = 0,55, R = 0,55 |
| Ảnh hoặc video cũ không tiếng | `{"frames":["<JPEG base64>"]}`, `{"media_type":"image","frames":[...]}` hoặc `{"media_type":"video","frames":[...]}` | `200`, `{"status":"analyzed","score":0.78,"risk_level":"high"}` |
| WAV sai hoặc base64 hỏng | `{"media_type":"audio","audio_wav":"!!!"}` | `400`, `{"status":"invalid_media"}` |

Các điểm trên minh họa schema. V là `voice_fake_score`, F là `face_fake_score`, C là `scam_intent_score` và R là `score`.

- Gửi base64 chuẩn, bỏ tiền tố `data:`. WAV phải là PCM16 little-endian, mono hoặc stereo, 8–48 kHz, tối đa 30 giây. Để vừa giới hạn body khi gửi kèm hình, frontend nên chuyển về mono 16 kHz. Chỉ gửi `source_sample_rate_hz` khi biết tần số gốc.
- Bản thử lọc ngữ cảnh nhận `{"media_type":"audio","audio_wav":"<WAV PCM16 48 kHz base64>","enhance_context":true}`. Phản hồi chứa thêm `"context_audio":"harmochrono"` khi lọc thành công hoặc `"context_audio":"original"` khi backend dùng âm thanh gốc. Ví dụ kết quả hợp lệ là `200 analyzed` với hai điểm giọng nói và ngữ cảnh cùng trường `context_audio`. Giá trị như `"enhance_context":"true"` hoặc gửi trường này kèm video trả `400 invalid_media`.
- Ảnh nhận một JPEG. Video nhận từ một đến sáu JPEG và cần ít nhất hai khung đủ chất lượng để chấm hình. Cạnh dài tối đa 768 px. Khung đủ chất lượng có cạnh ngắn từ 160 px và có chênh lệch độ sáng. Request chỉ có `frames` dùng quy tắc ảnh nếu có một khung và quy tắc video nếu có nhiều khung.
- Điểm hình là trung bình của giá trị trung bình và giá trị lớn nhất trong các khung hợp lệ. Với WAV hoặc video có tiếng, API lấy điểm lớn nhất trong các nhánh có kết quả. `risk_level` là `high` từ 0,70, `uncertain` từ 0,40 và `low` dưới 0,40.

Ví dụ response đầy đủ cho request có audio.

```json
{
  "status": "analyzed",
  "risk_level": "high",
  "score": 0.9,
  "face_fake_score": null,
  "voice_fake_score": 0.12,
  "scam_intent_score": 0.9,
  "branches": {"face": "absent", "voice": "ok", "context": "ok"},
  "reason_codes": ["request_otp"],
  "evidence": [{"rule": "request_otp", "start_s": 2.1, "end_s": 6.4}]
}
```

Mỗi nhánh có trạng thái `ok`, `absent`, `insufficient_quality` hoặc `model_unavailable`. Điểm của nhánh khác `ok` là `null`. `reason_codes` và `evidence` mô tả các quy tắc ngữ cảnh khớp. Mốc thời gian tính theo giây trên tệp gốc.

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

### Thử HarmoChrono với mic trực tiếp

Cài `harmochrono[resample]==1.0.0` vào môi trường Python của backend. Tải [Base INT8](https://huggingface.co/VoVanPhuc/HarmoChrono/blob/main/base/model_int8.onnx) theo [giấy phép trọng số nghiên cứu](https://github.com/vovanphuc/HarmoChrono/blob/main/WEIGHTS_LICENSE.md). Từ thư mục `backend`, chạy `HARMOCHRONO_MODEL=/đường/dẫn/model_int8.onnx .venv/bin/python server.py`. Từ `frontend`, chạy `VITE_HARMOCHRONO=1 npm run dev` rồi bật mic. Kiểm tra trường `context_audio` trong phản hồi `/api/analyze`.

Vite gửi WAV 48 kHz cho mỗi đoạn mic 4 giây khi bật thử nghiệm. Backend lọc từng đoạn độc lập trước Whisper và dùng bản thu gốc cho AASIST-L. Backend dùng bản thu gốc cho Whisper khi thiếu model, lọc lỗi hoặc WAV nằm ngoài phạm vi thử nghiệm 48 kHz và tối đa 5 giây. Để so sánh trên cùng dữ liệu, gửi cùng WAV 48 kHz hai lần với `enhance_context` lần lượt là `false` và `true`.

Chạy theo [hướng dẫn ở gốc repo](../../README.md). Server đọc `HOST` (mặc định `127.0.0.1`), `PORT` (mặc định `8000`) và `MAX_CONCURRENCY` (mặc định `1`). `--port` ưu tiên hơn `PORT`. Server nạp checkpoint trước khi phục vụ HTTP. Dùng `PREWARM_MODELS=0` để nạp ở request đầu tiên.

Dockerfile chạy `python models/provision_checkpoints.py` để tải checkpoint vào `models/checkpoints/`. Script kiểm tra revision và SHA-256 theo [manifest hình ảnh](../../models/face-checkpoint.json) và [manifest âm thanh](../../models/voice-checkpoints.json). Có thể chạy cùng lệnh từ gốc repo để chuẩn bị mô hình cho local. Script dùng lại các tệp đã khớp SHA-256. Git bỏ qua các tệp checkpoint. Container phân tích offline và lắng nghe trên `0.0.0.0:8000` theo mặc định.

Build dừng nếu thiếu checkpoint hình ảnh hoặc AASIST-L. Nếu nguồn Whisper Base lỗi, build ghi cảnh báo `scam speech context unavailable` và API vẫn phân tích hình ảnh, đặc trưng giọng nói. Phản hồi âm thanh sẽ báo `branches.context: "model_unavailable"`. Có thể rebuild với cache tắt khi nguồn Whisper hoạt động lại.

```bash
docker build -t ai-scam-backend .
docker run --rm --cpus 2 --memory 4g -p 8000:8000 ai-scam-backend
curl --fail http://127.0.0.1:8000/api/health
```

[Cấu hình Vercel Services](../../vercel.json) định tuyến thẳng vào container và giữ đường dẫn `/api`. Khi chạy Vite riêng, [proxy local](../../frontend/vite.config.js) chuyển cùng đường dẫn tới server Python.
