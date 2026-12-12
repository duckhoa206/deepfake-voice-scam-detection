# Frontend

**Phụ trách** Khoa. Trao đổi với Quân về hợp đồng API và luồng kiểm tra đầu cuối. [Bảng phân công](../README.md#phân-công-nhóm) · [Hợp đồng API](../backend/api/README.md)

Giao diện dùng React và Vite. Mã giao diện nằm trong [`src/`](src/README.md).

Từ thư mục `frontend/`, chạy các lệnh sau.

```bash
npm ci
npm run dev
```

Mở địa chỉ Vite để vào **Kiểm tra trong cuộc gọi**. Mic và camera đều tắt khi mở trang. Chọn **Bật mic và phân tích** hoặc **Bật camera và phân tích**, rồi cấp quyền khi trình duyệt hỏi. Có thể chọn camera thật hoặc camera ảo trong **Thiết bị đầu vào**. Bấm **Dừng kiểm tra** để tắt cả hai thiết bị. Truy cập qua HTTPS hoặc localhost.

Khi bật mic, nói thử để xem vạch **Tín hiệu mic** thay đổi. Với Web Audio đang hoạt động, Silero VAD chạy trên thiết bị. Mic mở đoạn khi điểm lời nói ≥ 0,65 và mức âm ≥ −38 dBFS trong hai khung liên tiếp, giữ đoạn ở ≥ 0,35 và ≥ −48 dBFS. Bộ thu giữ 250 ms trước khung ứng viên đầu tiên và gửi khi mất điều kiện giữ liên tục 1 giây hoặc đoạn đạt 10 giây. Nếu Web Audio bị treo hoặc thiếu AudioWorklet, trình duyệt dùng luồng MediaRecorder dự phòng và chỉ gửi đoạn đã nhận tín hiệu đạt ngưỡng. Trình duyệt tiếp tục thu khi máy chủ đang phân tích và hiện số đoạn đã nhận phản hồi. Nếu xử lý chậm, trình duyệt giữ đoạn hoàn chỉnh mới nhất đang chờ, nên số đoạn có thể nhảy. Đầu vào là mic của thiết bị. Trang không lưu, phát lại hay thu trực tiếp tiếng từ ứng dụng gọi.

Khi bật camera, trình duyệt vừa xem trước vừa lấy một khung JPEG mới ngay khi đến lượt gửi. Khi máy chủ xử lý nhanh, các lượt camera cách nhau khoảng 2 giây. Mic và camera dùng chung hàng chờ một request đang xử lý để tránh báo bận. Kết quả hình ảnh và âm thanh xuất hiện riêng. Mốc bằng chứng âm thanh tính từ đầu đoạn tương ứng. Cảnh báo đỏ xuất hiện khi máy chủ trả mức nghi vấn cao. Backend cần checkpoint để suy luận. [Chuẩn bị checkpoint và chạy backend](../backend/api/README.md#chạy-và-triển-khai-cpu)

Chọn **Tải tệp** ở thanh đầu trang để kiểm tra ảnh, video hoặc âm thanh. Với video, bật **Gửi kèm tiếng trong video** nếu cần phân tích cả tiếng.

## Đầu ra frontend cho nhóm voice và hình ảnh

Trình duyệt gửi **`POST /api/analyze`** với `Content-Type: application/json`. Khi chạy Vite riêng, proxy mặc định là **`http://127.0.0.1:8000/api/analyze`**. Với Vercel Services, [`vercel.json`](../vercel.json) chuyển đường dẫn này sang service `backend` trên cùng tên miền. Điểm nhận của nhóm backend là [`backend/api/analyze.py`](../backend/api/analyze.py).

Handler giải mã `audio_wav` và chuyển byte WAV vào [`analyze_voice`](../backend/src/voice_detector.py). Với `frames`, backend giải mã, kiểm tra chất lượng ảnh rồi chuyển từng khung hợp lệ vào [`predict_frame`](../backend/src/detector.py).

| Nguồn | `media_type` | Trường gửi cho backend |
| --- | --- | --- |
| Mic trực tiếp | `audio` | `audio_wav`, tối đa 10 giây mỗi đoạn thu. `source_sample_rate_hz` chỉ có khi trình duyệt cung cấp tần số gốc của mic. |
| Tệp âm thanh | `audio` | `audio_wav`, tối đa 30 giây. |
| Ảnh tải lên | `image` | `frames`, một ảnh JPEG. |
| Camera trực tiếp | `image` | `frames`, một ảnh JPEG lấy lúc gửi. |
| Video tải lên | `video` | `frames`, sáu ảnh JPEG lấy rải đều trong video. |
| Video tải lên có bật gửi tiếng | `video` | `frames` và `audio_wav` trong cùng request. Video tối đa 30 giây. |

`audio_wav` là **WAV PCM16 little-endian, mono, 16 kHz** mã hóa base64. Mỗi phần tử của `frames` là **JPEG base64**, cạnh dài tối đa **768 px**. Cả hai bỏ tiền tố `data:`. Backend giới hạn body ở **4 MiB**. Mic và camera trực tiếp gửi request riêng.

Backend xử lý xong trả JSON về cùng request. Giao diện dùng `status`, `risk_level` và `score`. Nếu có âm thanh, API còn có thể trả điểm và trạng thái từng nhánh, `reason_codes` và `evidence`. Mốc bằng chứng tính bằng giây từ đầu clip hoặc đoạn mic. Xem ví dụ request, response và mã lỗi trong [hợp đồng API](../backend/api/README.md).

Để xem dữ liệu FE thực sự gửi, mở **DevTools → Network → analyze**, xem **Payload** và **Response**. Bundle tĩnh nằm ở **`frontend/dist/`** sau khi chạy `npm run build` trong `frontend/`. Dữ liệu của từng phiên được gửi qua API.
