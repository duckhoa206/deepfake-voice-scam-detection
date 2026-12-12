# Kết quả thử cảnh báo đỏ để bàn giao nhóm

Xception + YuNet, CPU 4 luồng, frontend thử lấy một ảnh mỗi 500 ms. Đã chạy qua Brave và API thật trên 27 clip dev và 27 clip test thuộc archive. SWAN-DF giữ pilot. Khóa lựa chọn được ghi từ dev trước khi chạy test.

Mỗi tập gồm 18 clip thật và 9 clip có đoạn giả dài 0,5 / 1 / 3 giây. Dev có 15 clip thật gửi được mẫu suy luận, test có 13. Các clip thật thiếu mẫu được ghi riêng, clip giả vẫn tính đủ trong mẫu số recall. Với ngân sách tối đa 5%, số clip thật được phép báo đỏ trên dev là 0.

| Ngưỡng | Khung liên tiếp | Dev báo nhầm | Dev phát hiện kịp | Test báo nhầm | Test phát hiện kịp |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0,70 | 1 | 5/15 | 0/9 | 6/13 | 0/9 |
| 0,78 | 1 | 3/15 | 0/9 | 6/13 | 0/9 |
| 0,70 | 2 | 2/15 | 0/9 | 3/13 | 0/9 |
| 0,78 | 2 | 2/15 | 0/9 | 3/13 | 0/9 |

Trong toàn bộ ngưỡng đã quét trên dev, mọi cấu hình giữ ngân sách 5% đều có recall kịp thời bằng 0. Ngưỡng thấp nhất trong các điểm quét giữ 0 báo nhầm khoảng 0,99826 với một khung và 0,98947 với hai khung. Chưa có ngưỡng đáp ứng đồng thời ngân sách báo nhầm và phát hiện kịp ít nhất một đoạn giả.

Khi giữ các ngưỡng chẩn đoán rất cao, mức chưa thể kết luận xuất hiện kịp trên 6/9 clip giả test. Mức này cũng xuất hiện trên 10/18 clip thật test. Đây là hai chỉ số ghi riêng với cảnh báo đỏ.

Test có API P50 169 ms, P95 676 ms, trung vị khoảng lấy mẫu 507 ms. Máy thiếu RAM và swap gần đầy trong phiên đo. Đã đối chiếu 554 phản hồi, kiểm tra khóa dev và log DOM tại ngưỡng 0,70 một khung, cùng 17 test của phần hiệu chỉnh và cửa sổ thời gian.

Nhãn archive lấy theo thư mục tải về, phương pháp tạo giả chưa được xác nhận. Mã người và nguồn là bản gán dự kiến từ cặp hình ảnh, và các clip dựng cùng nguồn có tương quan. Kết quả này phục vụ rà soát kỹ thuật với bộ dữ liệu hiện tại. Cần xác nhận nhãn và tách nguồn trước khi báo cáo đánh giá test chính thức. Với 15 nhóm nguồn, số đếm báo nhầm còn quá nhỏ để xác lập tỷ lệ quần thể dưới 5%.

[Báo cáo đầy đủ](../models/runs/red-alert-calibration/README.md) · [CSV so sánh](../models/runs/red-alert-calibration/comparison.csv) · [Khóa ngưỡng dev](../models/runs/red-alert-calibration/threshold.lock.json) · [Thời gian và đối chiếu giao diện](../models/runs/red-alert-calibration/timing.json)
