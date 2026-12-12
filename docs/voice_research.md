# Thiết kế Module Phát hiện Giọng nói Giả mạo trên CPU trong 24 Giờ: Tổng hợp Kỹ thuật từ Nghiên cứu Anti-Spoofing

Với ràng buộc triển khai một module phát hiện cuộc gọi giả mạo giọng nói (Deepfake Voice) chạy trên CPU trong vòng 24 giờ, kiến trúc hệ thống phải giải quyết đồng thời hai bài toán: duy trì độ chính xác trước các biến dạng của cuộc gọi thoại thực tế và kiểm soát chặt chẽ chi phí tính toán. Báo cáo này tổng hợp các bằng chứng thực nghiệm từ bảy nghiên cứu cốt lõi (bao gồm AASIST, đặc trưng Whisper trong phát hiện Deepfake, ProSDD, cùng các kết quả chuẩn hóa của ASVspoof 2021 và ASVspoof 5) để đánh giá lựa chọn mô hình, quy trình tiền xử lý, kiến trúc lai và danh mục mã nguồn mở khả dụng. Những khoảng trống mà tài liệu nghiên cứu chưa đo lường trực tiếp — như độ trễ suy luận tính bằng mili-giây trên CPU, nhánh nhận dạng từ khóa từ văn bản và đường dẫn checkpoint dựng sẵn trên Hugging Face/ONNX — được tách bạch rõ ràng khỏi các số liệu thực nghiệm đã kiểm chứng.

---

## 1. So sánh các hướng tiếp cận cốt lõi: Độ chính xác và Chi phí chạy CPU

Việc lựa chọn kiến trúc âm học quyết định trực tiếp khả năng hoàn thiện hệ thống trong 24 giờ trên phần cứng CPU. Các tài liệu nghiên cứu hiện tại báo cáo chi tiết về số lượng tham số, kích thước mô hình và tỷ lệ lỗi ngang bằng (Equal Error Rate — EER) hoặc hàm chi phí phát hiện tối thiểu (min t-DCF, minDCF), nhưng không cung cấp phép đo độ trễ trực tiếp trên CPU. Do đó, khả năng chạy trên CPU được đánh giá thông qua quy mô tham số, cấu trúc tính toán và mức độ linh hoạt khi đóng băng hoặc tinh chỉnh mô hình.

Bảng dưới đây đối chiếu ba hướng tiếp cận chính dựa trên các thông số thực nghiệm được ghi nhận trong nghiên cứu về AASIST, hệ thống BUT tại ASVspoof 5, ProSDD và đặc trưng Whisper của Kawa cùng cộng sự.

| Hướng tiếp cận | Quy mô tham số & Kích thước | Độ chính xác chuẩn (In-domain) | Khả năng tổng quát hóa (OOD / Thực tế) | Đánh giá khả năng chạy CPU (24h) |
| :--- | :--- | :--- | :--- | :--- |
| **AASIST / AASIST-L** | 297K (AASIST) và 85K / 332 KB (AASIST-L) | Rất cao trên ASVspoof 2019 LA: 0,83% EER (AASIST) và 0,99% EER (AASIST-L) | Suy giảm mạnh khi gặp codec, nhiễu thực tế và bộ lọc đối kháng: 29,12% EER trên ASVspoof 5; 35,53% trên ASVspoof 2024 | Rất nhẹ, phù hợp suy luận tốc độ cao trên CPU và thiết bị nhúng (có thể giảm nửa dung lượng với half-precision) |
| **Wav2Vec2 / XLS-R (SSL)** | Lớn (hàng chục đến hàng trăm triệu tham số; XLS-R dùng vector ngữ cảnh 1024 chiều) | Cao khi kết hợp pooling tốt: Wav2Vec2 Base + MHFA đạt 3,300% EER trên ASVspoof 5 dev | Tổng quát hóa mạnh nhất: XLSR-SLS đạt 3,04% EER trên ASVspoof 2021; ProSDD đạt 3,70% trên EmoFake và 7,38% trên ASVspoof 2024 | Chi phí tính toán cao trên CPU do kiến trúc Transformer sâu (24 tầng ở XLS-R); cần đóng băng backbone hoặc nén mô hình |
| **Whisper-based features (`tiny.en`)** | Encoder `tiny.en` có 7,63M tham số; bộ phân loại đi kèm rất nhẹ (MesoNet 28,5K; SpecRNet 278K) | Đạt EER thấp khi huấn luyện cùng miền (như ASVspoof 2021 DF) | Cải thiện 21% EER trên tập In-The-Wild: MesoNet + Whisper (tuned) + MFCC đạt 0,2672 EER (so với 0,3394 của RawNet2) | Cân bằng tốt cho CPU; encoder `tiny.en` đủ nhỏ để huấn luyện và suy luận nhanh, nhưng khung đầu vào 30 giây cần chiến lược đệm phù hợp |

### 1.1. AASIST và biến thể siêu nhẹ AASIST-L

Theo nghiên cứu đề xuất AASIST, kiến trúc này xử lý trực tiếp dạng sóng thô (khoảng 4 giây, tương ứng 64.600 mẫu) thông qua bộ mã hóa RawNet2 kết hợp các tầng chú ý đồ thị không đồng nhất (HS-GAL) và phép toán đồ thị cực đại (MGO) để nắm bắt dấu vết giả mạo ở cả miền phổ và miền thời gian. Phiên bản tiêu chuẩn chỉ có 297K tham số, đạt 0,83% EER và 0,0275 min t-DCF trên tập đánh giá ASVspoof 2019 LA. Đáng chú ý hơn cho bài toán CPU là biến thể AASIST-L với 85K tham số (dung lượng 332 KB, giảm một nửa khi suy luận ở độ chính xác bán phần half-precision), vẫn đạt 0,99% EER và vượt qua mọi hệ thống đơn lẻ khác trên cùng tập dữ liệu.

Tuy nhiên, điểm yếu chí mạng của AASIST là độ nhạy cảm với sự dịch chuyển phân phối ngoài thực tế. Kết quả đánh giá chuẩn của ASVspoof 5 cho thấy EER của AASIST (mô hình B02) tăng vọt lên 29,12% trên dữ liệu thu thập đại chúng (25,28% khi không nén và 30,61% khi có nén codec), đồng thời suy giảm nghiêm trọng trước các bộ lọc đối kháng Malafide (EER lên tới 50,02% ở mẫu A18) và giọng nói biểu cảm (31,06% EER trên EmoSpoof-TTS theo báo cáo của ProSDD).

### 1.2. Tinh chỉnh Wav2Vec2 và XLS-R

Các mô hình học tự giám sát (SSL) như Wav2Vec 2.0 và XLS-R thống trị về khả năng tổng quát hóa nhờ được tiền huấn luyện trên lượng lớn dữ liệu giọng nói đa dạng. Tại thử nghiệm điều kiện mở của ASVspoof 5 do nhóm BUT thực hiện, khi giữ nguyên trọng số (đóng băng) các mô hình SSL phiên bản Base và chỉ huấn luyện lớp tổng hợp chú ý đa đầu (MHFA — 64 heads), Wav2Vec2 đạt 3,300% EER (0,0848 minDCF), vượt xa các kiến trúc SSL khác cùng điều kiện như WavLM (6,881%), Data2vec (8,400%) và HuBERT (11,164%). Khi hợp nhất Wav2Vec2 + MHFA với WavLM và ResNet18, hệ thống đạt 9,28% EER trên tập đánh giá đầy thử thách của ASVspoof 5.

Đối với biến thể đa ngôn ngữ XLS-R, nghiên cứu ProSDD chứng minh rằng việc tiền huấn luyện có giám sát trên giọng nói thật để học cấu trúc ngữ điệu theo người nói giúp XLS-R (kết hợp một bộ phân loại tuyến tính rất nhẹ gồm Mean Pooling, tầng tuyến tính, ReLU và Dropout) giảm EER trên ASVspoof 2024 từ 25,43% (XLSR-SLS) xuống 16,14% khi huấn luyện từ ASVspoof 2019, và từ 39,62% xuống 7,38% khi huấn luyện trên ASVspoof 2024. Dù độ chính xác vượt trội, rào cản lớn nhất của XLS-R trên CPU trong 24 giờ là kích thước mô hình lớn (cấu trúc Transformer 24 tầng với vector ẩn 1024 chiều), khiến tốc độ suy luận CPU chậm hơn nhiều lần so với AASIST-L nếu không có bước lượng tử hóa hoặc chưng cất tri thức.

### 1.3. Đặc trưng dựa trên Whisper (`tiny.en` encoder)

Nghiên cứu của Kawa và cộng sự khai thác bộ mã hóa (encoder) của Whisper — vốn được huấn luyện trên 680.000 giờ âm thanh đa dạng tiếng ồn và giọng điệu — làm bộ trích xuất đặc trưng đầu vào cho các bộ phân loại gọn nhẹ như MesoNet (28.486 tham số), SpecRNet (277.963 tham số) và LCNN (467.425 tham số). Để đảm bảo tính khả thi trong sản xuất và huấn luyện trong khoảng 24 giờ trên một GPU đơn lẻ, nhóm nghiên cứu sử dụng phiên bản nhỏ nhất là `tiny.en` (encoder có 7.632.384 tham số).

Kết quả trên tập dữ liệu thực tế In-The-Wild cho thấy đặc trưng Whisper giải quyết rất tốt bài toán quá khớp (overfitting) so với đặc trưng phổ truyền thống. Khi đóng băng encoder Whisper, SpecRNet giảm EER từ 0,5184 (LFCC) và 0,6897 (MFCC) xuống 0,3644; LCNN giảm từ 0,7756 (LFCC) xuống 0,3567. Khi mở khóa để tinh chỉnh (fine-tune) Whisper kết hợp ghép nối với MFCC trên kiến trúc MesoNet siêu nhẹ, EER giảm xuống còn 0,2672 — cải thiện 21% so với mốc 0,3394 của RawNet2. Điểm đánh đổi duy nhất về thiết kế là encoder của Whisper đòi hỏi đầu vào cố định 30 giây, buộc hệ thống phải đệm lặp lại hoặc cắt xén dữ liệu nếu xử lý các đoạn hội thoại ngắn.

### 1.4. Tổng hợp lựa chọn cho bài toán CPU trong 24 giờ

Với giới hạn 24 giờ xây dựng và chạy trên CPU, không nên tinh chỉnh toàn phần một mô hình XLS-R 24 tầng từ đầu. Hai phương án khả thi nhất là: sử dụng **Whisper `tiny.en` (đóng băng hoặc tinh chỉnh nhẹ phần đầu phân loại MesoNet/SpecRNet)** để vừa có khả năng tổng quát hóa thực tế tốt, vừa tái sử dụng được cho tác vụ chuyển văn bản; hoặc dùng **AASIST-L** làm bộ lọc âm học siêu nhanh nếu cần độ trễ cực thấp, đi kèm tăng cường dữ liệu nén codec để bù đắp điểm yếu ngoại phân phối.

---

## 2. Điểm yếu thực tế trong cuộc gọi thoại và Quy trình tiền xử lý khắc phục

Các mô hình đạt EER dưới 1% trong phòng thí nghiệm thường thất bại khi đưa vào luồng cuộc gọi thực tế vì ba tác nhân gây nhiễu đặc trưng: suy hao do nén codec viễn thông, hiệu ứng học lối tắt từ khoảng lặng, và sự biến thiên ngữ điệu mạnh trong các cuộc gọi có tính chất khẩn cấp.

### 2.1. Nén codec mạng và suy giảm băng thông

Trong môi trường viễn thông thực tế (VoIP, PSTN) và mạng xã hội, tín hiệu giọng nói liên tục bị nén mất dữ liệu và giới hạn băng thông. Các bộ dữ liệu ASVspoof 2021 và ASVspoof 5 mô phỏng trực tiếp các điều kiện này qua các codec băng hẹp 8 kHz (a-law 64 kbps, $\mu$-law 64 kbps, GSM 13 kbps, AMR 4,75–12,20 kbps, Speex, Opus 8 kHz và các đường truyền PSTN+VoIP không xác định) cũng như codec băng rộng 16 kHz (G.722, Opus, mp3, m4a, ogg, codec thần kinh Encodec 1,5–24 kbps và nén kép mp3 chuyển sang Encodec).

Phân tích thực nghiệm từ ASVspoof 2021 khẳng định rằng các điều kiện băng rộng luôn cho chỉ số min t-DCF thấp hơn đáng kể so với băng hẹp 8 kHz, đặc biệt ở các codec tốc độ bit thấp như GSM (13 kbps) hoặc truyền dẫn PSTN không kiểm soát. Điều này chứng minh các dấu vết giả mạo tần số cao (trên 4 kHz) bị bộ lọc băng hẹp xóa bỏ. Trên tập đánh giá ASVspoof 5, tác động của nén và mã hóa làm phân phối điểm số giữa giọng thật và giọng giả xích lại gần nhau: EER của AASIST (B02) tăng từ 25,28% (không nén) lên 30,61% (có nén), còn RawNet2 (B01) tăng từ 32,33% lên 37,11%. Ngoài ra, khi mẫu chuyển đổi giọng nói được chèn thêm nhiễu nền thật (như điều kiện A26), các dấu vết giả mạo càng bị che lấp, đẩy EER của AASIST lên 35,17% trong điều kiện có nén.

### 2.2. Khoảng lặng dài và bẫy "Học lối tắt" (Shortcut Learning)

Một phát hiện quan trọng từ phân tích tập ẩn của ASVspoof 2021 và quy trình hậu xử lý của ASVspoof 5 là nhiều mô hình chống giả mạo thực chất dựa vào các đặc trưng không liên quan đến bản chất giọng nói. Cụ thể, trong các tập dữ liệu chuẩn như ASVspoof 2019 LA, các đoạn ghi âm thật thường có khoảng lặng ở đầu và cuối câu dài hơn hẳn so với âm thanh do TTS tạo ra. Khi nhóm nghiên cứu ASVspoof 2021 dùng bộ phát hiện hoạt động giọng nói (VAD) để loại bỏ các đoạn không phải tiếng nói và các đoạn thoại ngắn dưới 50 ms, hiệu năng của 10 hệ thống tốt nhất bị sụt giảm nghiêm trọng, đặc biệt trên nhóm mẫu TTS. Thậm chí, chỉ cần dùng tỷ lệ khung im lặng để phân loại cũng có thể tách biệt dữ liệu thật ASVspoof 2019 khỏi dữ liệu giả VCC với EER từ 9,19% đến 24,98%.

Tương tự, ASVspoof 5 chỉ ra năm thuộc tính lối tắt phổ biến: biên độ đỉnh của sóng âm (nhiều hệ thống TTS như A17 và A25 tự động chuẩn hóa biên độ đỉnh về đúng 1,0), thời lượng khoảng lặng đầu, thời lượng khoảng lặng cuối, tổng thời lượng câu và năng lượng trung bình. Khi triển khai vào cuộc gọi thực tế — nơi đường truyền có thể có khoảng lặng dài do ngập ngừng, mất gói tin hoặc âm lượng micro khác biệt — các mô hình học lối tắt sẽ đưa ra dự đoán sai lệch hoàn toàn.

### 2.3. Giọng nói giàu cảm xúc và ngữ điệu khẩn cấp

Các cuộc gọi giả mạo có tính chất khẩn cấp thường có cao độ (F0), năng lượng và nhịp điệu biến thiên mạnh. Nghiên cứu ProSDD chỉ rõ rằng các hệ thống phát hiện giả mạo tiêu chuẩn — kể cả các mô hình dùng backbone SSL như XLSR-SLS — thường chỉ tối ưu hóa hàm mất mát phân loại Real/Fake trên dữ liệu trung tính, khiến mô hình bám vào nhiễu đặc thù của tập huấn luyện thay vì hiểu cấu trúc ngữ điệu tự nhiên của con người.

Hệ quả là khi đối mặt với giọng nói giả mạo giàu cảm xúc (trên hai bộ dữ liệu EmoFake và EmoSpoof-TTS), hiệu năng của các mô hình chuẩn sụt giảm nghiêm trọng: nếu huấn luyện trên ASVspoof 2019, RawNet2 đạt EER 21,71% (EmoFake) và 43,04% (EmoSpoof-TTS); AASIST đạt 13,64% và 31,06%; XLSR-SLS đạt 8,84% và 18,92%. Khi kết hợp mục tiêu dự đoán ngữ điệu (F0, hoạt động thoại, năng lượng) có điều kiện theo đặc trưng người nói trong ProSDD, tỷ lệ lỗi này giảm một nửa xuống còn 3,70% trên EmoFake và 9,54% trên EmoSpoof-TTS.

### 2.4. Quy trình tiền xử lý âm thanh chuẩn hóa để khắc phục

Để triệt tiêu các điểm yếu trên trước khi đưa tín hiệu vào mô hình chạy trên CPU, luồng tiền xử lý âm thanh cần thực hiện tuần tự bốn bước chuẩn hóa đã được kiểm chứng trong các tài liệu:

1. **Chuẩn hóa định dạng 16 kHz Mono và Biên độ đỉnh**: Chuyển đổi mọi luồng âm thanh cuộc gọi về đơn kênh (mono) với tần số lấy mẫu 16 kHz. Đối với tín hiệu điện thoại băng hẹp 8 kHz, thực hiện lấy mẫu lên (upsample) 16 kHz để đồng nhất đầu vào cho mô hình (như chuẩn phân phối của ASVspoof 5, lưu ý rằng bước này giữ nguyên cấu trúc tensor nhưng không khôi phục được tần số cao đã mất). Đồng thời, chuẩn hóa tuyến tính biên độ đỉnh của dạng sóng về mức 1,0 để loại bỏ sự phụ thuộc vào độ lớn âm lượng.
2. **Loại bỏ khoảng lặng bằng VAD (Voice Activity Detection)**: Áp dụng VAD dựa trên năng lượng để cắt bỏ các khoảng lặng ở đầu, cuối và các khoảng ngừng kéo dài giữa câu (ngưỡng cắt khoảng lặng dài hơn 0,2 giây như quy trình của Kawa và cộng sự, hoặc 0,3 giây như ASVspoof 2021 PA, đồng thời loại bỏ các đoạn thoại vụn dưới 50 ms). Việc này buộc bộ phân loại âm học chỉ đánh giá trên vùng có tiếng nói thực sự.
3. **Phân đoạn theo cửa sổ trượt 3–4 giây**: Cắt luồng tiếng nói đã lọc sạch khoảng lặng thành các cửa sổ cố định dài 4 giây (tương đương 64.000–64.600 mẫu ở 16 kHz). Đây là độ dài đầu vào tiêu chuẩn của AASIST, RawNet2 và ProSDD, đủ để chứa nhiều âm vị nhằm phát hiện bất thường phổ-thời gian mà vẫn giữ độ trễ phản hồi thấp trên CPU. Nếu sử dụng nhánh Whisper `tiny.en` (yêu cầu khung 30 giây), có thể ghép lặp lại các đoạn thoại 3–4 giây để lấp đầy tensor đầu vào thay vì đệm số 0 (zero-padding) nhằm tránh tạo khoảng lặng nhân tạo.
4. **Tăng cường dữ liệu khi tinh chỉnh (nếu huấn luyện lại trong 24 giờ)**: Trong trường hợp có bước tinh chỉnh nhẹ bộ phân loại trên CPU/GPU trong 24 giờ, mọi hệ thống tốp đầu tại ASVspoof 2021 và ProSDD đều áp dụng tăng cường dữ liệu: RawBoost (Method 3) để mô phỏng nhiễu tuyến tính/phi tuyến và nhiễu cộng, kết hợp mô phỏng nén codec (mp3, opus, a-law, $\mu$-law) và nhiễu môi trường (MUSAN, RIR) để mô hình miễn nhiễm với biến dạng đường truyền.

---

## 3. Đề xuất kiến trúc lai (Hybrid) kết hợp Phân tích Âm học và Nội dung Hội thoại

Các tài liệu nghiên cứu cung cấp bằng chứng thực nghiệm rõ ràng cho thấy một bộ phát hiện âm học đơn lẻ khó đạt độ tin cậy cao trong mọi điều kiện: ngay cả các hệ thống mạnh cũng sụt giảm khi gặp codec băng hẹp 8 kHz, nhiễu nền hoặc bộ lọc đối kháng. Để khắc phục, các nhóm nghiên cứu hàng đầu tại ASVspoof 2021 và ASVspoof 5 đều chuyển sang kiến trúc kết hợp đa nhánh (fusion) ở mức đặc trưng hoặc mức điểm số.

> **Phạm vi bằng chứng từ tài liệu**: Bảy bài báo được cung cấp tập trung vào phân tích âm học (CM), xác minh người nói chống giả mạo (SASV) và sử dụng bộ mã hóa Whisper làm bộ trích xuất đặc trưng âm thanh; các tài liệu **không thực nghiệm** bài toán nhận dạng giọng nói thành văn bản (STT) hay phát hiện từ khóa hội thoại. Do đó, phần kết hợp Whisper STT và bộ lọc từ khóa dưới đây là thiết kế tích hợp ở tầng hệ thống nhằm bù trừ trực tiếp cho các điểm mù âm học đã được chứng minh trong tài liệu.

### 3.1. Cơ chế bù trừ lẫn nhau giữa hai nhánh

Kiến trúc lai vận hành hai nhánh phân tích song song trên cùng luồng âm thanh đầu vào 16 kHz mono đã qua bước lọc VAD:

1. **Nhánh 1 — Phân tích Tín hiệu Âm học (Acoustic Countermeasure)**: Sử dụng cửa sổ 3–4 giây để phát hiện các dấu vết tổng hợp TTS/VC ở mức sóng âm hoặc đặc trưng ẩn. Có thể chọn **AASIST-L** (85K tham số) để đạt tốc độ cực nhanh trên CPU, hoặc dùng **encoder của Whisper `tiny.en` (7,63M tham số) kết hợp bộ phân loại MesoNet/SpecRNet** (và tùy chọn ghép thêm MFCC như nghiên cứu của Kawa và cộng sự). Nhánh này đặc biệt hiệu quả với các mẫu tổng hợp có sai lệch cấu trúc âm học, nhưng có thể giảm độ tin cậy khi cuộc gọi bị nén băng hẹp 8 kHz làm mất tần số cao, hoặc khi gặp mẫu có nhiễu nền và bộ lọc đối kháng.
2. **Nhánh 2 — Phân tích Nội dung Hội thoại (Whisper STT + Từ khóa chỉ dấu)**: Tận dụng chính mô hình **Whisper `tiny.en`** (hoặc phiên bản đa ngôn ngữ tương ứng nếu cuộc gọi không dùng tiếng Anh) để giải mã đoạn thoại sau VAD thành văn bản (transcript), sau đó đối chiếu với danh sách từ khóa và cụm từ chỉ dấu kịch bản khẩn cấp hoặc yêu cầu giao dịch tài chính bất thường. Nhánh ngữ nghĩa này miễn nhiễm hoàn toàn với nén codec mạng, mất gói tin hay bộ lọc đối kháng âm học (Malafide), đồng thời hỗ trợ cảnh báo ngay cả trong trường hợp giọng nói thật bị mạo danh ngữ cảnh. Ngược lại, nhánh âm học sẽ phát hiện các đoạn giả mạo ngay cả khi người gọi chỉ nói chuyện thông thường trước khi xuất hiện từ khóa nhạy cảm.

Điểm tối ưu về tài nguyên cho CPU là nếu chọn Whisper `tiny.en` làm bộ trích xuất đặc trưng cho Nhánh 1, hệ thống **chỉ cần chạy encoder của Whisper một lần duy nhất** trên đoạn âm thanh đầu vào, sau đó dùng chung biểu diễn ẩn của encoder cho cả bộ phân loại Deepfake (MesoNet/SpecRNet) lẫn bộ giải mã văn bản (decoder) của Nhánh 2.

### 3.2. Hiệu chuẩn điểm số và Hợp nhất quyết định (LLR Fusion)

Một sai lầm phổ biến được chỉ ra trong phân tích kết quả ASVspoof 5 là các hệ thống thường xuất điểm xác suất thô chuẩn hóa trong khoảng $[0, 1]$ thay vì tỷ số log-likelihood (LLR) đã hiệu chuẩn, dẫn đến chi phí thực tế `actDCF` chạm mức 1,0 khi áp dụng ngưỡng cố định ngoài thực tế. Để khắc phục trong kiến trúc lai:

* **Hiệu chuẩn điểm âm học**: Áp dụng biến đổi tuyến tính (affine transformation) thông qua hồi quy logistic — kỹ thuật được nhóm BUT chứng minh giúp cải thiện khoảng 1% tuyệt đối chỉ số `min a-DCF` trên ASVspoof 5 — để chuyển điểm số đầu ra của nhánh âm học thành điểm LLR có ý nghĩa xác suất rõ ràng.
* **Hợp nhất theo ma trận chi phí rủi ro**: Tương tự công thức hàm chi phí DCF của ASVspoof 5 (với chi phí bỏ sót mẫu giả $C_{\text{fa}} = 10$ cao gấp 10 lần chi phí báo nhầm $C_{\text{miss}} = 1$), hệ thống kết hợp điểm rủi ro âm học và điểm rủi ro từ khóa theo nguyên tắc nâng cảnh báo: nếu điểm âm học vượt ngưỡng nghi ngờ giả mạo, lập tức cảnh báo; nếu điểm âm học rơi vào vùng xám (do nén codec 8 kHz hoặc nhiễu nặng) nhưng nhánh STT phát hiện cụm từ khóa rủi ro cao, hệ thống tự động hạ ngưỡng báo động âm học để kích hoạt cảnh báo sớm.

---

## 4. Danh mục Mô hình nhẹ và Kho mã nguồn mở tham chiếu

Khi rà soát toàn bộ bảy tài liệu được cung cấp, các bài báo công bố **tên họ mô hình, cấu hình tham số và liên kết mã nguồn chính thức trên GitHub hoặc trang dự án**, nhưng **không liệt kê đường dẫn (repository ID) cụ thể trên Hugging Face Hub hay các tệp trọng số đã chuyển đổi sẵn sang định dạng ONNX**. Do đó, để triển khai trong 24 giờ trên CPU, kỹ sư cần tải mã nguồn và checkpoint PyTorch từ các kho chính thức dưới đây (hoặc tìm kiếm các bản tương ứng của họ mô hình gốc trên Hugging Face) và tự thực hiện bước xuất sang ONNX hoặc lượng tử hóa (FP16/INT8) để tối ưu tốc độ CPU.

Bảng tổng hợp dưới đây liệt kê các mô hình nhẹ và thành phần phụ trợ đã được kiểm chứng trực tiếp trong các tài liệu:

| Mô hình / Thành phần | Đặc điểm kỹ thuật & Số tham số | Vai trò trong Module CPU | Kho mã nguồn được tài liệu công bố |
| :--- | :--- | :--- | :--- |
| **AASIST-L** (và AASIST) | 85K tham số, 332 KB (AASIST-L); 297K tham số (AASIST); đầu vào 4 giây (~64.600 mẫu) | Bộ phát hiện giả mạo âm học siêu nhẹ, độ trễ thấp nhất trên CPU; bài báo gợi ý dùng half-precision để giảm nửa dung lượng | Kho GitHub `clovaai/aasist` |
| **Whisper `tiny.en` + MesoNet / SpecRNet** | Encoder Whisper `tiny.en` (7,63M tham số) + MesoNet (28,5K) hoặc SpecRNet (278K) | Nhánh âm học tổng quát hóa tốt ngoài thực tế (0,2672 EER trên In-The-Wild); có thể dùng chung encoder cho Whisper STT | Kho GitHub `piotrkawa/deepfake-whisper-features` |
| **Wav2Vec 2.0 Base / WavLM Base + MHFA** | Phiên bản Base (đóng băng backbone), chỉ huấn luyện lớp MHFA (64 heads) | Lựa chọn thay thế khi cần độ chính xác cao trên dữ liệu nhiễu/codec (3,300% EER trên ASVspoof 5 dev) nếu CPU đủ mạnh | Họ mô hình SSL Base chuẩn (Wav2Vec 2.0, WavLM, HuBERT, Data2vec) được đánh giá trong báo cáo BUT tại ASVspoof 5 |
| **ProSDD (XLS-R + Classifier nhẹ)** | Backbone XLS-R (1024D) + đầu phân loại tuyến tính đơn giản; phân đoạn 4 giây | Tối ưu nhất cho giọng nói giả mạo giàu cảm xúc, khẩn cấp (3,70% EER trên EmoFake) | Trang dự án ProSDD (`prosdd.github.io/ProSDD_website`) |
| **ASVspoof 5 Baselines** | RawNet2 (B01), AASIST (B02), các hệ thống SASV hợp nhất (B03, B04) | Mã nguồn tham khảo chuẩn cho pipeline đánh giá, tiền xử lý và tính điểm LLR/DCF | Kho GitHub `asvspoof-challenge/asvspoof5` |
| **Thành phần phụ trợ (MOS & Speaker Encoder)** | Bộ ước lượng MOS (`wav2vec 2.0` fine-tune) và bộ trích xuất đặc trưng người nói ECAPA-TDNN | Hỗ trợ lọc chất lượng âm thanh hoặc xác minh danh tính người gọi (nếu mở rộng sang SASV) | Kho GitHub `nii-yamagishilab/mos-finetune-ssl`, `TaoRuijie/ECAPA-TDNN` và `wenet-e2e/wespeaker` |

### Lộ trình khuyến nghị cho 24 giờ triển khai trên CPU

Để đạt được một module hoạt động ổn định trong thời gian 24 giờ trên phần cứng CPU, lộ trình thực thi tối ưu gồm ba bước:

1. **Giờ 0–6 (Thiết lập đường ống tiền xử lý & Baseline nhẹ)**: Dựng pipeline chuẩn hóa 16 kHz mono, cân bằng biên độ đỉnh về 1,0, tích hợp VAD cắt khoảng lặng (> 0,2 giây) và bộ đệm cửa sổ trượt 4 giây. Tải checkpoint **AASIST-L** hoặc **Whisper `tiny.en` + MesoNet/SpecRNet**, xuất sang định dạng ONNX Runtime cho CPU để kiểm tra mức tiêu thụ RAM và tốc độ xử lý thực tế.
2. **Giờ 6–16 (Tích hợp nhánh Ngữ nghĩa & Tăng cường chống codec)**: Tích hợp bộ giải mã **Whisper `tiny.en`** chạy song song (tái sử dụng encoder nếu dùng nhánh Whisper âm học) để trích xuất văn bản và đối chiếu bộ từ khóa rủi ro. Nếu có dữ liệu gọi thoại nội bộ hoặc tập mẫu giả lập, tinh chỉnh nhanh lớp phân loại cuối (giữ đóng băng backbone) với dữ liệu đã qua mô phỏng codec 8 kHz (a-law, $\mu$-law, GSM, Opus).
3. **Giờ 16–24 (Hiệu chuẩn LLR & Kiểm thử ngưỡng)**: Dùng hồi quy logistic hiệu chuẩn điểm số đầu ra của nhánh âm học thành LLR, thiết lập logic kết hợp điểm rủi ro âm học và điểm từ khóa theo chi phí ưu tiên bắt sót ($C_{\text{fa}} > C_{\text{miss}}$), và kiểm thử toàn luồng với các mẫu âm thanh có khoảng lặng dài, nén 8 kHz và giọng nói biểu cảm.
## Probe Whisper-base cho giọng nói tiếng Việt

Pipeline lấy cùng hidden states của encoder Whisper-base dùng cho phiên âm tiếng Việt. Probe tính mean và độ lệch chuẩn của các frame có audio để tạo vector 1.024 chiều. Bộ phân loại lấy trung bình xác suất của ba Logistic Regression có StandardScaler và sigmoid calibration. Backend thực hiện phép nhân vector trên CPU trong lượt phiên âm hiện có.

Khi cả hai nhánh âm học sẵn sàng, `voice_fake_score` lấy 80% điểm Whisper và 20% điểm AASIST-L đã hiệu chỉnh. Nếu một nhánh lỗi thì dùng nhánh khả dụng. Nếu HarmoChrono xử lý thành công âm thanh dành cho phiên âm, điểm âm học lấy từ AASIST-L trên âm thanh gốc. Nếu đã chấm được nội dung và `scam_intent_score < 0.30`, backend giới hạn điểm giọng nói ở 0,69 trước khi gọi hàm tổng hợp API. Một điểm khuôn mặt cao vẫn có thể đưa kết quả video lên mức cao. Khi nội dung thiếu dữ liệu, điểm giọng nói được dùng trực tiếp.

Probe học từ tiếng Việt thật trong VIVOS của AILAB/VNU-HCM và các cuộc gọi tổng hợp OneVoice. Script cắt các đoạn từ OneVoice để phân bố thời lượng gần với clip thật. Mỗi lớp có tối đa 12 biến thể ghi âm cục bộ dành riêng cho train. Train chia 50% mẫu mỗi lớp qua các cấu hình AAC/MP3 32–64 kb/s, có hoặc không qua băng hẹp 8 kHz và trộn nhiễu nhẹ. Validation giữ riêng 20% theo nhóm người nói chính và chấm cùng các bản ghi ở hai điều kiện gốc và qua codec. Các giọng khách hàng của OneVoice có thể lặp giữa các nhóm tổng đài viên. Validation đo phân biệt VIVOS và OneVoice dưới các kênh đã mô phỏng, còn kiểm tra micro trực tiếp cần bản ghi từ thiết bị thật. Hai tập nguồn công bố theo CC BY-NC-SA 4.0. [VIVOS](https://huggingface.co/datasets/duymanh1606/vietnamese_asr) · [OneVoice](https://huggingface.co/datasets/nhatminh/OneVoice)

### Kết quả validation ngày 12/12/2026

Lần huấn luyện dùng seed 42, 1.440 clip train và 360 clip validation cân bằng. Hai shard VIVOS từ revision `851c7ed399625a22da0ddf4037c76fed830c30fe` đã được đối chiếu SHA-256 trước khi dùng lại từ đĩa. Encoder chạy FP32 trên CPU do máy không có CUDA khả dụng. Checkpoint đầu ra có kích thước 24.420 byte. Accuracy, F1 và tỷ lệ báo giả trên clip thật được tính ở ngưỡng 0,50 của probe.

| Validation | Accuracy | F1 | ROC-AUC | Tỷ lệ báo giả trên clip thật |
| --- | ---: | ---: | ---: | ---: |
| Gốc | 96,11% | 0,9617 | 0,9946 | 5,56% |
| Qua codec | 95,56% | 0,9558 | 0,9894 | 5,00% |

### Kiểm thử qua API trên CPU

Gửi WAV PCM16 mono 16 kHz, giải mã từ tệp gốc bằng FFmpeg, qua `POST /api/analyze`. Mỗi request chạy encoder Whisper một lần. Tổng cho năm request trên Intel Core i5-11400H với hai luồng là 14,25 giây thực và 28,46 giây CPU sau khi nạp checkpoint trong 8,58 giây. Bốn tệp đầu đã góp biến thể vào train và được dùng để kiểm tra tích hợp. Bản ghi câu hỏi họp nằm ngoài train.

| Tệp | AASIST-L | Probe | Điểm giọng nói API | Ý đồ lừa đảo | Mức API |
| --- | ---: | ---: | ---: | ---: | --- |
| `Voice002.wav` | 0,624 | 0,148 | 0,243 | 0,745 | Cao |
| `Voice003-2.m4a` | 0,266 | 0,110 | 0,141 | 0,000 | Thấp |
| `Voice004.m4a` | 0,347 | 0,308 | 0,315 | 0,000 | Thấp |
| `voice-neural.wav` | 0,791 | 0,587 | 0,628 | 0,000 | Chưa chắc chắn |
| `Voice_group_meeting.m4a` | 0,999 | 0,241 | 0,392 | 0,000 | Thấp |

Chromium qua proxy Vite báo mức thấp khi phát bản ghi câu hỏi họp qua micro ảo 48 kHz, với điểm giọng nói 0,357. Khi tải lên `Voice003-2.m4a`, `Voice004.m4a` và `Voice_group_meeting.m4a` qua giao diện, cả ba phản hồi HTTP 200 và có mức thấp.

`PYTHONPATH=backend OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 .venv/bin/python -m unittest discover -s backend/tests -p 'test_*.py' -v` chạy thành công 20/20 test với checkpoint mới. `HF_HUB_OFFLINE=1 .venv/bin/python models/provision_checkpoints.py` xác minh được toàn bộ checkpoint cục bộ.
