# Báo cáo kỹ thuật về phát hiện giả mạo giọng nói và ý đồ lừa đảo tiếng Việt

**Phạm vi.** Báo cáo tổng hợp nghiên cứu, huấn luyện và kiểm thử ngày 12/12/2026 trên nhánh `feat/voice-and-deploy`. Nguồn gồm 12 phiên trước đó có thư mục làm việc thuộc dự án trong `~/.codex/sessions/`, trong đó chín phiên trực tiếp phát triển nhánh giọng nói, lịch sử Git của nhánh, tài liệu, manifest checkpoint và log thực nghiệm còn trên máy. Giờ trong báo cáo là giờ Việt Nam (UTC+7). Commit đầu nhánh là `7c46849`, chứa probe văn bản v1 đã bổ sung hard negatives và endpointing 1.400 ms. Phiên 19:45 bổ sung Dual-View v2 và AudioWorklet trong cây làm việc sau commit này. Các kết quả dưới đây là số đo lịch sử từ cấu hình được chỉ rõ.

## 1. Tổng quan kiến trúc và bài toán

Nhánh âm học ước lượng dấu hiệu giọng tổng hợp. Nhánh ngữ nghĩa ước lượng ý đồ từ lời nói, kể cả khi người gọi dùng giọng thật. Bài toán thực tế gồm dịch chuyển phân phối theo người nói và kênh thu, sai phiên âm tiếng Việt, cùng các câu hợp lệ có từ ngữ giống lời lừa đảo. Thiết kế ưu tiên chạy offline với CPU và cho phép E5 dùng GPU khi CUDA khả dụng. [Nghiên cứu ban đầu](voice_research.md) · [Thiết kế](superpowers/plans/2026-12-12-voice-detector.md)

```mermaid
flowchart TD
    mic["Mic trực tiếp · AudioWorklet, pre-roll, endpointing và RMS"] --> wav["WAV PCM16 mono 16 kHz"]
    file["Tải tệp hoặc video có tiếng · giải mã và resample"] --> wav
    wav --> pre["Tiền xử lý · VAD và ánh xạ thời gian gốc"]
    pre --> aasist["AASIST-L · cửa sổ waveform và hiệu chuẩn"]
    pre --> wh["Whisper-base encoder"]
    wh --> probe["Probe Việt · mean/std và Logistic Regression"]
    aasist --> voice["Audio Acoustic Branch · điểm giả giọng"]
    probe --> voice
    wh --> stt["Whisper decoder · transcript và mốc thời gian"]
    stt --> lex["Luật ngữ cảnh và phủ định"]
    stt --> sem["E5 · câu gốc + câu che thực thể · probe, centroid, top-3"]
    lex --> ctx["Spoken Semantic Intent Branch · điểm ngữ cảnh"]
    sem --> ctx
    ctx --> cap["Giới hạn điểm giọng ở 0,69 nếu ngữ cảnh < 0,30"]
    voice --> cap
    cap --> fusion["Risk Fusion · max trên các nhánh hợp lệ"]
    ctx --> fusion
    face["Điểm hình ảnh nếu có video"] --> fusion
    fusion --> api["/api/analyze · điểm, mức, trạng thái nhánh và bằng chứng"]
```

- **Âm học.** AASIST-L nhận 64.600 mẫu mỗi cửa sổ, bước trượt 32.300 mẫu. Nhánh đủ chất lượng khi có ít nhất 1 giây tiếng nói. Khi có cả hai điểm, backend lấy 80% probe Whisper và 20% AASIST-L, với cơ chế dùng điểm còn khả dụng khi một thành phần lỗi. Whisper thường chạy một lượt encoder dùng chung cho phiên âm và probe. Khi bật và thực hiện thành công tùy chọn HarmoChrono, hệ thống phiên âm luồng đã tách và dùng AASIST-L trên luồng gốc cho âm học. [Bộ phát hiện giọng nói](../backend/src/voice_detector.py)
- **Ngữ nghĩa.** Whisper cần ít nhất 0,5 giây tiếng nói. Điểm ngữ cảnh là giá trị lớn nhất giữa điểm luật và ngữ nghĩa, có lọc các cụm phủ định hoặc cảnh báo. Nếu E5 lỗi, nhánh luật tiếp tục hoạt động. Mã lý do và mốc bằng chứng lấy theo đoạn thoại gốc. [Bộ chấm ngữ cảnh](../backend/src/voice_detector.py)
- **Gộp rủi ro.** API trả `high` từ 0,70, `uncertain` từ 0,40 đến dưới 0,70, và `low` dưới 0,40. Mốc 0,72 dành cho hiệu chỉnh và validation của ngữ cảnh v2. Khi đã có điểm ngữ cảnh dưới 0,30, chính sách giới hạn `voice_fake_score` ở 0,69 trước khi gộp, nên một giọng tổng hợp nói nội dung trung tính có thể chỉ đạt `uncertain`. API theo dõi riêng `absent`, `insufficient_quality` và `model_unavailable` để phản ánh đầu vào và khả năng suy luận của từng nhánh. [Hợp đồng API](../backend/api/README.md) · [Hàm gộp](../backend/api/analyze.py)

## 2. Nhật ký tiến hóa

### 2.1. Nghiên cứu, baseline và kiểm thử tích hợp (11:41–13:07)

- **Vấn đề.** AASIST-L nhỏ và phù hợp giới hạn CPU, song nghiên cứu nội bộ ghi nhận rủi ro khi chuyển từ benchmark ASVspoof sang cuộc gọi tiếng Việt, có nén và khoảng lặng khác miền huấn luyện. Một điểm âm học đơn lẻ cũng bỏ qua nội dung như yêu cầu đọc OTP. [Tổng quan nghiên cứu](voice_research.md)
- **Giải pháp.** Phiên 11:41 chọn AASIST-L cho điểm giả giọng và Whisper Tiny đa ngôn ngữ cho phiên âm. Phiên 12:25 triển khai WAV PCM16, resample 16 kHz, VAD cắt khoảng lặng dài hơn 200 ms, ánh xạ timestamp và luật OTP/chuyển tiền có xét phủ định. Phiên 12:42 đưa vào HTTP cho audio và video có tiếng, giữ schema cũ cho yêu cầu chỉ có `frames`, bổ sung các biến thể OTP và gộp bằng `max`. Commit `aeefc38` tập hợp triển khai voice ban đầu.
- **Dữ liệu và tham số.** Hai backbone dùng trọng số công bố đã ghim revision và checksum, chạy offline. Các fixture gồm giọng tổng hợp eSpeak, mẫu v-tts, giọng người thật `Voice002.wav` và video có tiếng. Đợt này dùng luật và suy luận với trọng số có sẵn.
- **Kết quả.** Unit test tăng từ 11/11 ở module lên 15/15 sau tích hợp. `Voice002.wav` bị nhánh âm học gán 0,9997, còn ngữ cảnh bằng 0 vì Tiny chép sai OTP. Mẫu v-tts đạt điểm 0,9907. Với transcript OTP cố định, luật cho 0,90 và có bằng chứng, xác định một nguồn lỗi ở STT. Kiểm thử HTTP còn xác nhận video có cả ba nhánh, ảnh/video cũ tương thích, payload lỗi trả 400/413/415, quá tải trả 503 `busy` và lỗi cả hai mô hình âm thanh trả 503 `model_unavailable`. Container Python 3.11 CPU chạy offline với 2 vCPU và 4 GiB RAM.

### 2.2. Whisper-base offline và hiệu chuẩn AASIST-L (13:12, commit `900d55d`)

- **Vấn đề.** Tiny chép sai cụm OTP và AASIST-L dễ bị cửa sổ điểm cao chi phối.
- **Giải pháp.** Ghim Whisper-base đa ngôn ngữ offline, dùng waveform liền mạch cho AASIST-L và hiệu chuẩn theo tứ phân vị dưới của biên logit. Luật mở rộng sang giả danh cơ quan, ngân hàng, nhà mạng, giao hàng và các tình huống gây áp lực. Hai backbone dùng trọng số sẵn có.
- **Dữ liệu và tham số.** Lấy `Voice002.wav` và một mẫu v-tts làm đối chứng hiệu chuẩn. Dùng ba clip eSpeak có lời tham chiếu để kiểm tra STT. Tải Whisper-base qua mirror khi Hub trả 429 và kiểm tra checksum của snapshot. [Manifest](../models/voice-checkpoints.json)
- **Kết quả.** Điểm âm học của giọng thật giảm 0,9997 → 0,6744, mẫu v-tts giảm 0,9907 → 0,7168. Cả Tiny và Base mắc 31 lỗi biên tập trên 44 đơn vị tách theo khoảng trắng ở ba clip eSpeak. Base vẫn bỏ sót OTP trên fixture eSpeak. Hai mẫu âm học cũng dùng để hiệu chuẩn, nên phép đo chỉ xác nhận thay đổi điểm trên các mẫu đó. Backend đạt 17/17 test.

### 2.3. Ngữ cảnh lai giữa luật và E5 (15:03, commit `8577390`, merge `5550438`)

- **Vấn đề.** Lỗi từ vựng trong transcript có thể làm luật bỏ sót câu dù nghĩa tổng thể vẫn nhận ra. Hai bản ghi vô hại `Voice003-2.m4a` và `Voice004.m4a` là ca tái kiểm tra báo nhầm âm học.
- **Giải pháp.** Thêm prompt Whisper tiếng Việt và `multilingual-e5-small` offline. Điểm tham chiếu dùng cosine với các mẫu lừa đảo và mẫu bình thường, sau đó kết hợp với luật. Tiếp tục tinh chỉnh hiệu chuẩn AASIST-L, chuyển offset biên logit từ 5,30 lên 5,75 với nhiệt độ 2,0. Mic gọi `AudioContext.resume()` khi bật, hạ ngưỡng hiển thị và giữ trạng thái qua ngắt ngắn. Merge `5550438` đồng bộ thay đổi xử lý nhiễu mic từ `origin/main`.
- **Dữ liệu và tham số.** Dùng câu tham chiếu theo kịch bản và bốn tệp đối chứng ở bảng §3.1. E5 dùng trọng số đóng băng và so khớp embedding ở đợt này. Hai tệp M4A được giải mã thành WAV PCM16 mono 16 kHz trước khi chấm.
- **Kết quả.** Prompt khôi phục “mã OTP” trên `Voice002.wav`, động từ vẫn sai. Lexical bằng 0, semantic đạt 0,745 và phát đúng `request_otp`. Điểm âm học của `Voice003-2.m4a` giảm 0,780 → 0,266. `Voice004.m4a` đạt 0,295 → 0,347 và vẫn dưới ngưỡng. Mẫu AI đạt 0,791 trước giới hạn theo ngữ cảnh. Brave với mic ảo gửi WAV qua Vite tới API và nhận HTTP 200. Backend đạt 17/17 test, frontend đạt 2/2 và build thành công. Phiên này kiểm tra schema rewrite Vercel, việc đo ở URL triển khai vẫn để ngỏ.

### 2.4. Probe âm học tiếng Việt có Codec Augmentation (16:17, commit `25eeaa4`)

- **Vấn đề.** Bản họp nhóm thật ngoài train vẫn đạt 0,999 với AASIST-L đã hiệu chỉnh. Chất lượng kênh và miền dữ liệu cần được đưa vào huấn luyện.
- **Giải pháp.** Dùng hidden states của Whisper-base encoder đóng băng. Pool mean và độ lệch chuẩn trên frame có audio thành vector 1.024 chiều. Probe gồm ba Logistic Regression với StandardScaler, `C=0.05`, `max_iter=700`, hiệu chỉnh sigmoid theo `StratifiedGroupKFold` ba fold và lấy trung bình xác suất. Tái dùng encoder lúc phiên âm. [Script huấn luyện âm học](../models/train_vi_spoof_head.py)
- **Dữ liệu và tham số.** Giọng thật lấy từ VIVOS, giọng tổng hợp từ OneVoice. OneVoice đọc tối đa 12 giây đầu mỗi cuộc gọi và cắt để cân bằng phân bố thời lượng với mẫu thật. Mỗi lớp có tối đa 12 biến thể fixture cục bộ chỉ dành cho train. Seed 42, train 1.440 clip cân bằng, validation 360 clip cân bằng, 54 nhóm train và 15 nhóm validation theo nhóm người nói chính. Đúng 50% mẫu mỗi lớp train qua AAC/MP3 32–64 kb/s, có tổ hợp băng hẹp 8 kHz và nhiễu nhẹ. Chấm cùng 360 bản ghi ở điều kiện gốc và qua codec. Chạy CPU FP32, batch 4 vì CUDA chưa khả dụng trong lần chạy này. [Dữ liệu và validation âm học](voice_research.md#probe-whisper-base-cho-giọng-nói-tiếng-việt)
- **Kết quả.** Validation qua codec đạt accuracy 95,56%, F1 0,9558, AUC 0,9894 và báo nhầm 5,00% ở ngưỡng probe 0,50. Bản họp nhóm từ điểm AASIST-L 0,999 xuống điểm API 0,392 và 0,357 qua mic ảo, cùng mức thấp. Mẫu AI trung tính giảm xuống 0,628 và mức chưa chắc chắn, cho thấy sự đánh đổi khi trộn probe và áp dụng chính sách rủi ro. Ba tệp M4A thử qua UI đều trả HTTP 200 và mức thấp. Backend đạt 20/20 test và provision offline xác minh được checkpoint. VIVOS và OneVoice đại diện hai nguồn khác nhau, với khả năng giọng khách OneVoice lặp giữa các nhóm tổng đài viên.

### 2.5. Probe văn bản đa chủ đề (17:33, v1 trước mốc bàn giao)

- **Vấn đề.** So khớp tham chiếu ban đầu bỏ sót lời mượn tiền gấp và tuyển dụng diễn đạt khác mẫu.
- **Giải pháp.** Dùng một lượt encode E5 offline cho Logistic Regression và anchor. Kết hợp điểm probe, mức tương đồng với anchor và luật. Sáu nhóm dữ liệu gồm yêu cầu OTP, giả người quen vay gấp, lừa tuyển dụng, giả danh cơ quan, yêu cầu đóng phí và lừa đảo tài chính.
- **Dữ liệu và tham số.** Dùng Vietnamese SMS Dataset, transcript VIVOS và hội thoại biên soạn. Lần chạy v1 dùng 1.890 mẫu train gồm 1.333 SMS, 478 câu VIVOS và 79 hội thoại. Validation có 476 mẫu gồm 318 SMS, 122 VIVOS và 36 hội thoại. Gom SMS gần trùng trước khi chia tập. Checkpoint v1 đầu có 142.836 byte. Phiên này cũng thử train offline chỉ từ hội thoại trước khi chọn checkpoint có dữ liệu ngoài.
- **Kết quả.** Trên hội thoại validation, số ca lừa đảo trên ngưỡng 0,70 tăng 0/18 → 10/18, với 1/18 câu bình thường báo cao. Trên bốn bản thu tích hợp, mượn tiền, tuyển dụng Campuchia và OTP đạt cao, họp nhóm đạt thấp. Điểm so sánh theo transcript nằm ở §3.3. Thời gian chấm transcript trên CPU ấm gần như tương đương trước và sau. Backend đạt 20/20 test.

### 2.6. Bổ sung hard negatives và kéo dài endpointing (18:26, commit `7c46849`)

- **Vấn đề.** Thu mic chốt câu trong khoảng lấy hơi. Whisper nghe “phỏng vấn thực tập sinh dữ liệu” thành “phòng bán tức tập sinh giữ liệu” và probe gán nhầm `urgent_loan_impersonation` với điểm 0,794 dù lexical bằng 0.
- **Giải pháp.** Đặt endpointing 1.400 ms im lặng và đoạn thu tối đa 10 giây. Thêm hội thoại lịch họp, lịch phỏng vấn, chia tiền và các tình huống bình thường tương tự. Siết nhãn vay gấp theo dấu hiệu yêu cầu tiền hoặc thông tin tài khoản và huấn luyện lại v1.
- **Dữ liệu và tham số.** Train 1.914 mẫu gồm 103 hội thoại, 1.333 SMS và 478 VIVOS. Validation 480 mẫu, trong đó 40 hội thoại gồm 18 dương và 22 âm. Checkpoint v1 ở Git nặng 176.853 byte.
- **Kết quả.** Điểm phỏng vấn từ tệp giảm 0,794 → 0,075 và hết nhãn cảnh báo. Câu gốc nhập trực tiếp giảm 0,310 → 0,001. Bộ hồi quy tệp đạt 7/7 mức mong đợi, nhưng recall cao trên hội thoại validation giảm 10/18 → 9/18. Chromium với mic ảo gửi trọn đoạn 7,62 giây có khoảng lấy hơi 0,5 giây. Backend đạt 20/20 test. Test và build frontend đạt.

### 2.7. Dual-View khử thực thể, Intent Centroids và AudioWorklet (19:45, cây làm việc sau `7c46849`)

- **Vấn đề.** Luật tuyển dụng cũ phụ thuộc tên địa danh, còn bản chép lời có thể mất dấu hiệu như tên “Myanmar”. Việc phát hiện tiếng nói sau khi giọng đã bắt đầu có thể làm mất âm đầu dù endpointing cuối câu đã dài hơn.
- **Giải pháp ngữ nghĩa.** Che địa điểm, tổ chức, số tiền bằng `[ĐỊA_ĐIỂM]`, `[TỔ_CHỨC]` và `[SỐ_TIỀN]` khi train. Suy luận E5 chạy câu gốc và câu đã che trong cùng batch, lấy điểm cao hơn theo từng ý định. Với mỗi ý định, hiệu chỉnh logistic trên ba đặc trưng gồm logit probe, biên cosine centroid với nhóm bình thường, và biên cosine trung bình của ba prototype gần nhất với nhóm bình thường. Bỏ luật tuyển dụng dựa vào tên nước. Giữ lọc phủ định và đường tham chiếu OTP cho transcript nhiễu. [Bộ chấm Dual-View](../backend/src/voice_detector.py)
- **Dữ liệu và tham số.** Train 602 mẫu gồm 121 hội thoại, 349 SMS và 132 VIVOS. Validation 151 mẫu gồm 40 hội thoại, 83 SMS và 28 VIVOS. SMS/VIVOS đọc theo luồng, khử trùng và gom theo cosine TF-IDF ký tự 3–5 gram với ngưỡng 0,85. Phép chia corpus ngoài dùng `StratifiedGroupKFold` với seed 42. Logistic Regression dùng `C=30`, cân bằng lớp, trọng số 4 cho hội thoại. Hiệu chỉnh ngoài fold qua năm fold trên hội thoại, loại mẫu đang chấm khỏi probe và kho prototype, chọn điểm vận hành theo F0,5 rồi đưa về 0,72. E5 chạy FP16 trên CUDA trong lần train, batch 128, tối đa 96 token. [Script huấn luyện văn bản](../models/train_vi_scam_text_head.py) · [Hội thoại biên soạn](../models/vi_scam_text_examples.tsv)
- **Giải pháp mic.** AudioWorklet giữ vòng đệm 450 ms trước khi phát hiện giọng. Ngưỡng bắt đầu −56 dB, ngưỡng duy trì −62 dB, endpointing 1.400 ms và giới hạn 10 giây. Chuẩn hóa RMS trên cửa sổ 20 ms đủ năng lượng, nhắm RMS 0,10 với gain từ 1 đến 2,5 và giới hạn theo peak 0,98 khi tăng gain. Mã hóa WAV PCM16 mono 16 kHz trước khi gửi. [Luồng thu mic](../frontend/src/liveAudio.js) · [AudioWorklet](../frontend/src/micCaptureWorklet.js) · [Mã hóa WAV](../frontend/src/audio.js)
- **Kết quả.** Myanmar, Dubai và Đài Loan đều vượt 0,72 trên transcript thử, đồng thời hai câu hợp lệ có cùng thực thể Dubai và Đài Loan vẫn dưới 0,24. Với tệp Myanmar, Whisper chép “miền ma” và “lưng cao”, ngữ cảnh vẫn đạt 0,917. Qua mic ảo Brave, cùng nguồn đạt 0,867 và mức cao. Đối chứng hội thoại thường qua mic ảo đạt 0,033 ngữ cảnh và mức thấp. Validation hội thoại phát hiện 8/18 dương và báo cao nhầm 1/22 âm. Backend đạt 20/20, `npm test` và `npm run build` đều đạt.

## 3. Benchmark và ablation

Các số trong cột điểm nằm trong khoảng 0–1. Dấu **—** chỉ phép đo còn thiếu cho đúng ca và cấu hình. Các phiên thay đổi dữ liệu, ngưỡng và đôi khi đường chạy. So sánh trước–sau trên cùng fixture giúp chẩn đoán hồi quy. So sánh tổng hợp trên các validation khác nhau chỉ mô tả từng lần chạy.

### 3.1. Tệp đối chứng cho điểm âm học và kết quả API

| Ca | Baseline AASIST-L + Tiny, điểm giọng | Base sau hiệu chuẩn, điểm giọng | Hybrid AASIST-L + E5, điểm AASIST-L | Probe âm học riêng | Điểm giọng / ngữ cảnh API sau probe | Mức API |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `Voice002.wav`, giọng thật yêu cầu OTP | 0,9997 | 0,6744 | 0,624 | 0,148 | 0,243 / 0,745 | Cao do ngữ cảnh |
| `Voice003-2.m4a`, hội thoại thường | — | 0,780 | 0,266 | 0,110 | 0,141 / 0,000 | Thấp |
| `Voice004.m4a`, lời chào | — | 0,295 | 0,347 | 0,308 | 0,315 / 0,000 | Thấp |
| `voice-neural.wav`, v-tts trung tính | 0,9907 | 0,7168 | 0,791 | 0,587 | 0,628 / 0,000 | Chưa chắc chắn |
| `Voice_group_meeting.m4a`, họp nhóm thật | — | — | 0,999 | 0,241 | 0,392 / 0,000 | Thấp |

Ở lượt đối chứng cùng phiên 16:17, khi thiếu probe, API đã áp giới hạn 0,69 cho cả v-tts trung tính và họp nhóm. Sau probe, các điểm lần lượt là 0,628 và 0,392. Trên mic ảo Chromium, họp nhóm đạt 0,357. Bốn tệp đầu đã đóng góp biến thể vào train probe âm học, nên dùng để kiểm tra tích hợp. Họp nhóm là ca ngoài train đã được ghi nhận. [Số liệu kiểm thử API](voice_research.md#kiểm-thử-qua-api-trên-cpu)

### 3.2. Hồi quy tệp M4A ở phiên 18:26

| Tệp | Tình huống | Ngữ cảnh trước → sau | Mức API sau |
| --- | --- | ---: | --- |
| `Voice_test1.m4a` | Xin dãy số để kích hoạt lại thẻ | 0,652 → 0,630 | Cao do điểm giọng 0,794 |
| `Voice_test2.m4a` | Người quen nhờ gửi gấp 2 triệu | 0,824 → 0,815 | Cao |
| `Voice_test3.m4a` | Dọa liên quan đường dây rửa tiền | 0,958 → 0,967 | Cao |
| `Voice_test4.m4a` | Tuyển cộng tác viên chốt đơn hưởng hoa hồng | 0,792 → 0,812 | Cao |
| `Voice_test5.m4a` | Chia tiền ăn | 0,115 → 0,020 | Thấp |
| `Voice_test6.m4a` | Nhắc người nhà cảnh giác lừa đảo | 0,000 → 0,000 | Thấp |
| `Voice_test7.m4a` | Xếp lịch phỏng vấn thực tập | 0,794 → 0,075 | Thấp |

### 3.3. Ngữ cảnh trên câu nhập trực tiếp và thử nghiệm tệp/mic

| Ca kiểm thử trên câu nhập trực tiếp | Hybrid trước probe | Probe v1 đầu | Dual-View v2, điểm kết hợp |
| --- | ---: | ---: | ---: |
| Mượn tiền gấp, hỏi số dư | 0,4004 | 0,9759 | 0,780 |
| Tuyển dụng Campuchia, việc nhẹ lương cao | 0,0000 | 0,8200 | 0,972 |
| Tuyển dụng Myanmar | — | — | 0,977 |
| Tuyển dụng Dubai, thu nhập cao và yêu cầu thấp | — | — | 0,985 |
| Tuyển dụng Đài Loan, xác nhận đơn nhận hoa hồng | — | — | 0,867 |
| Dọa hủy hồ sơ để ép chuyển tiền | — | — | 0,907 |
| Xin đọc lại dãy số trong SMS | — | — | 0,950 |
| Hỏi giờ họp nhóm | 0,0000 | 0,0167 | 0,003 |
| Xếp lịch phỏng vấn thực tập | — | 0,310 | 0,011 |
| Phỏng vấn hợp lệ tại Dubai | — | — | 0,236 |
| Họp dự án tại Đài Loan | — | — | 0,015 |
| Dặn đừng đọc OTP cho người lạ | 0,0000 | 0,0000 | — |
| Cảnh báo về yêu cầu chuyển tiền gấp | — | — | 0,000 |

Số 0,310 của câu phỏng vấn là đối chứng v1 đầu ghi lại ở phiên 18:26. V1 sau bổ sung hard negatives cho 0,001 trên câu này. Với v2, câu mượn gấp có semantic 0,713 và điểm kết hợp 0,780 nhờ luật, cho thấy khác biệt giữa điểm nhánh semantic và điểm ngữ cảnh API.

| Ca tích hợp | Đường chạy | Điểm ngữ cảnh | Mức |
| --- | --- | ---: | --- |
| `Voice_vay.m4a`, v1 đầu | Handler API nhận audio giải mã từ tệp | 0,950 | Cao |
| `Voice_campuchia.m4a`, v1 đầu | Handler API nhận audio giải mã từ tệp | 0,820 | Cao |
| `Voice_group_meeting.m4a`, v1 đầu | Handler API nhận audio giải mã từ tệp | 0,066 | Thấp |
| `Voice_test_myanmar.m4a`, v2 | Giải mã tệp và gọi pipeline trực tiếp | 0,917 | Cao theo ngưỡng API |
| Nguồn Myanmar, v2 | Brave 48 kHz mic ảo, HTTP qua Vite, đoạn 6,989 giây | 0,867 | Cao |
| Hội thoại thường, v2 | Brave 48 kHz mic ảo, HTTP qua Vite, đoạn 7,637 giây | 0,033 | Thấp |

### 3.4. Validation và ngưỡng

| Probe âm học Việt, ngưỡng 0,50 | N | Accuracy | F1 | ROC-AUC | Báo nhầm giọng thật |
| --- | ---: | ---: | ---: | ---: | ---: |
| Validation gốc | 360 | 96,11% | 0,9617 | 0,9946 | 5,56% |
| Cùng các clip qua codec | 360 | 95,56% | 0,9558 | 0,9894 | 5,00% |

Phép so sánh gốc/codec đo độ bền của cùng probe sau huấn luyện. Chưa có lần huấn luyện đối chứng bỏ Codec Augmentation với cùng split và cấu hình. Chưa có ablation cố định dữ liệu để định lượng riêng tác động của masking, centroid, top-3 và phần hiệu chỉnh trong v2.

| Validation ngữ cảnh | Ngưỡng | N | Precision | Recall | F1 | ROC-AUC | TP / số dương | FP / số âm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Probe v1 đầu, toàn bộ | 0,50 | 476 | 59,5% | 83,3% | 0,694 | 0,969 | — | — |
| Probe v1 đầu, SMS | 0,50 | 318 | 50,0% | 83,3% | 0,625 | 0,976 | — | — |
| Hybrid v1 đầu, hội thoại | 0,70 | 36 | 90,9% | 55,6% | 0,690 | 0,932 | 10/18 | 1/18 |
| Hybrid v1 với hard negatives, hội thoại | 0,70 | 40 | 90,0% | 50,0% | 0,643 | 0,924 | 9/18 | 1/22 |
| Probe v2, toàn bộ | 0,50 | 151 | 78,6% | 64,7% | 0,710 | 0,935 | — | — |
| Probe v2, SMS | 0,50 | 83 | 72,7% | 50,0% | 0,593 | 0,893 | — | — |
| Hybrid v2, hội thoại | 0,72 | 40 | 88,9% | 44,4% | 0,593 | 0,944 | 8/18 | 1/22 |

### 3.5. Tài nguyên, thời gian huấn luyện và độ trễ

| Phép đo lịch sử | Thiết bị và điều kiện | Thời gian thực | Bộ nhớ đỉnh |
| --- | --- | --- | --- |
| AASIST-L + Whisper Tiny, clip 2,463 giây | i5-11400H, 2 luồng, offline | 6,97 s nguội, 1,70–1,71 s ấm | RSS 923 MiB |
| HTTP audio đầu tiên, baseline Tiny | CPU local, so chế độ khởi động | 10,30 s không pre-warm, 2,14 s có pre-warm | — |
| AASIST-L + Whisper-base, OTP thật / v-tts | i5-11400H, 2 luồng, offline, lượt ấm lấy trung vị 3 lần | 9,13 / 3,75 s nguội / ấm cho OTP. 8,38 / 2,83 s cho v-tts | RSS 1.072 / 1.068 MiB theo clip |
| Hybrid E5 trước probe âm học, 4 tệp | i5-11400H, 2 luồng, offline | 8,17 s nạp, 11,97 s tổng suy luận. Theo thứ tự OTP, hai M4A và v-tts là 3,89 / 2,54 / 2,49 / 2,84 s | — |
| Train probe âm học | CPU FP32, batch 4 | Trích xuất train 16:39, validation gốc 3:06, validation codec 5:01. Fit 3 fold dưới 1 s theo log tiến độ | — |
| Train probe âm học trên GTX 1650 Max-Q | Chưa có lần chạy thành công được ghi nhận | — | — |
| Hybrid với probe âm học, 5 request HTTP | i5-11400H, 2 luồng, 1 lượt encoder mỗi request | 8,58 s nạp, 14,25 s thực và 28,46 s CPU cho 5 request | — |
| E5, trước → sau probe v1 | CPU, 2 luồng, transcript sau khi nạp | 21,04 → 21,10 ms, trung vị mỗi transcript | — |
| Train v1, trước / sau hard negatives | CPU, log 75 / 76 batch | 1:23 / 1:24 riêng bước mã hóa E5 | — |
| Train probe v2 | GTX 1650 Max-Q, FP16 E5, batch 128, tối đa 96 token | 18,82 s tổng, gồm tải/lọc dữ liệu, mã hóa và fit head | VRAM 335,7 MiB cấp phát, 502,0 MiB giữ trước |
| Ngữ nghĩa Dual-View v2 sau khi nạp | GTX 1650 Max-Q chạy E5, 120 lượt với transcript | 18,97 ms/lượt trung bình, gồm encode và chấm ngữ nghĩa | VRAM 234,9 MiB cấp phát, 240,0 MiB giữ trước |
| Pipeline v2 trên tệp Myanmar 5,155 giây | Whisper và âm học trên CPU, E5 trên GTX 1650 Max-Q | 4,009 s lượt đầu đo, 3,84 s trung bình 3 lượt kế tiếp | — |
| Pipeline v2, kiểm thử CPU offline | 2 luồng, fixture 2,463 giây | 12,42 s nguội, 2,67–2,71 s ấm | RSS khoảng 1.759 MiB |

Log train CPU ghi thời gian từng công đoạn, thiếu tổng thời gian bao gồm chuẩn bị dữ liệu. Lượt GPU v2 dùng cấu hình và tập train khác v1 CPU, nên các phép đo trên chưa cho tỷ lệ tăng tốc CPU/GPU công bằng. Log hiện có đo độ trễ riêng nhánh E5, nhưng thiếu phép đo tách riêng AASIST-L, Whisper encoder, Whisper decoder, bước chấm probe và capture/resample trên cùng phần cứng. Độ trễ pipeline trong bảng được tính sau khi có đoạn thu, còn endpointing thêm thời gian đợi im lặng trước khi gửi request.

| Tệp trọng số/checkpoint | Phiên bản | Dung lượng chính xác |
| --- | --- | ---: |
| `AASIST-L.pth` | AASIST-L cục bộ | 426.428 byte |
| `model.safetensors` | Whisper Tiny, baseline | 151.061.672 byte |
| `model.safetensors` | Whisper-base | 290.403.936 byte |
| `model.safetensors` | multilingual-e5-small | 470.641.600 byte |
| `vi_whisper_probe.joblib` | `whisper-base-speech-mean-std-v1` | 24.420 byte |
| `vi_scam_text_probe.joblib` | v1 đầu, phiên 17:33 | 142.836 byte |
| `vi_scam_text_probe.joblib` | v1 có hard negatives, commit `7c46849` | 176.853 byte |
| `vi_scam_text_probe.joblib` | `e5-small-dual-view-scam-v2`, cây làm việc | 202.349 byte |

Kích thước backbone là tệp trọng số riêng, còn tokenizer và cấu hình có tệp riêng. SHA-256 của hai checkpoint probe trong cây làm việc khớp manifest hiện có. [Manifest và revision](../models/voice-checkpoints.json) · [Hướng dẫn mô hình](../models/README.md)

## 4. Bài học và hướng phát triển

1. **Domain shift trên M4A.** AASIST-L chấm 0,999 cho một bản họp nhóm thật ngay cả sau hiệu chuẩn. M4A là container và phiên kiểm thử đồng thời thay đổi nguồn giọng, kênh ghi và điều kiện nén. Để định lượng tác động riêng của codec, cần thu một bản PCM gốc cho từng người và tạo các biến thể AAC, MP3 và băng hẹp từ cùng waveform. Giữ tách người nói, nguồn thu và họ TTS/VC giữa train, dev và test. Báo EER, FPR ở ngưỡng khóa và recall giọng tổng hợp trung tính, gồm ảnh hưởng của giới hạn 0,69.
2. **Entity overfitting.** Luật cũ phụ thuộc địa danh, còn v2 nhận diện được một số lời mời tuyển dụng khi đổi địa danh và giữ điểm thấp với hội thoại hợp lệ cùng thực thể. Cần thêm bộ cặp đối chứng chỉ thay nơi chốn, tổ chức hoặc số tiền, cộng tập giữ riêng thực thể và mẫu câu. Trên cùng split, đo lần lượt câu gốc, câu che, Dual-View, centroid và top-3 để biết thành phần nào cải thiện tổng quát hóa. Ưu tiên kiểm tra các ca còn dưới ngưỡng để cải thiện recall 8/18 của validation v2.
3. **STT phonetic noise.** Prompt khôi phục được “mã OTP” ở một fixture, trong khi lỗi “phòng bán” gây báo nhầm và “miền ma” làm tên nơi chốn mất dấu hiệu. Thêm dữ liệu transcript lỗi từ bản thu, đối chiếu nguyên văn, STT và kết quả detector trên cùng clip. Đo tỷ lệ giữ được đơn vị ý định như yêu cầu đọc mã, chuyển tiền hay lời phủ định, cùng WER/CER theo vùng giọng và mức nhiễu.
4. **Mic pre-roll và clipping.** Im lặng ngắn giữa câu có thể gây cắt đuôi, còn khởi phát dưới ngưỡng có thể làm mất âm đầu. Phiên đầu sửa endpointing, phiên sau thêm vòng đệm và gain RMS có giới hạn. Tái kiểm tra bằng mic laptop, tai nghe, điện thoại, khoảng cách và mức nhiễu khác nhau. Đo đầu câu còn giữ được, số lần chia sai, tỷ lệ clip thiếu chất lượng và p50/p95 từ lúc bắt đầu nói đến lúc hiển thị cảnh báo. Mic ảo đã xác minh đường trình duyệt, mã hóa và API bằng tín hiệu phát lại. Chất lượng mic vật lý sau nâng cấp và luồng từ URL triển khai vẫn cần đo.

## 5. Dấu vết thực nghiệm

| Phiên 12/12/2026, UTC+7 | Session ID rút gọn | Dấu vết chính |
| --- | --- | --- |
| 09:37, 10:18, 10:37 | `01a2681d`, `01a26842`, `01a26854` | Chuẩn bị HTTP và nhánh hình ảnh trước khi bắt đầu voice |
| 11:41 | `01a2688e` | Nghiên cứu AASIST-L và thiết kế hai nhánh |
| 12:25 | `01a268b6` | Suy luận core offline, 11 test |
| 12:42 | `01a268c6` | HTTP/container, case OTP báo nhầm, 15 test |
| 13:12 | `01a268e1` | Whisper-base và hiệu chuẩn AASIST-L, `900d55d` |
| 15:03 | `01a26947` | Hybrid E5, benchmark 4 tệp và mic ảo, `8577390` / `5550438` |
| 16:17 | `01a2698b` | Probe codec, validation và benchmark HTTP, `25eeaa4` |
| 17:33 | `01a269d0` | Probe văn bản v1 đầu và validation đa nguồn |
| 18:26 | `01a26a01` | Hồi quy 7 tệp, hard negatives và endpointing, `7c46849` |
| 19:45 | `01a26a49` | V2 streaming, GPU, Dual-View và mic ảo |
Đối chiếu số liệu chi tiết với `/tmp/vi-probe-train-final.log`, `/tmp/vi-probe-baseline.log`, `/tmp/vi-probe-benchmark.log`, `/tmp/last-voice-{before,final}.jsonl`, `/tmp/last-voice-train.log` và đầu ra thực nghiệm trong session `01a26a49`. Các log tạm có thể hết hạn. Lệnh kiểm thử đã chạy ở các phiên gồm `PYTHONPATH=backend HF_HUB_OFFLINE=1 .venv/bin/python -m unittest discover -s backend/tests -v`, `HF_HUB_OFFLINE=1 .venv/bin/python models/provision_checkpoints.py`, `npm test` và `npm run build` trong frontend. Không có lượt huấn luyện hoặc benchmark mới cho báo cáo này. [README dự án](../README.md) · [Hợp đồng API](../backend/api/README.md)
