# Kết quả Prithiv, hai ngưỡng và lấy mẫu thích ứng

Đã đo Prithiv v2 + YuNet padding 15% trên 54 clip, 1385 mốc khung. Thử 96 cấu hình Prithiv và 96 cấu hình hợp nhất trung bình 50/50 với Xception crop 0%. Mỗi nhóm gồm EMA, cửa sổ, nhịp cố định 1/2/4 FPS hoặc thích ứng, Quality tắt/bật và một/hai khung xác nhận.

Ngân sách High là tối đa 5% clip thật báo cao. Thử thêm ngân sách tối đa 5% clip giả có mẫu bị xếp Low trong đoạn giả. Mức 5% cho Low là giả định của lần thử. Có 18 clip thật và chín đoạn giả ở mỗi tập, nên hai ngân sách trên dev cho phép 0 clip vi phạm. Chọn và khóa ngưỡng từ dev, rồi chấm test.

| Điểm đầu vào, 2 FPS | Tổng hợp | T_low | T_high | Dev giả báo kịp | Test giả báo kịp | Test thật báo High | Test giả có mẫu Low |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Prithiv | raw | 0.069604620337486267 | 0.86623805761337291 | 0/9 | 0/9 | 0/18 | 1/9 |
| Prithiv | ema-0.4 | 0.11658506075416597 | 0.84816574954986568 | 0/9 | 0/9 | 0/18 | 7/9 |
| Prithiv + Xception | raw | 0.10254106670618057 | 0.88090142607688915 | 0/9 | 0/9 | 0/18 | 1/9 |
| Prithiv + Xception | ema-0.4 | 0.24101563475285101 | 0.81560021400451677 | 0/9 | 0/9 | 1/18 | 3/9 |

Chưa có cấu hình đạt đồng thời hai ngân sách dev và phát hiện kịp ít nhất một đoạn giả. Các hàng trong bảng là điểm chẩn đoán ở cấu hình cố định, không phải cấu hình được chọn để triển khai. Giữ ngân sách High làm T_high cao, còn ngân sách Low làm T_low thấp. Kết quả là nhiều mẫu đi vào Uncertain, nhưng các đoạn giả vẫn chưa được cảnh báo kịp.

Lấy mẫu thích ứng tăng từ 1 lên 4 FPS sau điểm thô đạt 0,40, và giảm về 1 FPS sau điểm thấp hoặc không đủ Quality. Ngưỡng kích hoạt lấy mẫu này được cố định trước khi chọn hai ngưỡng phân loại. Phép thử mô phỏng tuần tự theo độ trễ CPU, chưa gồm mạng hoặc hiển thị. Với điểm hợp nhất, cộng độ trễ hai lượt CPU, chưa chạy dịch vụ chứa đồng thời cả hai model.

Nhãn và mã người/nguồn archive còn là bản dự kiến, test đã được quan sát trong các benchmark trước, và các clip dựng lặp cùng nguồn. Chỉ thử một pha lấy mẫu. Quality vẫn dùng ngưỡng heuristic. Những kết quả này phục vụ kiểm tra kỹ thuật, chưa đủ để công bố độ chính xác triển khai.

[Báo cáo Prithiv](../models/runs/prithiv-dual-threshold/README.md) · [Báo cáo hợp nhất](../models/runs/prithiv-dual-threshold/fusion-mean/README.md) · [CSV Prithiv](../models/runs/prithiv-dual-threshold/comparison.csv) · [CSV hợp nhất](../models/runs/prithiv-dual-threshold/fusion-mean/comparison.csv)
