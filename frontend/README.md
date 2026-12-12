# Frontend

**Phụ trách** Khoa. Trao đổi với Quân về hợp đồng API và luồng kiểm tra đầu cuối. [Bảng phân công](../README.md#phân-công-nhóm) · [Hợp đồng API](../backend/api/README.md)

Giao diện dùng React và Vite. Mã giao diện nằm trong [`src/`](src/README.md).

Từ thư mục `frontend/`, chạy các lệnh sau.

```bash
npm ci
npm run dev
```

Mở địa chỉ Vite để vào thẳng **Kiểm tra trong cuộc gọi**. Mic và camera đều tắt khi mở trang. Bật riêng từng thiết bị rồi cấp quyền khi trình duyệt hỏi. **Tùy chọn kiểm tra** mở sẵn bên cạnh khung xem trước trên máy tính và nằm bên dưới trên điện thoại. Tại đây bạn có thể chọn camera thật, camera ảo hoặc **Chạy demo không cần thiết bị** với kịch bản âm thanh hay video. Bấm **Dừng kiểm tra** để tắt hai thiết bị hoặc dừng demo. Trình duyệt yêu cầu HTTPS hoặc localhost để truy cập mic và camera.

Khi bật mic, hãy nói thử để xem vạch **Tín hiệu mic** thay đổi. Trình duyệt gửi lần lượt các đoạn khoảng 5 giây tới `/api/analyze` và ghi số đoạn khi máy chủ phản hồi. Đầu vào là mic của thiết bị. Trang không lưu, phát lại hay thu trực tiếp tiếng từ ứng dụng gọi.

Bật camera để xem trước. Chọn thêm **Phân tích khung hình camera** để gửi từng lô hai ảnh JPEG tới cùng API. Kết quả âm thanh và hình ảnh hiện riêng. Mốc bằng chứng âm thanh tính từ đầu đoạn được ghi trên kết quả.

Cảnh báo âm thanh xuất hiện khi máy chủ trả mức nghi vấn cao. Backend nhận WAV PCM16 từ mic và cần checkpoint cục bộ để phân tích. Nếu máy chủ báo mô hình chưa sẵn sàng, giao diện báo lý do và tắt mic. Có thể xem trước cảnh báo qua chế độ mô phỏng. [Hợp đồng API và hướng dẫn chuẩn bị checkpoint](../backend/api/README.md)

Chọn **Tải tệp** ở thanh đầu trang để kiểm tra ảnh, video hoặc âm thanh. Với video, bật **Gửi kèm tiếng trong video** nếu cần phân tích cả tiếng.

## Đầu ra frontend cho nhóm voice và hình ảnh

Trình duyệt gửi **`POST /api/analyze`** với `Content-Type: application/json`. Khi chạy Vite riêng, proxy mặc định là **`http://127.0.0.1:8000/api/analyze`**. Với Vercel Services, [`vercel.json`](../vercel.json) chuyển đường dẫn này sang service `backend` trên cùng tên miền. Điểm nhận của nhóm backend là [`backend/api/analyze.py`](../backend/api/analyze.py).

Handler giải mã `audio_wav` và chuyển byte WAV vào [`analyze_voice`](../backend/src/voice_detector.py). Với `frames`, backend giải mã, kiểm tra chất lượng ảnh rồi chuyển từng khung hợp lệ vào [`predict_frame`](../backend/src/detector.py).

| Nguồn | `media_type` | Trường gửi cho backend |
| --- | --- | --- |
| Mic trực tiếp | `audio` | `audio_wav`, khoảng 5 giây mỗi đoạn. `source_sample_rate_hz` chỉ có khi trình duyệt cung cấp tần số gốc của mic. |
| Tệp âm thanh | `audio` | `audio_wav`, tối đa 30 giây. |
| Ảnh tải lên | `image` | `frames`, một ảnh JPEG. |
| Camera trực tiếp có bật phân tích | `video` | `frames`, hai ảnh JPEG mỗi lô. |
| Video tải lên | `video` | `frames`, sáu ảnh JPEG lấy rải đều trong video. |
| Video tải lên có bật gửi tiếng | `video` | `frames` và `audio_wav` trong cùng request. Video tối đa 30 giây. |

`audio_wav` là **WAV PCM16 little-endian, mono, 16 kHz** mã hóa base64. Mỗi phần tử của `frames` là **JPEG base64**, cạnh dài tối đa **768 px**. Cả hai bỏ tiền tố `data:`. Backend giới hạn body ở **4 MiB**. Mic và camera trực tiếp gửi request riêng.

Backend xử lý xong trả JSON về cùng request. Giao diện dùng `status`, `risk_level` và `score`. Nếu có âm thanh, API còn có thể trả điểm và trạng thái từng nhánh, `reason_codes` và `evidence`. Mốc bằng chứng tính bằng giây từ đầu clip hoặc đoạn mic. Xem ví dụ request, response và mã lỗi trong [hợp đồng API](../backend/api/README.md).

Để xem dữ liệu FE thực sự gửi, mở **DevTools → Network → analyze**, xem **Payload** và **Response**. Bundle tĩnh nằm ở **`frontend/dist/`** sau khi chạy `npm run build` trong `frontend/`. Dữ liệu của từng phiên được gửi qua API.
