# Kết quả các cấu hình còn lại

Đã hoàn tất 28 cấu hình classifier trên bốn bộ dữ liệu và 108 cấu hình quality, tổng hợp thời gian, nhịp lấy ảnh và xác nhận cảnh báo cho Xception crop 0%.

- Xception + YuNet padding 0% đạt AUC SWAN-DF 0,984.
- Prithiv v2 + YuNet padding 15% và 30% cùng đạt AUC NASA 0,889.
- Trên archive, Meso4 nguyên bản + YuNet padding 30% đạt AUC 0,601, còn dima806 toàn khung đạt 0,829.

Các kết quả chuỗi thời gian dưới đây là mô phỏng offline theo timestamp video và thời gian suy luận CPU, với ngưỡng 0,40 / 0,70. Mỗi tập có 18 clip thật và chín đoạn giả. Số báo nhầm dùng mẫu số clip thật còn đủ điểm để chấm.

| FPS | Tổng hợp | Quality | Khung xác nhận | Test bắt kịp đoạn giả | Test báo nhầm clip thật | Độ phủ khung test |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | raw | Tắt | 1 | 3/9 | 12/18 | 100.0% |
| 2 | raw | Tắt | 1 | 5/9 | 14/18 | 99.7% |
| 4 | raw | Tắt | 1 | 5/9 | 15/18 | 99.9% |
| 2 | raw | Tắt | 2 | 2/9 | 12/18 | 99.7% |
| 2 | raw | Ngưỡng mờ 10 | 1 | 3/9 | 14/18 | 76.1% |
| 2 | raw | Ngưỡng mờ 40 | 1 | 3/9 | 7/7 | 13.4% |
| 2 | ema-0.4 | Tắt | 1 | 2/9 | 13/18 | 99.7% |
| 2 | mean-1s | Tắt | 1 | 3/9 | 13/18 | 99.7% |
| 2 | window-3s | Tắt | 1 | 0/9 | 13/18 | 91.8% |

Mọi cấu hình đạt ngân sách báo nhầm tối đa 5% trên dev đều có recall kịp thời bằng 0. Vì vậy chưa chọn cấu hình triển khai từ phép thử này. Cấu hình 4 FPS dùng nhiều mẫu hơn 2 FPS nhưng chưa bắt thêm đoạn giả trong lịch lấy mẫu đã thử. EMA và cửa sổ giảm số lần đổi trạng thái, đồng thời giảm phát hiện kịp.

Bộ lọc chất lượng dùng cạnh mặt 64 px, độ sáng 35–220 và thử ngưỡng Laplacian 10 hoặc 40. Các ngưỡng này là heuristic. Quality được mô phỏng trên các điểm đã chấm, nên thời gian ở đây chưa đo mức giảm tải khi bỏ qua classifier. Chỉ thử một pha lấy mẫu bắt đầu 125 ms.

SWAN-DF giữ pilot, Meso4 tinh chỉnh từng học trên nguồn này. Nhãn archive và mã người/nguồn vẫn cần xác nhận, các bản dựng cùng nguồn có tương quan, và test đã được quan sát trong những lượt trước. Cần đo lại luồng web và webcam thật sau khi có cấu hình khả thi.

[Toàn bộ 28 cấu hình và 108 lượt so sánh](../models/runs/remaining-configurations/README.md) · [Classifier JSON](../models/runs/remaining-configurations/classifier-summary.json) · [Temporal JSON](../models/runs/remaining-configurations/temporal-summary.json)
