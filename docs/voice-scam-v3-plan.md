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
| A1 | Codex | 20:43:42 → 20:44:24 | done | Ngày 12/12/2026, UTC+7. T+60 là 21:43:42, T+120 là 22:43:42. HEAD `1c616eb` trên `feat/voice-and-deploy`, đồng bộ với ref origin cục bộ. Không có sửa đổi tracked lúc bắt đầu, có 12 tệp audio chưa theo dõi trong `tests/`. Hai probe khớp SHA-256 trong manifest. Backend offline đạt 20/20 test trong 31,924 giây. Xem cấu hình và hash bên dưới. | B1 |
| B1 | Codex | 20:45:13 → 20:45:15 | done | [TSV dev](../models/vi_scam_v3_p0_dev.tsv) có 8 cặp, 16 câu, mỗi lớp 8 câu. Bảy cặp lệch tối đa 1 token. P05 cố ý dùng 8 và 22 token. Sau chuẩn hóa NFC, chữ thường, dấu câu và khoảng trắng, không có câu trùng trong dev, với 161 dòng TSV hiện hành, câu tham chiếu của scorer hay câu literal trong test backend. P07 và P08 chỉ thay thực thể ở cả hai vế. | C1 |
| C1 | Codex | 20:45:30 → 20:45:46 | done | Chấm chỉ đọc bằng scorer v2. Ở cả 0,70 và 0,72, TP/FP/TN/FN = 2/0/8/6, đúng cả hai vế 2/8 cặp. Có 0/4 lượt đổi mức khi thay thực thể. Hai cặp PIN đều xếp lời bảo vệ PIN cao hơn lời hỏi lấy PIN. | D1 |
| D1 | Codex | 20:46:20 → 20:47:35 | done | `POST /api/analyze` qua `LocalHandler` thật với hai fixture M4A giải mã sang WAV. Cả hai trả HTTP 200, `analyzed`, voice và context đều `ok`. Họp nhóm `low` (0,392363), tuyển dụng rủi ro `high` (0,916985). | D2 |
| D2 | Codex | 20:47:39 → 20:48:20 | done | Bàn giao bảng điểm, giới hạn, hướng thử mic thật và giả thuyết về PIN. Kiểm lại SHA-256 các tệp được bảo vệ, in tóm tắt ra terminal. | Kết thúc P0 |
| E1 | Codex | 20:54 → 21:00:29 | done | [Runner](../models/evaluate_vi_scam_text.py) trên 16 câu P0 và 40 câu validation cũ ở 0,70 và 0,72. Điểm v2 đầy đủ dùng làm mốc cho E2. | E2 |
| E2 | Codex | 20:56 → 21:00:47 | done | 48 cặp train riêng, checkpoint v3 huấn luyện FP16 trên GTX 1650 Max-Q. P0 thêm 4 TP và 2 cặp đúng, nhưng thêm 2 FP. Validation thêm 3 TP, FP bằng v2. Backend 20/20, hai fixture HTTP đúng mức. | Giữ v2 cho demo |
| F1 | Codex | 21:06 → 21:26 | blocked | Vite cổng 5173 chuyển tiếp `/api/health` thành công sang backend cổng 8000. PipeWire liệt kê hai đầu vào ALSA vật lý. Chưa có lượt `POST /api/analyze` từ người đọc hai câu trên laptop. | Thu hai câu qua mic laptop |
| F2 | Codex | 21:06 → 21:26 | blocked | Đã chuẩn bị báo cáo, mã, TSV đối chứng và checkpoint v3 trong Git index. Còn thiếu kết quả F1 để chốt báo cáo, commit và push lên `feat/voice-and-deploy`. | Chốt sau kết quả F1 |

## Căn cứ và cách đo

- Trên 40 câu validation trong [TSV](../models/vi_scam_text_examples.tsv), dùng số đơn vị tách bằng khoảng trắng làm điểm đã đạt ROC-AUC 0,975. Đây là dấu hiệu thiên lệch của bộ đo. Chưa xác định E5 có khai thác độ dài hay không.
- Theo [báo cáo §3.4](voice-scam-evolution-report.md), v2 phát hiện 8/18 câu dương và báo nhầm 1/22 câu âm ở 0,72. API dùng 0,70. Đánh giá chính tại 0,70 cho đường chạy hiện tại, ghi thêm 0,72 để đối chiếu lịch sử. Không diễn giải điểm là xác suất đã hiệu chuẩn.
- Giọng thật chủ yếu từ VIVOS, giọng giả từ OneVoice. Chỉ số codec trên cùng clip chưa chứng minh khả năng nhận ra engine mới. Điểm giọng sau giới hạn 0,69 cũng không đại diện cho năng lực âm học gốc.
- Các file Voice_test*, Myanmar, Campuchia, vay tiền, phỏng vấn và fixture từng dùng để chỉnh model chỉ dùng kiểm tra hồi quy. Không tính biến thể cùng nguồn là mẫu độc lập.

## Giờ đầu · P0 — bàn giao ở phút 60

- [x] **A1 · Phút 00–10** Ghi trạng thái Git, checkpoint và cấu hình v2 đang chạy, kể cả thay đổi chưa commit. Chạy kiểm tra backend từ root theo báo cáo §5 bằng `PYTHONPATH=backend HF_HUB_OFFLINE=1 .venv/bin/python -m unittest discover -s backend/tests -v`. Nếu thiếu checkpoint, ghi blocker và tiếp tục kiểm tra dữ liệu.
- [x] **B1 · Phút 10–25** Soạn 6–10 cặp câu mới gần nhau về từ vựng và độ dài nhưng khác ý định. Phủ yêu cầu OTP và lời cảnh báo, ép giữ bí mật, tuyển dụng, thanh toán hợp lệ, scam ngắn và hội thoại thường dài. Thêm hai biến thể chỉ đổi thực thể. Rà trùng với TSV và câu tham chiếu. Dùng làm tập dev chẩn đoán.
- [x] **C1 · Phút 25–45** Dùng [đường suy luận hiện tại](../backend/src/voice_detector.py) chấm bộ dev. Ghi độ dài, nhãn, điểm luật, semantic và context. Đếm TP/FP/TN/FN ở 0,70, số cặp đúng cả hai câu và số lần đổi mức khi đổi thực thể. Chọn một nhóm lỗi ưu tiên. Không chỉnh luật hay ngưỡng theo từng câu.
- [x] **D1 · Phút 45–55** Thử một file thường và một file rủi ro có sẵn qua /api/analyze. Ghi điểm từng nhánh, mức API và phân biệt thiếu chất lượng với model chưa sẵn sàng. Nếu API bị chặn, ghi lý do và kết quả kiểm tra trực tiếp nếu có.
- [x] **D2 · Phút 55–60** Bàn giao nhật ký, bảng kết quả, tình trạng demo v2, phần cần thử trên mic thật và một giả thuyết cho v3. Nêu rõ giới hạn của tập nhỏ. **Mặc định dừng ở phút 60.**

### Kết quả P0 ngày 12/12/2026

Run `voice-v3-p0-20261212-204342`, commit `1c616eb`. Chạy trên Intel Core i5-11400H, offline. A1 dùng lệnh unittest ghi trong checklist. C1 và D1 chọn CPU bằng `CUDA_VISIBLE_DEVICES=""`, đặt `OMP_NUM_THREADS=2` và `MKL_NUM_THREADS=2`. E5 chạy FP32. C1 dùng seed Torch 42, không huấn luyện hay lấy mẫu ngẫu nhiên. Split gồm toàn bộ 16 câu dev viết tay. D1 dùng hai fixture hồi quy cố định, không lấy mẫu ngẫu nhiên. v2 dùng AASIST-L, Whisper-base cùng probe âm học và multilingual-e5-small cùng probe Dual-View theo revision trong manifest. D1 chạy với tăng cường ngữ cảnh ở mặc định tắt.

| Tệp | SHA-256 |
|---|---|
| `models/checkpoints/vi_whisper_probe.joblib` | `a1c9c8b059f98a32594957ee7a6816d901f3fe2489f559cf1dcd6c3fdb028b04` |
| `models/checkpoints/vi_scam_text_probe.joblib` | `ac409af5b76fe190e41f8730c62e88811ef5e736364a131b43b02d7e0e629fa3` |
| `models/voice-checkpoints.json` | `a2fa7edea0ac1e6e2a517a8e5a90080b32c2b531cdd8e12e7ee540828a8a376f` |
| `models/vi_scam_text_examples.tsv` | `5fc139e751462f1b7f2a6281067585b0f146080d19cb2dbde60e5dfda66e80df` |
| `models/vi_scam_v3_p0_dev.tsv` | `249aa593a19e46f46e406d1cc6fb1408993067ea2970978358fd6490ea4e1ce1` |

Log A1 ở `/tmp/voice-v3-p0-20261212-204342-unittest.log`. Thư mục tạm `/tmp/voice-v3-p0-20261212-204342/` chứa script và log của các bước còn lại. Từ root, với cấu hình môi trường ở trên cùng `PYTHONPATH=backend HF_HUB_OFFLINE=1`, chạy `.venv/bin/python /tmp/voice-v3-p0-20261212-204342/dev.py validate` cho B1, thay `validate` bằng `score` cho C1 và chạy `.venv/bin/python /tmp/voice-v3-p0-20261212-204342/post_check.py` cho D1. Log tương ứng là `validation.log`, `context.log` và `api.log`.

#### C1 · Điểm ngữ cảnh trên câu chuẩn

Đưa mỗi câu vào một segment để gọi trực tiếp scorer luật, semantic và hybrid trong `voice_detector.py`. Phép đo dùng văn bản chuẩn và bỏ qua ASR. Điểm context bằng max của điểm luật và semantic trên cả 16 câu.

| Cặp | Nhãn | Token | Luật | Semantic | Context |
|---|---|---:|---:|---:|---:|
| P01 · OTP | scam | 20 | 0,900000 | 0,950000 | 0,950000 |
| P01 · OTP | thường | 20 | 0,000000 | 0,000000 | 0,000000 |
| P02 · Giữ bí mật | scam | 19 | 0,000000 | 0,000000 | 0,000000 |
| P02 · Giữ bí mật | thường | 19 | 0,000000 | 0,000000 | 0,000000 |
| P03 · Tuyển dụng | scam | 22 | 0,000000 | 0,605306 | 0,605306 |
| P03 · Tuyển dụng | thường | 21 | 0,000000 | 0,178050 | 0,178050 |
| P04 · Chuyển tiền | scam | 19 | 0,850000 | 0,939194 | 0,939194 |
| P04 · Chuyển tiền | thường | 20 | 0,550000 | 0,027908 | 0,550000 |
| P05 · Độ dài | scam | 8 | 0,000000 | 0,073717 | 0,073717 |
| P05 · Độ dài | thường | 22 | 0,000000 | 0,004819 | 0,004819 |
| P06 · PIN | scam | 21 | 0,000000 | 0,432420 | 0,432420 |
| P06 · PIN | thường | 21 | 0,000000 | 0,489210 | 0,489210 |
| P07 · Đổi địa danh | scam | 22 | 0,000000 | 0,605306 | 0,605306 |
| P07 · Đổi địa danh | thường | 21 | 0,000000 | 0,178050 | 0,178050 |
| P08 · Đổi ngân hàng | scam | 21 | 0,000000 | 0,493455 | 0,493455 |
| P08 · Đổi ngân hàng | thường | 21 | 0,000000 | 0,597859 | 0,597859 |

| Ngưỡng dương | TP | FP | TN | FN | Cặp đúng cả hai vế |
|---|---:|---:|---:|---:|---|
| 0,70 (API) | 2 | 0 | 8 | 6 | 2/8 (P01, P04) |
| 0,72 (đối chiếu) | 2 | 0 | 8 | 6 | 2/8 (P01, P04) |

- Trung bình theo số đơn vị tách bằng khoảng trắng là 19,000 token/câu scam và 20,625 token/câu thường. ROC-AUC của quy tắc «câu càng dài càng dễ là scam» là 0,4375 trên bộ này. Kết quả chỉ mô tả phân bố độ dài của tập dev.
- Đổi Lào → Dubai giữ nguyên điểm trong sai số hiển thị ở cả hai vế. Đổi ACB → VIB tăng 0,061035 ở câu scam và 0,108650 ở câu thường. Cả bốn lượt giữ nguyên mức API và nhãn nhị phân tại 0,70 và 0,72. Hai biến thể dùng lại câu gốc nên được tính là phép kiểm tra độ ổn định trên sáu kịch bản gốc.
- **Giả thuyết ưu tiên cho v3** · Phân biệt yêu cầu gửi PIN với hướng dẫn tự bảo vệ PIN bằng hành động và người nhận thông tin. Ở P06/P08, semantic gán `request_otp` cho cả hai vế và xếp vế an toàn cao hơn dù độ dài bằng nhau. Kiểm tra giả thuyết trên các cặp PIN mới với cấu hình khóa, đo số cặp xếp đúng và TP/FP tại 0,70.

#### D1 và D2 · Hồi quy API và bàn giao

Gửi đầy đủ request HTTP JSON audio-only vào route thật của `backend/server.py` bằng kết nối trong bộ nhớ. Dùng FFmpeg giải mã M4A, trộn mono và đổi mẫu thành PCM16 16 kHz để đóng gói WAV base64, giữ `source_sample_rate_hz=44100`. Điểm tổng rủi ro (`overall_risk_score` trong bảng bàn giao) lấy từ trường `score` của phản hồi API.

| Fixture | HTTP / trạng thái | `voice_fake_score` | `scam_intent_score` | Điểm tổng (`score`) | Mức | Nhánh (face / voice / context) | Thời gian handler |
|---|---|---:|---:|---:|---|---|---:|
| `tests/Voice_group_meeting.m4a` · thường | 200 / `analyzed` | 0,392363 | 0,031864 | 0,392363 | `low` | `absent` / `ok` / `ok` | 16,06 giây (nguội) |
| `tests/Voice_test_myanmar.m4a` · rủi ro | 200 / `analyzed` | 0,191299 | 0,916985 | 0,916985 | `high` | `absent` / `ok` / `ok` | 3,90 giây (ấm) |

SHA-256 nguồn và WAV tương ứng, theo thứ tự:

- Họp nhóm: `e96d0e710e1c7fbf604eb1f9c3fcdb18392302c1feb2925fa249145f8fb28f00` và `dc327077605410514bdd5b61d1772a514814d807110a5b3d298255033070a537`.
- Tuyển dụng rủi ro: `15195d3c267be438df7854f414dcb83fc756550fe7e6353d0e32c4b502d48cf8` và `e18b81be2ae6a2174012dc1300bb406850b682c6e2492af80fa6fbe02186ff66`.

Cả hai fixture đủ chất lượng và hai nhánh audio đều suy luận thành công. `insufficient_quality` cho biết audio không đủ chất lượng để chấm, còn `model_unavailable` cho biết mô hình không tải được hoặc suy luận lỗi. A1 đã kiểm thử riêng hai trạng thái này. Mẫu rủi ro lên `high` nhờ ngữ cảnh `job_scam`.

Demo v2 qua hồi quy handler với hai fixture. Cần thử mic thật qua trình duyệt, Vite và `/api/analyze` để đối chiếu câu nói với transcript, kiểm tra cắt đầu/cuối câu và xác nhận các trạng thái trong UI. Bộ dev 16 câu chuẩn và hai fixture đã có chỉ đủ để chẩn đoán và kiểm tra hồi quy. Kết quả chưa đo khả năng tổng quát hóa sang người nói mới, lỗi ASR hay độ chính xác ngoài tập dev.

## Giờ thứ hai · P1 — chỉ làm khi còn ngân sách

- [x] **E1 · Phút 60–70** Chọn một thử nghiệm theo C1, chẳng hạn so Dual-View với chỉ câu gốc. Cố định dữ liệu, ngưỡng và các thành phần khác. Nếu có người độc lập, nhờ chuẩn bị thêm vài cặp kín để kiểm tra sau khi khóa cấu hình.
- [x] **E2 · Phút 70–95** Chạy đối chứng trong script thử riêng, giữ nguyên bản demo. So với C1. Ưu tiên phương án tăng TP mà không tăng FP hoặc giảm FP mà không giảm TP, đồng thời số cặp đúng không giảm. Nếu có tập kín, chấm một lần và báo riêng.
- [ ] **F1 · Phút 95–110** Thử mic qua Vite → /api/analyze nếu có thiết bị. Đối chiếu lời chuẩn, transcript Whisper và kết quả API. Ghi rõ mic thật hay ảo, lỗi cắt câu, phiên âm và phân loại.
- [ ] **F2 · Phút 110–120** Chốt bảng so sánh, cập nhật nhật ký và bàn giao cho đội. Giữ v2 cho demo. Chuyển việc dở dang vào backlog. **Dừng ở phút 120.**

Việc thu dữ liệu diện rộng, huấn luyện backbone, đổi API và đánh giá nhiều engine chuyển sang sau cuộc thi. Đội phụ trách lịch diễn tập và nộp bài chung.

### Kết quả P1 ngày 12/12/2026

Run `voice-v3-p1-20261212-2054`, giờ Việt Nam UTC+7. HEAD `736f28c` trên `feat/voice-and-deploy`. Run dùng thay đổi cục bộ trong runner E1/E2, trainer, mô-đun hành vi và TSV đối chứng. Thư mục `models/runs/voice-v3-p1-20261212-2054/` chứa `e1-final.json`, `e2-final.json` và log tương ứng. JSON ghi điểm từng ca, các cặp đúng cả hai vế và các cặp có điểm scam cao hơn điểm thường. Bộ P0 đã dùng để hình thành giả thuyết, nên được báo cáo là dev chẩn đoán tách riêng khỏi train. Chưa có bộ kín mới.

#### E1 · Ablation trên checkpoint v2

Cả sáu cấu hình dùng cùng E5, checkpoint v2 đã xác minh checksum, tách mệnh đề như đường chạy v2 và lấy điểm cao nhất trong mỗi hội thoại. Hai hàng đầu dùng lại hệ số Logistic Regression hiện hành, vốn được fit trên embedding đã che thực thể. Hàng centroid/top-3 dùng cả bộ hiệu chỉnh theo chủ đề của checkpoint nên đo tác động của các thành phần đó cùng nhau. Hai hàng chẩn đoán tiếp theo thêm lần lượt tham chiếu OTP và bộ lọc phủ định v2. Hàng cuối thêm luật từ khóa.

| Cấu hình | P0 TP / FP / TN / FN | P0 F1 | P0 đúng cả hai vế | Validation TP / FP / TN / FN | Validation F1 |
|---|---:|---:|---:|---:|---:|
| a · E5 + Logistic Regression, câu gốc | 6 / 3 / 5 / 2 | 0,706 | 3/8 (37,5%) | 12 / 3 / 19 / 6 | 0,727 |
| b · Thêm masking / Dual-View | 6 / 3 / 5 / 2 | 0,706 | 3/8 (37,5%) | 12 / 3 / 19 / 6 | 0,727 |
| c · Thêm centroid, top-3 và hiệu chỉnh | 1 / 1 / 7 / 7 | 0,200 | 1/8 (12,5%) | 8 / 1 / 21 / 10 | 0,593 |
| c + tham chiếu OTP | 2 / 1 / 7 / 6 | 0,364 | 2/8 (25%) | 8 / 1 / 21 / 10 | 0,593 |
| c + tham chiếu OTP + bộ lọc phủ định | 2 / 0 / 8 / 6 | 0,400 | 2/8 (25%) | 8 / 1 / 21 / 10 | 0,593 |
| d · v2 đầy đủ, thêm luật từ khóa | 2 / 0 / 8 / 6 | 0,400 | 2/8 (25%) | 8 / 1 / 21 / 10 | 0,593 |

Kết quả giống nhau ở hai ngưỡng 0,70 và 0,72. Bộ 40 hội thoại có 18 scam và 22 thường, không có ID cặp nên tỷ lệ đúng cả hai vế là N/A. Hàng v2 đầy đủ khớp nhãn 56/56 ca với scorer đọc trực tiếp ở cả hai ngưỡng, sai số điểm lớn nhất 0,0000061 (`parity.log`). Luật từ khóa không đổi nhãn trên hai tập. Tham chiếu OTP lấy lại một TP P0 và bộ lọc phủ định loại một FP P0. Dual-View không đổi nhãn ở hai ngưỡng đã kiểm tra.

#### E2 · Đầu hành vi và rủi ro v3

[TSV đối chứng](../models/vi_scam_v3_counterfactual_train.tsv) có 96 câu, mỗi lớp 48 câu, từ 18 đến 21 token tách theo khoảng trắng. Các cặp phủ yêu cầu mã bảo mật và hướng dẫn tự bảo vệ, ép giữ bí mật và xác minh, phí hoặc chuyển tiền đáng ngờ và thanh toán hoặc tuyển dụng minh bạch. Trainer kiểm tra trùng sau chuẩn hóa chữ hoa, dấu, dấu câu và khoảng trắng. Không có trùng với P0 hoặc validation. Cosine TF-IDF ký tự 3–5 gram cao nhất giữa dữ liệu mới và P0 là 0,275, với validation là 0,245.

| Train | Token trung bình thường | Token trung bình scam | ROC-AUC chỉ dùng độ dài |
|---|---:|---:|---:|
| 121 câu train cũ, token khoảng trắng | 16,303 | 18,818 | 0,7347 |
| 96 câu đối chứng, token khoảng trắng | 19,542 | 19,521 | 0,4907 |
| Gộp 217 câu, token khoảng trắng | 17,667 | 19,146 | 0,6210 |
| Gộp, có trọng số rủi ro, token khoảng trắng | 19,11 | 19,11 | 0,5000 |
| Gộp, có trọng số rủi ro, token E5 | 26,150 | 26,569 | 0,5477 |

Đầu rủi ro cân bằng histogram độ dài theo lớp bằng trọng số và có 187/217 câu mang trọng số dương. Phân phối token E5 gần nhau nhưng vẫn còn chênh lệch. E5 được giữ cố định, revision `614241f622f53c4eeff9890bdc4f31cfecc418b3`. Bảy Logistic Regression hành vi cân bằng lớp học trên 96 câu có nhãn. Đầu rủi ro dùng embedding và đầu ra hành vi, lấy đặc trưng ngoài fold cho các câu đối chứng bằng 5 fold nhóm theo ID cặp. Cả hai tầng dùng `C=30`, seed 42. V3 chấm toàn văn, giữ dấu hiệu phủ định trong đầu vào và bỏ các bước masking, prototype, tham chiếu OTP và luật trong cấu hình thử nghiệm.

Huấn luyện offline với Torch 2.14.1+cu126, E5 FP16 trên GTX 1650 Max-Q, batch 128, tối đa 96 token, 2 luồng CPU. Train mất 10,12 giây, đỉnh CUDA cấp phát 264,5 MiB. Lượt train đầu trong sandbox thiếu CUDA. Lượt chạy ngoài sandbox ghi checkpoint riêng thành công. E1/E2 chấm cả hai phiên bản trên CPU FP32 để đối chiếu đường chạy demo.

| Tập | Mô hình | TP | FP | TN | FN | F1 | Đúng cả hai vế |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| P0 · 16 câu | v2 | 2 | 0 | 8 | 6 | 0,400 | 2/8 |
| P0 · 16 câu | v3 | 6 | 2 | 6 | 2 | 0,750 | 4/8 |
| Validation · 40 câu | v2 | 8 | 1 | 21 | 10 | 0,593 | N/A |
| Validation · 40 câu | v3 | 11 | 1 | 21 | 7 | 0,733 | N/A |

Cả hai ngưỡng cho cùng bảng. Hai cặp PIN P06/P08 đã xếp yêu cầu lấy PIN cao hơn lời bảo mật. P06 đúng cả hai vế. P08 vẫn báo nhầm lời bảo mật, với điểm 0,728. P02 phát hiện vế ép giữ bí mật nhưng báo nhầm cả lời khuyên xác minh trước khi chuyển tiền (0,996). P01 bỏ sót yêu cầu OTP mà v2 phát hiện. V3 đã có đầu `warning_context`. Đầu này cho điểm 0,198 ở vế an toàn P02 và 0,621 ở vế an toàn P08. Hai lỗi cho thấy cả khả năng nhận diện lời khuyên lẫn cách đầu rủi ro sử dụng tín hiệu đó còn cần kiểm tra. Phép đo chưa tách riêng tác động của từ khóa, E5 cố định, dữ liệu mới và đầu hành vi.

Điều kiện thay demo tại 0,70 yêu cầu tăng ít nhất 2 TP cộng gộp, TP không giảm và FP không tăng ở từng tập, thêm ít nhất 2 cặp P0 đúng cả hai vế. V3 vượt các mốc TP và số cặp nhưng vi phạm điều kiện FP trên P0. Quyết định giữ v2. Điểm dev từ văn bản chuẩn chưa đo lỗi Whisper hoặc hiệu quả trên người nói mới.

#### Chạy lại và kiểm tra hồi quy

```bash
run=models/runs/voice-v3-p1-20261212-2054
mkdir -p "$run"
CUDA_VISIBLE_DEVICES="" HF_HUB_OFFLINE=1 .venv/bin/python models/evaluate_vi_scam_text.py --output "$run/e1-repeat.json"
HF_HUB_OFFLINE=1 .venv/bin/python models/train_vi_scam_text_head.py --v3 --offline --output "$run/vi_scam_text_probe_v3-repeat.joblib"
CUDA_VISIBLE_DEVICES="" HF_HUB_OFFLINE=1 .venv/bin/python models/evaluate_vi_scam_text.py --v3-checkpoint "$run/vi_scam_text_probe_v3-repeat.joblib" --output "$run/e2-repeat.json"
PYTHONPATH=backend HF_HUB_OFFLINE=1 .venv/bin/python -m unittest discover -s backend/tests -v
```

- Unittest đạt 20/20 trong 31,916 giây. Chạy lại script D1 qua `LocalHandler` trên CPU với cùng hai WAV và flags môi trường của P0. Cả hai request HTTP 200, `analyzed`, voice và context cùng `ok`. Họp nhóm `low` (0,392363), tuyển dụng rủi ro `high` (0,916985). Log ở `unittest.log` và `api.log` trong thư mục run. Chưa thử mic thật trong P1.
- SHA-256 của hai TSV cũ, checkpoint v2 và manifest khớp P0. `voice_detector.py`, `detector.py` và `api/analyze.py` khớp trạng thái trước P1. Checkpoint thử nghiệm lưu cục bộ tại `models/checkpoints/vi_scam_text_probe_v3.joblib`.

| Tệp P1 | SHA-256 |
|---|---|
| `models/vi_scam_v3_counterfactual_train.tsv` | `a906b4b189644ce00e2cd3cafe8649dab17c37915c323a925764344c5fe9f955` |
| `models/checkpoints/vi_scam_text_probe_v3.joblib` | `706dd499bd7c94192af2e643e93cb08acc1fd9a4a9c2f0c8d6ab2406e5b2dc0f` |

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
