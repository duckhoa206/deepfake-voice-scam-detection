# Lựa chọn cấu hình theo tiêu chí MVP

Áp dụng hai tài liệu tiêu chí người dùng cung cấp. Dùng FPR dev tối đa 10% để chọn ngưỡng High, rồi khóa trước khi chấm test. Các KPI chất lượng là AUC ít nhất 0,85, Recall ít nhất 85%, F1 ít nhất 0,80, FPR test tối đa 10% và Coverage ít nhất 95%. Các điều kiện thời gian và vận hành gồm P95 toàn pipeline tối đa 300 ms, TTA P95 tối đa 5 giây, kết quả đầu tiên tối đa 1 giây, P95 đầu cuối tối đa 500 ms, ít nhất 2 FPS, chạy cùng audio và hàng chờ có giới hạn.

Đã đối chiếu 28 cấu hình. Cả 28 đều chưa đạt AUC, Recall và F1 trên phần test archive hiện có. Bảy cấu hình còn vượt FPR test 10%. Vì vậy tập ứng viên vượt toàn bộ ràng buộc đang rỗng, chưa có cấu hình thắng cuộc để áp dụng Weighted Score.

| Cấu hình | AUC frame test archive | Recall clip test | FPR clip test | F1 clip test | P95 CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Xception + YuNet, padding 0% | 0,545 | 20,0% | 6,7% | 0,316 | 160,4 ms |
| Xception + YuNet, padding 15% | 0,573 | 13,3% | 0,0% | 0,235 | 159,1 ms |
| dima806 toàn khung | 0,842 | 13,3% | 0,0% | 0,235 | 243,9 ms |
| Meso4 DeepfakeBench + YuNet, padding 15% | 0,414 | 0,0% | 0,0% | 0,000 | 39,2 ms |

Điểm clip là max trên năm khung. Mỗi phần archive dev/test có 15 clip thật và 15 clip giả, chia theo manifest dự kiến. AUC trên phần test khác AUC trên toàn bộ archive ở các bảng trước. Recall test sử dụng ngưỡng đã chọn tại FPR dev không quá 10%, và FPR test được ghi riêng.

P95 CPU trên đây gồm dò/crop, tiền xử lý và suy luận trên ảnh đã giải mã sẵn. P95 toàn pipeline, thời gian đến màn hình và hiệu năng đồng thời audio/video chưa có số đo đồng nhất cho 28 cấu hình. Coverage classifier khoảng 99,7–100%, và chưa thay thế được recall của face detector có nhãn hộp thật. Bộ dữ liệu thiếu metadata xác nhận người/nguồn và nhãn fake còn dựa theo thư mục tải về.

Xception crop 0% là ứng viên kiểm định tiếp vì có Cross-AUC bảo thủ tốt nhất trong nhóm đã đo, 0,545, và P95 CPU khoảng 160 ms. Meso4 phù hợp làm đối chứng chi phí thấp. Cả hai vẫn cần cải thiện chất lượng để đạt KPI.

BlazeFace, SCRFD-500M, EfficientNet-B0 và SBI trong tài liệu chưa có benchmark ở repo. EfficientNet đã thử là B4. Checkpoint Whisper base cục bộ còn thiếu để kiểm tra đủ nhánh audio. Frontend hiện trong repo lấy một ảnh mỗi 2 giây, các lượt demo 2 FPS trước dùng bản sao riêng.

[Bảng 28 cấu hình](../models/runs/criteria-selection/README.md) · [CSV benchmark](../models/runs/criteria-selection/benchmark.csv) · [Kết quả lọc và Pareto](../models/runs/criteria-selection/selection.json) · [Mã chọn cấu hình](../models/runs/criteria-selection/select.py)
