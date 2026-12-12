# Voice Detection v3 — Kế hoạch và checklist cho AI Coding Agents

**Ngân sách voice** · 60 phút chính, tối đa 120 phút kể cả bàn giao. Mốc 12 giờ 15 phút khi lập kế hoạch là thời gian chung của cả đội cho mọi hạng mục hackathon.

**Mục tiêu** · Giữ v2 ổn định cho demo, kiểm tra nhanh khả năng tổng quát hóa và xác định một cải tiến v3 đáng thử.

Đọc trước [báo cáo tiến hóa](voice-scam-evolution-report.md), [phân công nhóm](../README.md#phân-công-nhóm), [hướng dẫn model](../models/README.md) và [hợp đồng API](../backend/api/README.md).

## Cách nhận việc và bàn giao

- T là lúc bắt đầu phần voice. Ghi giờ Việt Nam, T+60 và T+120 vào nhật ký. Dùng chung đồng hồ khi đổi agent.
- Nhận việc bằng cách thêm một dòng nhật ký với ID, người phụ trách, trạng thái và phạm vi file. Dùng các trạng thái `doing`, `blocked`, `done`, `deferred`. Chỉ đánh dấu [x] khi có kết quả kiểm chứng. Nếu bị chặn, ghi nguyên nhân và chuyển sang việc độc lập.
- P0 là phần chính. P1 tùy chọn nếu lịch chung còn chỗ. Nếu trễ, giảm số mẫu và giữ thời gian bàn giao. Dừng ở T+120 hoặc sớm hơn theo lịch đội.
- Mỗi lần chạy ghi phiên bản code, thay đổi chưa commit liên quan, hash dữ liệu và checkpoint, seed, split, cấu hình, ngưỡng, thiết bị, lệnh và đường dẫn kết quả. Tách đầu ra theo run ID. Không ghi đè checkpoint hoặc manifest v2. Không đưa audio riêng tư hay transcript nhạy cảm vào Git.

| ID | Người / agent | Giờ bắt đầu → kết thúc | Trạng thái | File, lệnh, kết quả hoặc blocker | Bước tiếp |
|---|---|---|---|---|---|
| — | — | — | — | — | — |

## Căn cứ và cách đo

- Trên 40 câu validation trong [TSV](../models/vi_scam_text_examples.tsv), dùng số đơn vị tách bằng khoảng trắng làm điểm đã đạt ROC-AUC 0,975. Đây là dấu hiệu thiên lệch của bộ đo. Chưa xác định E5 có khai thác độ dài hay không.
- Theo [báo cáo §3.4](voice-scam-evolution-report.md), v2 phát hiện 8/18 câu dương và báo nhầm 1/22 câu âm ở 0,72. API dùng 0,70. Đánh giá chính tại 0,70 cho đường chạy hiện tại, ghi thêm 0,72 để đối chiếu lịch sử. Không diễn giải điểm là xác suất đã hiệu chuẩn.
- Giọng thật chủ yếu từ VIVOS, giọng giả từ OneVoice. Chỉ số codec trên cùng clip chưa chứng minh khả năng nhận ra engine mới. Điểm giọng sau giới hạn 0,69 cũng không đại diện cho năng lực âm học gốc.
- Các file Voice_test*, Myanmar, Campuchia, vay tiền, phỏng vấn và fixture từng dùng để chỉnh model chỉ dùng kiểm tra hồi quy. Không tính biến thể cùng nguồn là mẫu độc lập.

## Giờ đầu · P0 — bàn giao ở phút 60

- [ ] **A1 · Phút 00–10** Ghi trạng thái Git, checkpoint và cấu hình v2 đang chạy, kể cả thay đổi chưa commit. Chạy kiểm tra backend từ root theo báo cáo §5 bằng `PYTHONPATH=backend HF_HUB_OFFLINE=1 .venv/bin/python -m unittest discover -s backend/tests -v`. Nếu thiếu checkpoint, ghi blocker và tiếp tục kiểm tra dữ liệu.
- [ ] **B1 · Phút 10–25** Soạn 6–10 cặp câu mới gần nhau về từ vựng và độ dài nhưng khác ý định. Phủ yêu cầu OTP và lời cảnh báo, ép giữ bí mật, tuyển dụng, thanh toán hợp lệ, scam ngắn và hội thoại thường dài. Thêm hai biến thể chỉ đổi thực thể. Rà trùng với TSV và câu tham chiếu. Dùng làm tập dev chẩn đoán.
- [ ] **C1 · Phút 25–45** Dùng [đường suy luận hiện tại](../backend/src/voice_detector.py) chấm bộ dev. Ghi độ dài, nhãn, điểm luật, semantic và context. Đếm TP/FP/TN/FN ở 0,70, số cặp đúng cả hai câu và số lần đổi mức khi đổi thực thể. Chọn một nhóm lỗi ưu tiên. Không chỉnh luật hay ngưỡng theo từng câu.
- [ ] **D1 · Phút 45–55** Thử một file thường và một file rủi ro có sẵn qua /api/analyze. Ghi điểm từng nhánh, mức API và phân biệt thiếu chất lượng với model chưa sẵn sàng. Nếu API bị chặn, ghi lý do và kết quả kiểm tra trực tiếp nếu có.
- [ ] **D2 · Phút 55–60** Bàn giao nhật ký, bảng kết quả, tình trạng demo v2, phần cần thử trên mic thật và một giả thuyết cho v3. Nêu rõ giới hạn của tập nhỏ. **Mặc định dừng ở phút 60.**

## Giờ thứ hai · P1 — chỉ làm khi còn ngân sách

- [ ] **E1 · Phút 60–70** Chọn một thử nghiệm theo C1, chẳng hạn so Dual-View với chỉ câu gốc. Cố định dữ liệu, ngưỡng và các thành phần khác. Nếu có người độc lập, nhờ chuẩn bị thêm vài cặp kín để kiểm tra sau khi khóa cấu hình.
- [ ] **E2 · Phút 70–95** Chạy đối chứng trong script thử riêng, giữ nguyên bản demo. So với C1. Ưu tiên phương án tăng TP mà không tăng FP hoặc giảm FP mà không giảm TP, đồng thời số cặp đúng không giảm. Nếu có tập kín, chấm một lần và báo riêng.
- [ ] **F1 · Phút 95–110** Thử mic qua Vite → /api/analyze nếu có thiết bị. Đối chiếu lời chuẩn, transcript Whisper và kết quả API. Ghi rõ mic thật hay ảo, lỗi cắt câu, phiên âm và phân loại.
- [ ] **F2 · Phút 110–120** Chốt bảng so sánh, cập nhật nhật ký và bàn giao cho đội. Giữ v2 cho demo. Chuyển việc dở dang vào backlog. **Dừng ở phút 120.**

Việc thu dữ liệu diện rộng, huấn luyện backbone, đổi API và đánh giá nhiều engine chuyển sang sau cuộc thi. Đội phụ trách lịch diễn tập và nộp bài chung.

## Backlog v3 sau hackathon

Các mục dưới đây tiếp tục từ kết quả sprint. Giữ nguyên test kín đã mở làm tập hồi quy cho vòng sau và chuẩn bị test kín mới.

- [ ] **V3.0 · Đánh giá** Chuẩn hóa runner, chia nhóm theo kịch bản, tác giả, người nói và nguồn. Dùng fold theo nhóm cả khi hiệu chỉnh. Báo khoảng tin cậy 95% theo nhóm độc lập, kết quả nhóm yếu nhất và tỷ lệ không chấm được.
- [ ] **V3.1 · Dữ liệu** Mở rộng từ 1.000–1.500 mẫu được rà soát lên mục tiêu 6.000 mẫu gồm 1.500 scam, 1.500 bình thường, 1.000 âm khó, 500 cặp đối chứng và 1.000 transcript lỗi ASR. Theo dõi quan hệ bản gốc và biến thể. Đo riêng ảnh hưởng của SMS và VIVOS.
- [ ] **V3.2 · Ý định** Gán đa nhãn cho yêu cầu thông tin, tiền, áp lực, giả danh, bí mật, đe dọa, hứa thưởng, né xác minh và cảnh báo. So E5 tuyến tính với đầu phân loại hành vi, rủi ro và kịch bản. Lần lượt đo tác động masking, Dual-View, centroid, top-3, luật và OTP reference. Giữ riêng từng họ kịch bản để thử tổng quát hóa. Chỉ thử contrastive learning, PhoBERT hoặc LoRA khi có baseline ổn định.
- [ ] **V3.3 · Âm học** Bổ sung nhiều nguồn thật và TTS/VC có quyền sử dụng. Kiểm soát nội dung và kênh thu trên cặp PCM, AAC, MP3, 8 kHz, nhiễu và loa phát lại. Giữ riêng từng họ engine khi đánh giá. So AASIST-L, Whisper, WavLM hoặc Wav2Vec2 và ensemble học trọng số. Đo riêng tác động codec augmentation bằng hai lần train cùng split.
- [ ] **V3.4 · Hội thoại** So từng đoạn với cửa sổ 30–60 giây, ghép transcript rồi thử pooling embedding. Kiểm tra vai người nói, phủ định, trích dẫn và thời gian từ bằng chứng đầu tiên đến cảnh báo. Xóa bộ đệm khi kết thúc phiên.
- [ ] **V3.5 · Hiệu chuẩn và fusion** Tách điểm giọng gốc, ý định và cảnh báo tổng thể. So max và mô hình gộp có xét chất lượng audio, ASR, lịch sử. Đo Brier, ECE và precision ở tỷ lệ scam sát thực tế. Nếu đổi API, cập nhật hợp đồng với ví dụ hợp lệ, thành công, lỗi và kiểm tra cả frontend/backend.

### Mục tiêu nghiên cứu đề xuất

Các mốc này chưa phải kết quả đo hay điều kiện nộp hackathon. Chốt ngưỡng trên dev và calibration trước khi mở test.

| Phép đo | Mục tiêu |
|---|---:|
| Precision / recall scam trên test kín | ≥ 90% / ≥ 80% |
| Recall kịch bản chưa gặp | ≥ 65% |
| Báo nhầm hội thoại hợp lệ / giọng thật ngoài nguồn | Mỗi loại ≤ 5% |
| ROC-AUC / EER trên engine mới | ≥ 0,90 / ≤ 12% |
| Giữ đúng nhãn khi chỉ đổi thực thể không liên quan | ≥ 95% |
| Giảm recall do ASR so với transcript chuẩn | ≤ 10 điểm phần trăm |
| CPU ấm, clip 5 giây, p95 inference | ≤ 5 giây |
