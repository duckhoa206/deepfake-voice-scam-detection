# Benchmark hình ảnh trên SWAN-DF

Phép thử dùng ba cặp video thật và video thay mặt 320 px từ trang dự án SWAN-DF. Mỗi clip lấy năm khung JPEG ở các mốc 0,5 đến 4,5 giây. Mười cấu hình dùng cùng 30 khung hình, gồm năm checkpoint chạy trên ảnh toàn khung và ảnh cắt bằng YuNet với lề 15%. [Mẫu SWAN-DF](https://swan-df.github.io/#swandf)

Ở ngưỡng `0,70`, Xception DeepfakeBench + YuNet báo cao ở 4/15 khung giả và 0/15 khung thật, với AUC 0,9067 và P50 CPU 125,14 ms. P50 gồm dò mặt, tiền xử lý và suy luận. Phép thử đặt ngưỡng trên hai cặp rồi đánh giá cặp còn lại cho kết quả gộp 12/15 khung giả và 5/15 khung thật bị báo cao. Ba cặp đều thuộc tập pilot. Cần tập kiểm định độc lập để chọn ngưỡng triển khai. [Checkpoint DeepfakeBench](https://github.com/SCLBD/DeepfakeBench/releases/tag/v1.0.1)

Trong bản web thử nghiệm chạy Xception + YuNet, ba lượt phát lại cùng clip SWAN-DF pair 1 đều cảnh báo trong khoảng giả 4–7 giây. Độ trễ từ lúc bắt đầu đoạn giả là 0,80–2,25 giây tùy thời điểm lấy mẫu.

- [Điểm từng khung](scores.csv)
- [Thống kê theo cấu hình](summary.json)
- [Log phát lại trên trình duyệt](xception-replay.json)
- [Nguồn và cách chuẩn bị clip pilot](../../../data/README.md)
