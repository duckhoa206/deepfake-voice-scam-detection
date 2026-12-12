# Thiết kế và kế hoạch triển khai bộ phân tích giọng nói trên CPU

**Mục tiêu.** Trong 24 giờ, phân tích một đoạn cuộc gọi tiếng Việt bằng hai checkpoint có sẵn. Trả riêng dấu hiệu giọng tổng hợp và dấu hiệu yêu cầu đáng ngờ. Khi có hình, kết hợp thêm kết quả khuôn mặt để quyết định mức cảnh báo.

**Kiến trúc.** Backend giải mã âm thanh một lần. AASIST-L nhận cửa sổ dạng sóng. Whisper tiny đa ngôn ngữ phiên âm các đoạn dài hơn để bộ quy tắc tiếng Việt đọc được cả hành động, đối tượng và phủ định. Hai nhánh độc lập về điểm, checkpoint và xử lý lỗi. Có thể chạy tuần tự trong cùng worker để giới hạn CPU. Không cần huấn luyện trong vòng demo. [Nghiên cứu nền](../../voice_research.md)

**Hiện trạng.** API đang nhận JSON với các khung JPEG, giới hạn 4 MiB. Bộ phát hiện hình có hàm predict_frame và quy tắc gộp điểm video. Frontend chưa gửi audio. Các giá trị VAD, điểm quy tắc, giới hạn clip và ngưỡng dưới đây là mặc định thiết kế cần đánh giá trên cuộc gọi tiếng Việt. Các bài báo trong bản tổng hợp chỉ đánh giá nhánh âm học.

## 1. Hợp đồng đầu vào và đầu ra

- Giữ POST /api/analyze. Request cũ chạy nguyên luồng cũ. Bổ sung media_type=audio với audio_wav là base64 chuẩn của WAV PCM16 little-endian, hoặc media_type=video có cả frames và audio_wav. Ví dụ cấu trúc: `{"media_type":"audio","audio_wav":"<base64 WAV>"}`. Client giải mã tệp bằng Web Audio và chuyển sang mono 16 kHz trước khi đóng WAV để vừa giới hạn body. Client gửi riêng source_sample_rate_hz nếu biết tần số gốc, bỏ qua nếu chỉ biết tần số của AudioContext. Backend vẫn chấp nhận WAV mono/stereo 8–48 kHz trong giới hạn body. V1 nhận clip tối đa 30 giây, yêu cầu chọn đoạn ngắn hơn khi vượt giới hạn.
- Trong backend/src/voice_detector.py, cung cấp `analyze_voice(wav_bytes: bytes, *, source_sample_rate_hz: int | None = None) -> VoiceResult`. Handler phụ trách JSON, base64 và giới hạn body. Module chịu trách nhiệm kiểm tra WAV, tiền xử lý, suy luận và bằng chứng. Hàm thuần `fuse_scores(face: float | None, voice: float | None, context: float | None) -> float | None` nằm ở lớp tổng hợp kết quả, gọi sau khi hai detector hoàn tất.
- Với request mới, score là chỉ số cảnh báo tổng hợp. Ví dụ thành công bên dưới minh họa một giọng ít dấu hiệu tổng hợp có yêu cầu đọc OTP. reason_codes là mã quy tắc để UI diễn giải. evidence dùng giây trên tệp gốc và độ phân giải đoạn STT. Transcript chỉ tồn tại trong bộ nhớ trong lúc phân tích.

~~~json
{"status":"analyzed","risk_level":"high","score":0.9,"face_fake_score":null,"voice_fake_score":0.12,"scam_intent_score":0.9,"branches":{"face":"absent","voice":"ok","context":"ok"},"reason_codes":["request_otp"],"evidence":[{"rule":"request_otp","start_s":2.1,"end_s":6.4}]}
~~~

- WAV sai cấu trúc, PCM thiếu byte, base64 hỏng hoặc sai kiểu trường trả 400 `{"status":"invalid_media"}`. Body quá lớn trả 413 payload_too_large. Dùng 415 cho sai Content-Type. Kiểm tra số kênh, sample rate, số mẫu và thời lượng trước khi cấp phát. Với video mới, frames hợp lệ nhưng không đủ chất lượng vẫn cho phép chấm tiếng.
- Mỗi nhánh trả ok, absent, insufficient_quality hoặc model_unavailable. Điểm chỉ có giá trị khi nhánh ok. Nếu còn điểm thì trả 200 analyzed kèm trạng thái từng nhánh. Nếu tất cả điểm trống và có lỗi mô hình, trả 503 model_unavailable. Các trường hợp còn lại trả 200 insufficient_quality. Giao diện ghi rõ nhánh thiếu khi hiển thị mức cảnh báo.

## 2. Tiền xử lý và hai nhánh suy luận

1. Đọc PCM thành float32 trong [-1,1], chia cho 32768 trước khi lấy trung bình các kênh. Resample một lần bằng scipy.signal.resample_poly với tỉ lệ rút gọn về 16.000 Hz. Giữ thời lượng và sample rate gốc khi biết. Gắn cờ narrowband khi nguồn ≤8 kHz vì upsample không phục hồi dải cao.
2. Đo RMS theo frame 10 ms trước khi tăng gain. Nếu peak bằng 0 hoặc mọi frame dưới −50 dBFS thì trả insufficient_quality. Chia waveform cho peak để peak tuyệt đối bằng 1. Dùng mask năng lượng trên cùng trục thời gian với ngưỡng lớn hơn giữa −50 dBFS trên tín hiệu gốc và −35 dB so với RMS frame mạnh nhất. Đây là VAD năng lượng cho MVP, cần đo báo nhầm trên nhạc và tiếng xe.
3. Bỏ cụm speech dưới 50 ms. Cắt mỗi run non-speech **dài hơn** 200 ms ở đầu, giữa hoặc cuối. Giữ khoảng 200 ms đúng bằng ngưỡng. Frame cuối tính theo số mẫu thực. Lưu bảng (vị trí đầu/cuối trên waveform rút gọn, vị trí đầu/cuối trên bản gốc) bằng chỉ số mẫu nửa mở. Dùng số mẫu speech thực cho điều kiện tối thiểu. Không chuyển toàn im lặng sang Whisper.
4. **Acoustic.** Từ 1 giây speech trở lên, trượt cửa sổ 64.600 mẫu (4,0375 giây), bước 32.300. Nếu dư đuôi, lấy thêm một cửa sổ kết thúc ở mẫu cuối, tránh lặp cùng offset. Với clip ngắn hơn cửa sổ, lặp waveform và cắt đúng độ dài như upstream. Chuẩn bị tensor CPU float32 [1,64600]. Lấy logits từ output thứ hai của model, softmax theo chiều lớp, lấy lớp 0 (spoof). Kiểm tra số lớp, mọi giá trị hữu hạn và chiều nhãn bằng fixture. Điểm clip V = (mean + max)/2 trên các cửa sổ. Lưu khoảng gốc của cửa sổ điểm cao nhất để rà soát. [Cấu hình AASIST-L](https://raw.githubusercontent.com/clovaai/aasist/main/config/AASIST-L.conf) · [Ánh xạ nhãn và cách đệm](https://raw.githubusercontent.com/clovaai/aasist/main/data_utils.py)
5. **Whisper.** Khi đủ 0,5 giây speech, đưa waveform rút gọn nguyên thứ tự vào WhisperProcessor ở 16 kHz, dùng padding của processor. Clip ≤30 giây vừa một lượt giải mã. Chạy WhisperForConditionalGeneration ở eval/inference_mode trên CPU, task=transcribe, language=vi, do_sample=False, num_beams=1, return_timestamps=True. Chuyển timestamp của từng đoạn sang timeline gốc bằng bảng ánh xạ, lấy biên phải theo mẫu cuối thuộc đoạn. Ghép transcript theo thứ tự để bắt cụm từ vắt qua biên timestamp. Bỏ kết quả rỗng hoặc chỉ có token đặc biệt và trả insufficient_quality cho context. [Checkpoint đa ngôn ngữ](https://huggingface.co/openai/whisper-tiny)
6. **Ngữ cảnh.** Chuẩn hóa Unicode NFC, chữ thường, khoảng trắng và biến thể “ô tê pê” → “otp”. Giữ dấu câu để xác định phạm vi phủ định. Trong cùng mệnh đề (ngắt ở dấu câu hoặc khoảng ngừng gốc >1 giây), ghép động từ và đối tượng cách tối đa 5 từ. “đọc/gửi/cung cấp” + “otp/mã xác thực” cho 0,90. “chuyển/gửi” + “tiền/khoản” cho 0,55, nâng lên 0,85 nếu cùng mệnh đề có “ngay/gấp/lập tức” hoặc “tài khoản mới”. Gặp “đừng/không được/tuyệt đối không” trong 4 từ trước động từ thì bỏ riêng yêu cầu đó. Điểm C bằng điểm quy tắc cao nhất, bằng 0 khi transcript dùng được mà không có quy tắc khớp. “OTP” đứng một mình cho 0. Ghi mã quy tắc và khoảng thời gian bao phủ các đoạn khớp. Đây là chỉ dấu kịch bản. Giọng địa phương, lỗi STT và câu trích dẫn có thể làm thay đổi kết quả.

## 3. Công thức Face + Voice Acoustic + Scam Context

F dùng đúng cách API đang tính từ khung hình hợp lệ: F = 0,5 × mean(frame_scores) + 0,5 × max(frame_scores). V và C theo mục 2. Đặt **R = max(x với x thuộc {F,V,C} và x có điểm)**. Không có phần tử thì R=null. Chọn max cho demo vì một yêu cầu lấy OTP hoặc một đoạn giọng giả đủ để phát cảnh báo riêng, và chưa có tập cuộc gọi gán nhãn đồng thời cho cả ba đầu ra để ước lượng trọng số. R là chỉ số ưu tiên xác minh. UI lấy nguyên nhân từ các nhánh vượt ngưỡng và giữ ba điểm riêng.

| F | V | C | R | Diễn giải |
| --- | --- | --- | --- | --- |
| — | 0,12 | 0,90 | 0,90 | Yêu cầu đọc OTP |
| 0,15 | 0,84 | 0 | 0,84 | Giọng có dấu hiệu tổng hợp |
| 0,78 | — | — | 0,78 | Cảnh báo từ hình |
| 0,20 | 0,35 | 0,55 | 0,55 | Cần xác minh yêu cầu giao dịch |
| — | — | — | — | Chưa đủ kết quả |

Dùng ngưỡng hiện có để hiển thị: R ≥ 0,70 high, 0,40 ≤ R < 0,70 uncertain, còn lại low. Mức low diễn đạt “ít dấu hiệu trong phần đã phân tích”. Đo riêng tỷ lệ báo nhầm của phép max, đặc biệt khi video có đủ ba nhánh. Nếu có tập hiệu chuẩn, chia theo người nói và cuộc gọi trước khi chọn ngưỡng. Có thể fit logistic trên logit âm học với nhãn spoof, trừ log prior odds của tập fit để ước lượng LLR. Việc học điểm cảnh báo chung cần nhãn rủi ro cuộc gọi riêng. Giữ toàn bộ tập test độc lập với việc chọn ngưỡng.

## 4. Chuẩn bị checkpoint và chạy offline

Trên máy **có mạng**, chạy từ gốc repo sau khi có Git, curl, huggingface_hub và môi trường Transformers hỗ trợ Whisper. Lệnh dưới đây dùng cho lần chuẩn bị đầu. Ghi hai revision vào manifest phiên bản cùng SHA-256 của từng tệp. Các lần build sau đọc lại revision và hash đã duyệt. Chuyển cả thư mục theo revision sang máy CPU hoặc image trước khi ngắt mạng.

~~~bash
set -eu
aasist_rev=$(git ls-remote https://github.com/clovaai/aasist.git refs/heads/main | cut -f1)
whisper_rev=$(python -c 'from huggingface_hub import model_info; print(model_info("openai/whisper-tiny").sha)')
test -n "$aasist_rev"
aasist_dir="models/checkpoints/clovaai/aasist/$aasist_rev"
whisper_dir="models/checkpoints/openai/whisper-tiny/$whisper_rev"
mkdir -p "$aasist_dir" "$whisper_dir"
for asset in config/AASIST-L.conf models/weights/AASIST-L.pth models/AASIST.py LICENSE NOTICE; do
  curl -fLsS "https://raw.githubusercontent.com/clovaai/aasist/$aasist_rev/$asset" -o "$aasist_dir/${asset##*/}"
done
python - "$whisper_rev" "$whisper_dir" <<'PY'
import sys
from huggingface_hub import snapshot_download
snapshot_download("openai/whisper-tiny", revision=sys.argv[1], local_dir=sys.argv[2],
                  allow_patterns=["*.json", "*.txt", "*.model", "model.safetensors", "README.md"])
PY
~~~

- Đưa mã kiến trúc AASIST.py đã review cùng LICENSE/NOTICE vào package backend khi build, kiểm tra import của file ở revision đã chọn. Khởi tạo Model từ model_config của AASIST-L.conf rồi nạp state_dict bằng torch.load(map_location="cpu", weights_only=True), strict=True. Kiểm tra forward ra hai logits. Cả hai loader dùng cache theo tiến trình và khóa riêng cho lần nạp đầu. Whisper model và processor cùng đọc đường dẫn tuyệt đối tới snapshot, local_files_only=True, model dùng use_safetensors=True. [Kho chính thức AASIST](https://github.com/clovaai/aasist) · [Danh sách tệp Whisper](https://huggingface.co/openai/whisper-tiny/tree/main)
- Model bundle gồm cả checkpoint face đã ghim trong backend/src/detector.py. Duy trì cùng cấu trúc models/checkpoints từ gốc ứng dụng. Chạy smoke test với HF_HUB_OFFLINE=1, cache Hugging Face trống và mạng bị tắt. Kiểm tra hash trước khi nạp. Mất hoặc sai một checkpoint phải báo đúng nhánh. Thử trên bản sao bundle để bảo toàn artifact đã xác minh.

## 5. Các bước thực hiện và tiêu chí nghiệm thu

Mỗi bước dưới đây bắt đầu bằng fixture thất bại, sau đó chạy từ gốc repo bằng `python -m unittest discover -s backend/tests -p 'test_*.py'` với PYTHONPATH=backend. Dùng model giả cho test quyết định, dùng checkpoint thật cho kiểm tra offline và benchmark.

- [ ] **Giờ 0–4 · Đầu vào.** Tạo backend/src/voice_detector.py và backend/tests/test_voice_detector.py. Kiểm tra WAV stereo 48 kHz và mono 8 kHz có cùng trục thời gian sau resample. Mask nhân tạo với 3.200 và 3.360 mẫu lặng phải lần lượt giữ và cắt. Thử PCM toàn 0, tín hiệu cực nhỏ, file cụt, clip quá dài và hai khoảng thoại cách nhau 5 giây. Kiểm tra timestamp đoạn sau vẫn trỏ về tệp gốc.
- [ ] **Giờ 4–10 · Loader và acoustic.** Ghim manifest, dependency CPU (PyTorch, Transformers, NumPy, SciPy), thử nạp hai checkpoint offline. Test clip 64.599/64.600/64.601 mẫu, logits đảo chiều, điểm không hữu hạn, hai request đầu đồng thời. So sánh cùng tensor với suy luận tham chiếu của AASIST-L. Ghi revision, RSS lúc load và cold-start.
- [ ] **Giờ 10–15 · STT và quy tắc.** Test “đọc mã OTP”, “đừng đọc mã OTP”, “chuyển tiền ngay”, từ khóa đứng riêng, câu yêu cầu qua hai đoạn STT và transcript trống. Dùng cùng một câu đọc trên WAV sạch và bản mã hóa điện thoại 8 kHz rồi giải mã về WAV. So sánh transcript, quy tắc kích hoạt và độ lệch timestamp. Điểm V phải giữ nguyên khi chỉ thay transcript fixture.
- [ ] **Giờ 15–19 · API và giao diện.** Bổ sung nhánh request mới trong backend/api/analyze.py và đường gửi audio từ frontend. Test năm dòng bảng fusion, ngưỡng đúng 0,40 và 0,70, thiếu từng model, 400/413/415/503 và schema cũ của ảnh/video. Chạy demo gồm audio-only, video có tiếng, video không tiếng, giọng thật yêu cầu OTP và giọng tổng hợp nói chuyện bình thường. Ghi trạng thái từng nhánh trên kết quả.
- [ ] **Giờ 19–24 · Preview CPU.** Giữ frontend Vite trên Vercel. Đề xuất chạy backend và cả ba checkpoint trong một container CPU thường trực. Build từ gốc repo để bao gồm artifact ở ngoài backend/. Copy bundle đã kiểm hash qua artifact build riêng vì Git đang bỏ qua models/checkpoints/. Container chạy Python 3.11 với CPU wheels đã khóa phiên bản. Cho server nhận HOST và PORT, đặt HOST=0.0.0.0 khi deploy, giữ loopback khi chạy local. Khởi điểm 2 vCPU, 4 GiB RAM, OMP_NUM_THREADS=2, một lượt inference đồng thời, trả 503 busy nếu đầy. Chốt tài nguyên theo kết quả đo.
- [ ] **Định tuyến và phát hành.** Đặt BACKEND_URL của Vercel Preview tới HTTPS origin CPU preview. Giữ frontend/vite.config.js (hoặc config Vite hiện có) proxy /api local và frontend/vercel.mjs rewrite /api tới cùng path ở origin. Từ hostname frontend preview, kiểm tra /api/health rồi gửi fixture WAV và video thật qua UI. Kiểm tra riêng từ origin nếu proxy lỗi. Thu cold/warm latency, p50/p95 trên ít nhất 20 lượt clip 5 và 30 giây, RSS cực đại và số lỗi. Ghi rõ CPU, số thread và thời hạn request thực đo trên preview. Chỉ đổi BACKEND_URL production và redeploy frontend sau khi các luồng demo hoàn tất trong timeout và container không hết bộ nhớ. Rollback bằng cách khôi phục bản frontend và BACKEND_URL trước đó. [Cấu hình repo](../../../frontend/vercel.mjs) · [External rewrites trên Vercel](https://vercel.com/docs/routing/rewrites)
- [ ] **Biên bản đánh giá.** Ghi số mẫu thật/giả, có/không có yêu cầu rủi ro, codec và thời lượng. Báo số bỏ sót/báo nhầm riêng cho V, C và R, kèm trường hợp VAD loại mất lời nói. Chỉ ghi mã lý do, thời lượng, phiên bản model và độ trễ trong log vận hành. Với mẫu demo ít, báo số đếm và ví dụ lỗi. Chất lượng tiếng Việt, độ trễ và ngưỡng chỉ được xác nhận sau phép đo.
