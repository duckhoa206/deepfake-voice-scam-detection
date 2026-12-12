# Kế hoạch MVP phát hiện deepfake trực tiếp qua webcam

**Giai đoạn hiện tại: chuẩn bị và duyệt thiết kế.** Khoa, Quân, Hoàng và Thạch dùng chung file này để theo dõi việc chuẩn bị. Bản đã deploy là nguyên mẫu tải tệp. Nhóm đã chọn webcam thật hoặc camera ảo làm nguồn video cho MVP. Mô hình, ngưỡng cảnh báo và nhịp lấy mẫu vẫn cần thử nghiệm. Các con số dùng để thiết kế ca thử dưới đây là đề xuất cho nhóm duyệt.

**Câu hỏi demo:** Khi một phiên đang hiển thị người thật chuyển sang hình thay mặt trong vài giây, người xem có nhận được cảnh báo trước khi đoạn giả kết thúc không? Khi camera tối hoặc người tham gia ra khỏi khung hình, web cần nói rõ vì sao chưa đánh giá được. Trong tình huống có yêu cầu chuyển tiền, giao diện hướng dẫn gọi lại số quen thuộc để xác minh. Phạm vi demo là hình ảnh trên web. Micro, Zalo/Meet và cuộc gọi điện thoại thuộc các hướng sau MVP.

## 1. Bảng bàn giao trước khi code

| Người phụ trách | Việc thực hiện theo thứ tự | Đầu ra và người kiểm tra | Trạng thái |
| --- | --- | --- | --- |
| Hoàng · Dataset | Chọn một cặp hình thật/thay mặt có quyền dùng, lập các ca ở mục 2, đánh dấu khoảng thời gian và điều kiện quay. | Bảng ca thử kèm một ví dụ đã gán nhãn. Thạch kiểm tra có đọc được mẫu và tái hiện đúng chuyển cảnh. | Chờ chuẩn bị |
| Thạch · Model | Dùng bảng của Hoàng để chọn một mô hình đối chứng. Ghi nguồn trọng số, giấy phép, tiền xử lý, nhãn đầu ra, thiết bị chạy và cách chọn ngưỡng trên tập hiệu chỉnh. | Phiếu mô hình và cách so sánh hai chế độ lấy mẫu. Quân kiểm tra có thể diễn giải đầu ra, nhất là chiều của điểm thật/giả. | Chờ chuẩn bị |
| Quân · Backend | Cùng Thạch chốt đầu vào một lần suy luận. Cùng Khoa chốt ví dụ cho kết quả, thiếu chất lượng, lỗi hệ thống và thời điểm trả về. | Bảng giao tiếp ở mục 4 có ví dụ hai bên thống nhất. Khoa đối chiếu mỗi phản hồi với một trạng thái màn hình. | Chờ chuẩn bị |
| Khoa · Frontend | Phác màn hình chọn nguồn, bắt đầu, đang phân tích, cảnh báo và dừng. Viết lời hướng dẫn cho trường hợp thiếu sáng, mất mặt, từ chối cấp quyền và mất kết nối. | Một bản phác và kịch bản demo trên điện thoại hoặc máy tính. Hoàng dùng bản phác đi thử một ca và chỉ ra khi nào người xem nhận cảnh báo. | Chờ chuẩn bị |

Mỗi người cập nhật dòng của mình theo thứ tự **Chờ chuẩn bị → Đang làm → Chờ duyệt → Đã duyệt**. Khi chuyển sang *Chờ duyệt*, gắn liên kết đầu ra hoặc ghi trực tiếp ví dụ vào file này. Người kiểm tra ghi tên và kết luận. Nếu chưa đạt, ghi điểm cần sửa và trả lại *Đang làm*. Nếu phụ thuộc dữ liệu hoặc thiết bị, ghi rõ đang chờ gì và ai có thể cung cấp.

## 2. Quy tắc dựng ca thử và gán nhãn

| Ca | Cách dựng | Điều cần quan sát |
| --- | --- | --- |
| A · Webcam thật | Một người đã đồng ý tham gia nhìn vào webcam, nói và quay đầu tự nhiên trong 60 giây. | Số cảnh báo nhầm trong điều kiện rõ mặt. |
| B · Camera ảo, hình thật | Đưa cùng nội dung thật của A qua camera ảo, giữ độ phân giải và ánh sáng gần nhất có thể. | Nếu chỉ B báo giả, ghi nhận ảnh hưởng của đường truyền hình qua camera ảo. |
| C · Đoạn giả ngắn | Giữ cùng đường camera ảo từ đầu đến cuối. Xen đoạn thay mặt dài 0,5 giây, 1 giây và 3 giây giữa các đoạn thật. Ghi thời điểm chuyển thực tế ở đầu nhận. | Đoạn nào bị bỏ sót hoặc cảnh báo đến khi hình đã trở lại thật. |
| D · Chất lượng thấp | Lặp lại nội dung thật và giả khi giảm sáng, che một phần mặt hoặc ra khỏi khung. Mỗi lượt chỉ đổi một điều kiện. | Khi nào web yêu cầu cải thiện hình ảnh, khi nào vẫn phát cảnh báo nhầm hoặc bỏ sót. |

- Dùng mã phiên, mã người tham gia, loại nguồn, thiết bị, độ phân giải, điều kiện sáng và chế độ lấy mẫu cho từng lượt. Chỉ lưu hoặc chia sẻ hình có sự đồng ý và quyền sử dụng phù hợp. Đưa bảng số liệu tổng hợp vào repo, giữ video thô trong vùng dữ liệu cục bộ.
- Lấy lúc video bắt đầu hiển thị làm mốc 0 ms. Gán nhãn theo khoảng `[bắt đầu, kết thúc)` liên tiếp, không chồng nhau. Ví dụ đoạn giả từ 5.000 đến 6.000 ms gồm mẫu ở 5.000 ms; mẫu ở 6.000 ms đã thuộc đoạn kế. Ghi chất lượng vào cột riêng để giữ được nhãn thật/giả ngay cả khi hình tối.
- Ghi nhãn từ lịch chuyển cảnh hoặc bản ghi đầu nhận đã được người thứ hai kiểm tra. Không dùng điểm mô hình để đặt nhãn. Nếu thao tác tay không đủ chính xác cho đoạn 0,5 giây, đánh dấu lượt đó để đo lại.
- Tách tập hiệu chỉnh và tập kiểm tra theo người và clip nguồn. Giữ clip gốc cùng mọi biến thể nén, đổi sáng hoặc thay mặt của nó trong cùng một tập. Chốt ngưỡng trước khi mở kết quả tập kiểm tra.

## 3. Quy tắc so sánh và tính kết quả

Thử hai chế độ trên cùng chuỗi hình, mô hình, ngưỡng và thiết bị. Mốc đối chứng đề xuất lấy một mẫu mỗi giây. Chế độ thích ứng bắt đầu như đối chứng, rút xuống 250 ms sau mẫu nghi vấn cao hoặc chưa chắc chắn, rồi trở về một giây sau mẫu nghi vấn thấp. Chỉ gửi yêu cầu kế tiếp khi yêu cầu trước đã kết thúc. Ghi nhịp thực đo vì máy có thể chậm hơn nhịp đặt. Một đoạn giả nằm trọn giữa hai mẫu có thể bị bỏ qua ở cả hai chế độ.

| Chỉ số | Quy tắc tính |
| --- | --- |
| Đoạn giả phát hiện kịp | Cả thời điểm **lấy mẫu giả** và thời điểm **hiện cảnh báo cao** phải nằm trong cùng đoạn giả. Mỗi đoạn tính tối đa một lần. Báo số phát hiện kịp trên tổng số đoạn, tách theo độ dài. |
| Độ trễ | Thời điểm hiện cảnh báo kịp đầu tiên trừ thời điểm đoạn giả bắt đầu. Báo trung vị cùng số đoạn đo được. Ví dụ đoạn giả 5.000–6.000 ms, cảnh báo ở 5.700 ms có độ trễ 700 ms. Nếu hiện ở 6.100 ms thì ghi là trễ và đoạn đó chưa được phát hiện kịp. |
| Báo nhầm | Đếm lần màn hình chuyển sang nghi vấn cao trong đoạn thật, chia cho tổng số phút hình thật. Một cảnh báo hiển thị liên tục chỉ tính một lần. Ghi riêng cảnh báo đến muộn từ mẫu giả trước đó để giải thích nguyên nhân. |
| Thiếu chất lượng, lỗi và chi phí | Ghi số mẫu thiếu chất lượng, mất kết nối, mô hình chưa sẵn sàng và số yêu cầu/phút. Một đoạn giả chỉ có mẫu thiếu chất lượng vẫn nằm trong mẫu số của chỉ số phát hiện kịp. |

Chọn chế độ thích ứng cho demo nếu phát hiện kịp thêm đoạn giả trên tập kiểm tra và số cảnh báo nhầm/phút không tăng. Nếu kết quả trái chiều, ghi cả hai giá trị và quyết định của nhóm. Khi mẫu còn ít, báo số đếm theo ca và thiết bị.

## 4. Luồng giao tiếp dự kiến để Khoa và Quân duyệt

1. Người dùng chọn camera và bấm **Bắt đầu**. Trình duyệt xin quyền camera, hiển thị hình và lấy mẫu. Nếu bị từ chối quyền, hiển thị cách cấp lại quyền.
2. Frontend gửi một khung JPEG tới API Python. Gắn mã mẫu trong nhật ký phía trình duyệt để nối được thời điểm lấy mẫu với lúc kết quả xuất hiện. Ví dụ đề xuất cho phản hồi là `{"status":"analyzed","risk":"high"}`. Ba mức đánh giá là thấp, chưa chắc chắn và cao.
3. Ví dụ hình quá tối: `{"status":"insufficient_quality","reason":"poor_light"}`, màn hình nhắc tăng ánh sáng. Ví dụ mô hình chưa tải được: `{"status":"model_unavailable"}`, màn hình báo chưa có kết quả. Khi mất kết nối, bỏ cảnh báo cũ khỏi vị trí kết quả hiện tại.
4. Khi người dùng bấm **Dừng**, tắt camera, dừng gửi mẫu và bỏ phản hồi về muộn của phiên cũ. Nhật ký thử nghiệm chỉ cần mã phiên/mẫu, thời điểm, trạng thái, mức nghi vấn và phiên bản mô hình. Quân cập nhật [hợp đồng API](backend/api/README.md) sau khi thiết kế được duyệt.

## 5. Theo dõi các cải tiến trong bản tổng quan

Mỗi dòng dưới đây là một giả thuyết cần kiểm chứng. Trạng thái ban đầu của tất cả các hướng là **đề xuất**. Khi nhận làm một hướng, ghi tập dữ liệu, cấu hình đối chứng, người duyệt và kết quả vào cùng dòng. Các số liệu từ bài báo chỉ dùng làm tài liệu tham khảo.

| Hướng | Phép thử hoặc đầu ra cần có | Đầu mối |
| --- | --- | --- |
| Cảnh báo trực tiếp, đoạn giả ngắn, giải thích tiếng Việt | Thực hiện A–D. Hiển thị nguyên nhân đã quan sát được, đo thời gian đến cảnh báo và hỏi người xem họ sẽ làm gì trước khi chuyển tiền. | Khoa + Quân |
| CNN kết hợp ViT hoặc Mamba nhẹ | So với một mô hình đơn trên cùng phần cứng. Ghi bộ nhớ, độ trễ đầu cuối và số đoạn phát hiện kịp. | Thạch |
| Tín hiệu sinh lý, vi biểu cảm và tần số | Thêm riêng từng nhánh như chuyển động mặt, rPPG hoặc DCT. So sánh khi đủ sáng, thiếu sáng và nén; kiểm tra tín hiệu còn dùng được ở nhịp lấy mẫu nào. | Thạch + Hoàng |
| Đa phương thức, mất luồng và lệch thời gian | So hình riêng với kết hợp hình, giọng và văn bản. Thử mất tiếng và trễ tiếng có kiểm soát. Đo báo nhầm khi đường truyền gây lệch khẩu hình. | Thạch + Quân |
| Tự giám sát, zero-shot và rò rỉ danh tính | Huấn luyện mốc chỉ dùng mẫu thật; kiểm tra trên người và công cụ tạo giả chưa gặp. Báo riêng từng nhóm. | Hoàng + Thạch |
| Giả mạo vật lý và kỹ thuật số | Tách người thật, hình phát lại từ màn hình và hình thay mặt trực tiếp. Báo nhầm/bỏ sót theo từng loại. | Hoàng |
| Nhiều người, toàn thân và nền | Gán nhãn đối tượng hoặc vùng bị chỉnh trong cảnh hai người. Đo chọn đúng đối tượng/vùng và chi phí tăng thêm. | Hoàng + Thạch |
| Giải thích theo vùng và thời gian | Đối chiếu vùng/đoạn mô hình đánh dấu với nhãn chỉnh sửa. Đo độ trùng và thời gian dựng giải thích. | Thạch + Khoa |
| Độ bền trước biến đổi và nhiễu đối kháng | Dùng bộ kiểm thử phòng thủ có sẵn, ghi riêng mức suy giảm theo dạng biến đổi hình, tiếng và chữ. | Hoàng + Thạch |
| Phòng vệ chủ động, thủy vân và chứng thực nguồn gốc | So bản có dấu và bản qua nén; đo khả năng đọc dấu, kiểm tra bằng chứng nguồn gốc, chi phí lưu vết. Khi thiếu dấu, hiển thị trạng thái chưa xác minh nguồn. | Quân + Thạch |
| Thích ứng liên tục và học liên kết | Mô phỏng hai thiết bị có dữ liệu khác nhau; so mô hình cố định với bản cập nhật, đo cả cải thiện trên thiết bị mới và suy giảm trên thiết bị cũ. | Thạch + Quân |
| Dữ liệu Việt Nam và cảnh báo xuyên nền tảng | Xây danh mục nguồn có quyền dùng, ghi giọng vùng miền nếu có audio và đặc điểm nén theo nền tảng. Xác định từng nền tảng cho phép nhận luồng bằng cách nào trước khi cam kết tích hợp. | Hoàng + Quân |

**Mốc chốt trước khi lập trình:** cả nhóm duyệt một ca thật và một ca thật → giả → thật, tự tính cùng một kết quả từ ví dụ ở mục 3, rồi thống nhất mô hình đối chứng, cách hiển thị và người giữ nhãn kiểm tra. Khoa ghi ngày duyệt và quyết định ngay dưới mục này. Hiện chưa chốt ngày hoặc mục tiêu độ chính xác.

**Nguồn để đối chiếu:** [Bản tổng quan của nhóm](docs/tong%20quan%20de%20tai.docx) · [Bộ bài trên Drive](https://drive.google.com/drive/folders/1wLJ18osqwvlDNn79ErikfhZU568zhFog) · [Danh sách nguồn NotebookLM cần bổ sung](https://notebook.google.com/notebook/72670d20-54f7-41bd-9dc7-0889ce13d976). Nhóm cần đối chiếu bộ NotebookLM trước khi đưa ra tuyên bố về tính mới.
