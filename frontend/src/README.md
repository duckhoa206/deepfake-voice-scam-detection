# Mã giao diện

- [`main.jsx`](main.jsx) khởi động React.
- [`App.jsx`](App.jsx) mở thẳng màn hình kiểm tra cuộc gọi.
- [`ProjectOverview.jsx`](ProjectOverview.jsx) và [`UploadAnalysis.jsx`](UploadAnalysis.jsx) lưu giao diện giới thiệu và kiểm tra tệp từ bản trước.
- [`LiveCamera.jsx`](LiveCamera.jsx) quản lý quyền riêng cho mic và camera, hiển thị cảnh báo và chạy kịch bản demo.
- [`liveAudio.js`](liveAudio.js) ghi và gửi lần lượt từng đoạn âm thanh từ mic tới `/api/analyze`.
- [`media.js`](media.js) trích các khung hình mẫu trong trình duyệt.
- [`audio.js`](audio.js) chuyển âm thanh sang WAV PCM16 mono 16 kHz, tối đa 30 giây. [`AnalysisDetails.jsx`](AnalysisDetails.jsx) hiển thị các điểm thành phần và bằng chứng.
- [`style.css`](style.css) định nghĩa giao diện trên điện thoại và máy tính.

Xem [hướng dẫn frontend](../README.md) để chạy và build.
