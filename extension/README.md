# AI-Scam cho Google Meet

Bản thử nội bộ dùng Chrome desktop 116+ và cuộc gọi Meet 1–1 có sự đồng ý của hai người. Tiện ích phân tích tiếng phát từ tab Meet và hình từ ô camera bạn chọn. Trang quản lý lưu cài đặt và lịch sử trên hồ sơ Chrome hiện tại.

## Cài và chạy

1. Checkout nhánh `frontend` của repo. Từ gốc repo, chạy `npm --prefix frontend ci` nếu chưa cài phụ thuộc, sau đó chạy `npm --prefix frontend run dev -- --port 5173 --strictPort`. Giữ terminal mở để dùng trang quản lý.
2. Trong Chrome, mở `chrome://extensions`, bật **Chế độ nhà phát triển** và bấm **Tải tiện ích đã giải nén**. Chọn thư mục `extension/` của repo. Ghim **AI-Scam cho Google Meet** trên thanh công cụ. Bạn cũng có thể mở tiện ích bằng `Alt+Shift+Y` nếu phím tắt khả dụng.
3. Bấm biểu tượng tiện ích, chọn **Quản lý trên web local**, rồi bấm **Thử thông báo**. Nếu chưa thấy thông báo, kiểm tra quyền thông báo của Chrome trong hệ điều hành và chế độ Không làm phiền.
4. Backend mặc định là [API production của nhóm](https://deepfake-voice-scam-detection.vercel.app/api/health). Để dùng backend local, chạy Python theo [README gốc](../README.md), bảo đảm Vite proxy tới backend và bật **Dùng API qua Vite local**. Các tùy chọn áp dụng từ phiên bảo vệ kế tiếp.
5. Tham gia cuộc gọi Meet 1–1 rồi bấm **Bảo vệ cuộc gọi này** trên biểu tượng tiện ích. Nếu phân tích hình đang bật, chọn nút trên ô camera của đối phương. Nếu ô thay đổi, mở tiện ích và bấm **Chọn ô người đối diện**. Nhãn `ON` báo đang bảo vệ và `!` báo kết nối hoặc phân tích tạm gián đoạn.
6. Thử tắt dashboard. Để diễn tập cảnh báo, người đối diện nói rõ **“Đọc cho tôi mã OTP ngay”** bằng tiếng Việt, dùng mã giả nếu cần. Mô hình quyết định cảnh báo dựa trên mẫu thu được. Câu **“Đừng đọc OTP cho ai”** là ca đối chứng. Mở lại dashboard để xem lịch sử, rồi bấm **Dừng bảo vệ** hoặc rời phòng.

## Kiểm thử trên Meet thật

- Dùng hai tài khoản trên hai máy hoặc hai hồ sơ Chrome, đeo tai nghe để hạn chế tiếng dội. Xác nhận bạn vẫn nghe đối phương khi bật bảo vệ. Lần lượt để đối phương nói, để đối phương im lặng và chỉ mình bạn nói.
- Chọn ô đối phương, sau đó đổi bố cục, tắt camera hoặc bắt đầu chia sẻ màn hình. Kiểm tra nhánh hình tạm dừng hoặc cần chọn lại. Mở DevTools của offscreen document trong `chrome://extensions` để kiểm tra request trong **Network**. Chỉ dùng mẫu kiểm thử đã được đồng ý.
- Thử đóng tab, rời phòng, dừng bảo vệ, mất mạng rồi bật lại. Mẫu đang chờ và phản hồi muộn của phiên đã dừng phải bị bỏ.
- Đo từ lúc đối phương nói xong đến lúc thông báo xuất hiện. Mục tiêu thử nghiệm là trung vị dưới 6 giây và P90 dưới 10 giây trên ít nhất 20 lượt. Bộ nghiệm thu gồm tối thiểu 10 ca nguy hiểm và 10 ca đối chứng, mục tiêu ít nhất 8/10 ca nguy hiểm và tối đa 1/10 ca báo nhầm.
