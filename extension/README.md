# CallGuard cho Google Meet

Bản thử nội bộ dùng Chrome desktop 116+ và cuộc gọi Meet 1–1 có sự đồng ý của hai người. Tiện ích phân tích tiếng phát từ tab Meet và hình từ ô camera bạn chọn. Trang quản lý lưu cài đặt và lịch sử trên hồ sơ Chrome hiện tại.

## Cài và chạy

1. Checkout nhánh `frontend` của repo trên máy.
2. Trong Chrome, mở `chrome://extensions`, bật **Chế độ nhà phát triển** và bấm **Tải tiện ích đã giải nén**. Chọn thư mục `extension/` của repo. Ghim **CallGuard cho Google Meet** trên thanh công cụ. Bạn cũng có thể mở thanh bên bằng `Alt+Shift+Y` nếu phím tắt khả dụng.
3. Bấm biểu tượng **CallGuard** để mở thanh bên Chrome cạnh trang hiện tại. Đổi cài đặt hoặc bấm **Thử thông báo** trong **Cài đặt**. Nếu chưa thấy thông báo, kiểm tra quyền thông báo của Chrome và chế độ Không làm phiền.
4. **Local** là máy chủ mặc định. Chạy backend Python theo [README gốc](../README.md) và kiểm tra `http://127.0.0.1:8000/api/health` trả `200`. Tiện ích gọi trực tiếp backend trên cổng 8000. Để dùng máy chủ đã triển khai, chọn **Vercel** trong thanh bên. Tiện ích kiểm tra kết nối trước khi bật bảo vệ. Lựa chọn áp dụng từ phiên bảo vệ kế tiếp.
5. Tham gia cuộc gọi Meet 1–1 rồi bấm **Bảo vệ cuộc gọi này** trên biểu tượng tiện ích. Nếu phân tích hình đang bật, chọn nút trên ô camera của đối phương. Nếu ô thay đổi, mở tiện ích và bấm **Chọn ô người đối diện**. Nhãn `ON` báo đang bảo vệ và `!` báo kết nối hoặc phân tích tạm gián đoạn.
6. Mở lại thanh bên và xem **Tiếng từ tab Meet** khi người bên kia nói. Thanh mức âm cho biết tab đang có tín hiệu. Trong thanh bên, đối chiếu số đoạn thu, gửi, nhận phản hồi và bỏ qua, cùng trạng thái mô hình nội dung và giọng giả. Hai cảnh báo có thể xuất hiện độc lập ngay trong Meet và trong lịch sử.
7. Nếu mục **Nội dung** báo mô hình chưa sẵn sàng, chạy `python3 models/download_whisper.py` từ gốc repo và kiểm tra script xác minh thành công checkpoint Whisper. Sau đó gửi lại một mẫu có tiếng nói. Để kiểm tra cả nhánh nhận diện theo ngữ nghĩa, xem log backend có dòng `Prewarmed embedding checkpoint` sau khi chạy `python3 models/provision_checkpoints.py` và khởi động lại backend. Nếu gặp HTTP 502, kiểm tra backend Python ở cổng 8000.

Tiện ích dùng cùng bộ thu theo lượt nói với mic web. Silero và mức tiếng trên nền ồn xác định khi nào bắt đầu thu. Tiện ích giữ 250 ms trước tiếng nói và chốt sau khoảng 1,2 giây ngừng nói khi có ít nhất 0,6 giây lời. Lượt dài ưu tiên tách ở nhịp nghỉ sau 12 giây. Nếu phải cắt ở 20 giây, hai phần có 0,5 giây chồng lấn và mang cùng số lượt. Thanh bên hiển thị trạng thái thu, đoạn đang chờ và số đoạn bị bỏ qua khi máy chủ còn bận.

Phân tích tiếng trên Vercel chờ tối đa 45 giây mỗi yêu cầu. Trên Local thời hạn là 20 giây. Nếu thấy **Máy chủ phản hồi quá chậm**, mẫu đã được gửi nhưng phản hồi chưa về đúng hạn.

Mở thanh bên để xem tối đa 10 đoạn gần nhất, khoảng thời gian tính từ lúc bắt đầu thu và kết quả của nhánh lời nói. Mở từng đoạn để xem điểm từng nhánh và thời gian phản hồi. Chỉ các cảnh báo đi vào **Lịch sử cảnh báo**. Meet và Realtime cùng dùng model trên máy chủ đã chọn. Điểm giọng hiển thị và cảnh báo giọng tổng hợp dùng `voice_fake_score` sau khi backend điều chỉnh theo ngữ cảnh.

Bật **Lọc nhiễu lời nói** trước khi bắt đầu phiên nếu backend đã cài bộ lọc theo [hướng dẫn backend](../backend/api/README.md#thử-harmochrono-với-mic-trực-tiếp-hoặc-meet). Tiện ích gửi WAV 48 kHz để backend lọc trước Whisper. Nhánh AASIST-L dùng tiếng gốc. Kiểm tra mục **Chi tiết âm thanh** để biết backend đã lọc hay dùng tiếng gốc.

## Kiểm thử trên Meet thật

- Dùng hai thiết bị có tai nghe và có sự đồng ý của người tham gia. Tắt hai camera và đóng thanh bên. Khoa nói khi đầu kia tắt mic, sau đó đổi lượt. Thanh mức âm phản ứng khi đầu kia nói, mục tiêu trong 1 giây. Luồng bảo vệ tiếp tục khi đóng thanh bên. Mở lại để xem trạng thái.
- Với nội dung, chuẩn bị tối thiểu 10 ca dụ lừa và 10 ca đối chứng. Nhờ thành viên khác tự diễn đạt để kiểm tra, gồm mạo danh, ép chuyển tiền, lấy thông tin bảo mật, lời kể, lời khuyên phòng tránh và câu kéo qua hai đoạn thu. Ghi số cảnh báo đúng, báo nhầm và bỏ sót. Mục tiêu ban đầu ít nhất 8/10 ca nguy hiểm và tối đa 1/10 ca báo nhầm.
- Với giọng giả, phát cặp giọng thật và giọng tổng hợp nói cùng một nội dung bình thường, qua thiết bị ở đầu bên kia. Dùng người nói khác để kiểm tra lại sau khi chọn ngưỡng. Ngưỡng ban đầu 0,70 lấy theo điểm của bộ dò hiện có. Cần hiệu chuẩn trên âm thanh thực sự đi qua Meet.
- Ghi thời gian từ lúc người bên kia nói xong phần đủ bằng chứng tới khi thẻ hiện trong Meet, tính trung vị và p95 trên ít nhất 20 lượt. Lịch sử hiển thị thời gian từ cuối đoạn thu đến lúc hiện thẻ để đối chiếu độ trễ xử lý. Ghi riêng các lượt không có cảnh báo.
- Thử dừng bảo vệ, rời phòng, tắt backend và mô hình chưa sẵn sàng. Kiểm tra trạng thái và xác nhận phiên đã dừng không hiện cảnh báo từ kết quả trả muộn.

Bộ VAD chạy trên thiết bị với Silero legacy từ gói `@ricky0123/vad-web@0.0.31` và ONNX Runtime Web `1.14.0` (WASM một luồng). Model, runtime và giấy phép nằm trong `extension/vad/`, cũng là thư mục tài nguyên tĩnh của Vite.
