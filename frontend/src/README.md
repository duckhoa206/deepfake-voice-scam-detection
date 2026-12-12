# Mã giao diện

- [`main.jsx`](main.jsx) khởi động React.
- [`App.jsx`](App.jsx) đặt **Tổng quan**, **Hướng dẫn**, **Trực tiếp** và **Tải tệp** trên cùng một trang và đồng bộ điều hướng với vị trí cuộn.
- [`UploadAnalysis.jsx`](UploadAnalysis.jsx) chuẩn bị ảnh, video và âm thanh từ tệp rồi gửi tới `/api/analyze`.
- [`ProjectOverview.jsx`](ProjectOverview.jsx) dựng màn hình mở đầu và hiệu ứng cuộn quanh biểu tượng CallGuard.
- [`LiveCamera.jsx`](LiveCamera.jsx) quản lý quyền riêng cho mic và camera, hiển thị kết quả và cảnh báo trực tiếp.
- [`liveAudio.js`](liveAudio.js) ghi liên tục khi chờ phản hồi và giữ đoạn mới nhất để gửi tới `/api/analyze`.
- [`media.js`](media.js) trích các khung hình mẫu trong trình duyệt.
- [`audio.js`](audio.js) chuyển âm thanh sang WAV PCM16 mono 16 kHz, tối đa 30 giây. [`AnalysisDetails.jsx`](AnalysisDetails.jsx) hiển thị các điểm thành phần và bằng chứng.
- [`style.css`](style.css) định nghĩa giao diện trên điện thoại và máy tính.

Xem [hướng dẫn frontend](../README.md) để chạy và build.

Ảnh minh họa ở Tổng quan được lưu cục bộ dưới dạng WebP. Ảnh cuộc gọi đến của [cottonbro studio](https://www.pexels.com/photo/close-up-shot-of-a-person-calling-on-a-phone-6862844/) và ảnh cuộc gọi video của [Mikhail Nilov](https://www.pexels.com/photo/a-person-holding-a-cellphone-while-having-a-video-call-7681019/) lấy từ Pexels.
