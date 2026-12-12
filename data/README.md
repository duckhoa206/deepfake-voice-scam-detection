# Dataset

**Phụ trách** Hoàng. Thạch là người tiếp nhận dữ liệu cho phần mô hình. [Bảng phân công](../README.md#phân-công-nhóm) · [Thư mục mô hình](../models/README.md)

Thư mục này lưu mô tả nguồn, điều kiện sử dụng, định dạng nhãn, hướng dẫn tải và mã tiền xử lý khi nhóm chọn dataset. Bảng kê tệp hoặc nhãn có thể lưu trong Git nếu được phép chia sẻ.

Khi có dữ liệu, lưu bản gốc trong `data/raw/` và đầu ra tiền xử lý trong `data/processed/`. Hai thư mục cục bộ này đã được thêm vào `.gitignore`.

## Bàn giao pilot hình ảnh

[`manifest.csv`](manifest.csv) ghi hai mẫu công bố của **SWAN-DF pair 1** và clip phát lại tạo từ hai mẫu đó. Bản thay mặt dùng biến thể **320 px** của nguồn `00040`, với khuôn mặt đích `00049`. Đây là lựa chọn dựa trên trang dự án. Khi đối chiếu với điểm benchmark cũ, kiểm tra đúng biến thể và checksum của tệp đã dùng.

Mỗi dòng ghi một khoảng nhãn hình ảnh `[start_ms, end_ms)` trên thời gian của clip đang phát. Đường dẫn tính từ gốc repo. `subject_ids` dùng dấu `|` khi có nhiều mã người tham gia. Giữ clip gốc, clip thay mặt và clip phát lại trong cùng `source_group`. Cặp này thuộc `pilot` vì đã được dùng để kiểm tra phép đo. Khi bổ sung dữ liệu, giữ người tham gia và clip nguồn tách giữa các tập, tối thiểu ba nhóm nguồn cho `dev` và ba nhóm khác cho `test`.

### Chuẩn bị trên máy chạy demo

1. Tạo thư mục `data/raw/swan-df/pair1/`. Lưu [mẫu gốc](https://swan-df.github.io/videos/pair1/4_00040_m_01_01_t_2.mp4) thành `real.mp4` và [mẫu thay mặt 320 px](https://swan-df.github.io/videos/pair1/4_00040_m_01_01_t_2-d320m4o4e15b150r7-00040-to-00049-vc.mp4) thành `fake-320.mp4`.
2. Từ gốc repo, chạy lệnh dưới đây với Python 3.11 trở lên và FFmpeg có bộ mã hóa `libx264`. Thêm `--ffmpeg <đường-dẫn>` nếu FFmpeg chưa có trong PATH. Script kiểm tra SHA-256 của mẫu và giữ tệp đầu ra đã có.

   ```bash
   python3 data/prepare_swan_pilot.py
   ```

| Ca thử | Nguồn và nhãn | Điều cần ghi |
| --- | --- | --- |
| Webcam thật 60 giây | Người tham gia đồng ý, nhìn và quay đầu tự nhiên. | Số lần giao diện chuyển sang cảnh báo cao. |
| Phát lại thật → giả → thật | `data/processed/swan-pair1-real-fake-real.mp4`, 11 giây. Thật từ 0 đến 4 giây, giả từ 4 đến 7 giây, thật từ 7 đến 11 giây. | Cảnh báo chỉ tính là kịp nếu cả lúc lấy khung và lúc hiện cảnh báo đều thuộc khoảng `[4000, 7000)` của video đang phát. Nếu phát qua camera ảo, dùng mốc chuyển cảnh ở đầu trình duyệt nhận được. |
| Không có mặt | Người tham gia ra khỏi khung webcam. Có thêm `data/processed/no-face-smoke.mp4` là màn đen 5 giây để thử kiểm tra đầu vào. | Giao diện có báo thiếu dữ liệu và xóa cảnh báo cũ không. Màn đen thuộc ca kiểm tra đầu vào và không tính vào tập điểm thật/giả. |

Hai clip tạo ra đều không có tiếng. Clip ghép là **dữ liệu phát lại đã gán nhãn**, dùng để kiểm tra đường cảnh báo. Nhãn đoạn giả mô tả nội dung nguồn. Model vẫn có thể bỏ sót đoạn đó.

**Kết quả chạy thử offline:** dima806 toàn khung, ngưỡng cao `0,70`, lấy mẫu tại `0,5 / 1,5 / … / 10,5 giây` trả mức cao cho **0/8 khung thật** và **0/3 khung giả**. Dùng clip này để kiểm tra lấy mẫu và ghi thời điểm. Nếu cần minh họa một cảnh báo thành công, chọn một ca có quyền trình chiếu và đo trước trên đường chạy demo. Giữ kết quả bỏ sót của pilot trong báo cáo.

Mẫu lấy từ [trang demo SWAN-DF](https://swan-df.github.io/#swandf). [Bộ dữ liệu đầy đủ](https://zenodo.org/records/8365616) yêu cầu chấp thuận EULA và giới hạn nghiên cứu phi thương mại. Giữ media và bản ghép trên máy dùng cho pilot. Xác nhận quyền trình chiếu trước khi dùng mẫu trong demo công khai. Khi báo cáo, dẫn [Korshunov, Chen, Garner và Marcel, IJCB 2023](https://publications.idiap.ch/attachments/papers/2023/Korshunov_IJCB_2023.pdf).
