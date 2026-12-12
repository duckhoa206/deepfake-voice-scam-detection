# Mã giao diện

- [`main.jsx`](main.jsx) khởi động React.
- [`App.jsx`](App.jsx) mở màn hình kiểm tra cuộc gọi và chuyển giữa **Trực tiếp** và **Tải tệp**.
- [`UploadAnalysis.jsx`](UploadAnalysis.jsx) chuẩn bị ảnh, video và âm thanh từ tệp rồi gửi tới `/api/analyze`.
- [`ProjectOverview.jsx`](ProjectOverview.jsx) lưu phần giới thiệu từ bản trước.
- [`LiveCamera.jsx`](LiveCamera.jsx) quản lý quyền riêng cho mic và camera, hiển thị kết quả và cảnh báo trực tiếp.
- [`liveAudio.js`](liveAudio.js) ghi liên tục khi chờ phản hồi và giữ đoạn mới nhất để gửi tới `/api/analyze`.
- [`media.js`](media.js) trích các khung hình mẫu trong trình duyệt.
- [`audio.js`](audio.js) chuyển âm thanh sang WAV PCM16 mono 16 kHz, tối đa 30 giây. [`AnalysisDetails.jsx`](AnalysisDetails.jsx) hiển thị các điểm thành phần và bằng chứng.
- [`style.css`](style.css) định nghĩa giao diện trên điện thoại và máy tính.

Xem [hướng dẫn frontend](../README.md) để chạy và build.
