# EfficientNetB0 pilot sau khi kiểm tra notebook Kaggle — 12/12/2026

Đã huấn luyện một đầu phân loại B0 trên dữ liệu video pilot sẵn có, rồi chấm lại 385 khung đối chứng và clip mới. Đây là thử nghiệm chuyển hướng EfficientNetB0 của notebook sang PyTorch hiện có, không phải checkpoint do tác giả notebook cung cấp hoặc kết quả tái lập nguyên notebook. Chưa đổi model hoặc ngưỡng trên web.

## Vì sao không train theo CSV Kaggle

Đã tải FINAL_DATASET.csv công khai, có 6.557 dòng. REAL=1 (2.790 dòng), FAKE=0 (3.767 dòng), khác quy ước của backend nhóm. Tất cả FAKE được gắn fake_method=StyleGAN3 nhưng URL phân bố:

| Host gắn FAKE | Số dòng |
| --- | ---: |
| api.dicebear.com | 2.499 |
| api.multiavatar.com | 1.000 |
| randomuser.me | 198 |
| i.pravatar.cc | 70 |

Đã tải và xem mẫu DiceBear: ảnh hoạt hình Personas, không phải mặt người tổng hợp StyleGAN3. Đã tải được một ảnh RandomUser; tài liệu dịch vụ mô tả ảnh được chọn từ UI Faces. Một mẫu pravatar trả HTTP 403, một mẫu Multiavatar lỗi TLS. Đây không phải kiểm toán toàn bộ ảnh, nhưng đủ cho thấy nhãn/cách tạo không đáng tin để huấn luyện bộ phát hiện video thay mặt. Không tải hàng loạt hoặc đưa những ảnh này vào train.

CSV dùng cột dataset_split, notebook kiểm tra split nên rơi vào nhánh chia ngẫu nhiên. Bản mã notebook tải qua API không kèm output thực nghiệm; hai truy vấn endpoint output thử đều trả 404, không lấy được checkpoint đã train. Không suy ra rằng mọi cách tải khác đều không có checkpoint.

## Cấu hình đã chạy

- torchvision EfficientNetB0, trọng số IMAGENET1K_V1, backbone đóng băng và ở eval mode. GAP 1.280 chiều → Dropout 0,2 → Linear 1 logit. BCEWithLogitsLoss và sigmoid khi suy luận, **REAL=0 / FAKE=1**.
- YuNet đúng một mặt, padding 0%, sau đó dùng weights.transforms() chính thức: resize cạnh ngắn 256 bằng bicubic, center crop 224, đổi [0,1] và normalize ImageNet. Đây là tiền xử lý của torchvision, không áp quy tắc [0,255] của Keras sang PyTorch.
- Train trên 10 nhóm nguồn của archive dev (20 clip, 100 khung); validation 5 nhóm còn lại (10 clip, 50 khung); test giữ 15 nhóm archive test (30 clip, 150 khung). Assert source_id và person_id trong manifest không giao nhau. Source/person ID và quan hệ cặp trong manifest chưa xác minh thực địa, nhãn archive vẫn là nhãn thư mục chưa rõ cách tạo fake.
- Random seed 42; chọn 10/5 nhóm bằng thứ tự SHA-256 của seed+source_id trước khi train. Random horizontal flip, brightness/contrast jitter 0,1 trên train; batch 8, Adam lr 0,001. Backbone không cập nhật, có kiểm tra từng tensor trùng với ImageNet sau train.
- Tối đa 20 epoch, early stopping sau 5 epoch không cải thiện validation BCE. Dừng ở epoch 8, khôi phục epoch 3, validation BCE 0.672542. Chọn head theo validation loss; chọn ngưỡng trên validation để tối đa recall trong FPR ≤10%, rồi khóa trước khi tính metrics test. Validation chỉ có 5 clip thật nên giới hạn này thực tế yêu cầu 0/5 báo nhầm.
- Tập test đã được dùng trong các lượt so sánh model trước đây, nên đây là benchmark thăm dò dùng lại test, không phải một test mù độc lập cho quyết định chọn model cuối cùng.

## Kết quả

| Chỉ số | B0 pilot | Xception cùng validation |
| --- | ---: | ---: |
| AUC frame archive test | 0.832 | 0.545 |
| Accuracy clip | 73.3% | 60.0% |
| Recall clip | 46.7% (7/15) | 26.7% (4/15) |
| FPR clip | 0.0% (0/15) | 6.7% (1/15) |
| F1 clip | 0.636 | 0.400 |
| Ngưỡng validation khóa | 0.564954 | 0.921002 |

B0 có clip AUC 0.827. Điểm clip = (mean+max)/2, cần ≥2 điểm sau crop mặt, như nhánh video web. Zero FP trên 15 clip thật chưa chứng minh tỷ lệ báo nhầm thực tế bằng 0. Vẫn bỏ sót 8/15 clip giả tại ngưỡng đã khóa. Ngưỡng này là ngưỡng cảnh báo thử nghiệm riêng của B0, không phải cặp dual-threshold đã hoàn tất hiệu chỉnh và không đưa vào web.

Chấm được 384/385 khung, coverage 99.74%. CPU 4 luồng, batch 1 sau warm-up: classifier P50 27.6 ms, P95 38.9 ms. Có tính tiền xử lý torchvision và classifier trên crop có sẵn; chưa tính YuNet, mạng, cold start, giải mã hoặc mic. Chưa đo HTTP/camera end-to-end, GPU, ONNX hoặc Docker cho B0.

Ngoài archive: frame AUC SWAN-DF 0.598, NASA 0.600; FF++ chỉ có một nhãn trong mẫu nên không tính được AUC. B0 học từ archive nên so sánh với Xception pretrained là so sánh cấu hình sử dụng, không phải kiểm chứng hai kiến trúc được train bằng cùng dữ liệu.

## Clip mới

Trên 28 khung đã giải mã từ clip người dùng xác nhận là giả:

| Chế độ chọn mặt | Chấm được | Điểm cao nhất | Điểm tổng hợp |
| --- | ---: | ---: | ---: |
| Đúng một mặt | 4/28 | 0.5321 | 0.5149 |
| Thử chọn mặt lớn nhất | 20/28 | 0.6151 | 0.5191 |

Theo baseline 0,40/0,70, cả hai chế độ ở mức Uncertain, không đủ cảnh báo đỏ; cũng chưa đạt ngưỡng B0 đã khóa 0.564954. Đây là lấy mẫu dày offline. Upload 6 khung vẫn chỉ một khung có đúng một mặt, nên quy tắc video hiện tại trả insufficient_quality. Chọn mặt lớn nhất chưa tích hợp vào web và chưa được đánh giá FPR trên tập nhiều người. Clip mới không dùng để train, chọn epoch hoặc chọn ngưỡng.

## Kết luận sử dụng

B0 là ứng viên đáng thử tiếp cho tốc độ CPU và dữ liệu gần archive. Chưa đạt yêu cầu recall 85% hoặc chứng minh tổng quát tốt ngoài archive; không đổi mặc định Xception chỉ dựa trên lượt này. Cần thêm video có nhãn và ca thay mặt/lip-sync rõ ràng, kiểm chứng source/person split, rồi đánh giá trên test mới chưa dùng để chọn cấu hình.

## Tệp và tái lập

- [Script train và đánh giá](../models/train_b0_pilot.py).
- [Snapshot chỉ số](../models/reports/b0-pilot/summary.json), [khóa validation](../models/reports/b0-pilot/validation-lock.json), [chia mẫu](../models/reports/b0-pilot/split-lock.json), [kiểm tra CSV Kaggle](../models/reports/b0-pilot/kaggle-data-audit.json).
- Checkpoint bàn giao: [b0-pilot.pth](../models/artifacts/b0-pilot/b0-pilot.pth) (khoảng 16 MB). Trọng số ImageNet và checkpoint mới có SHA-256 ghi trong models/reports/b0-pilot/checkpoint-hashes.json.
- Đã kiểm tra load lại checkpoint strict=True/weights_only=True, điểm trùng CSV, backbone không đổi, nhãn FAKE=1, toàn bộ điểm hữu hạn [0,1], confusion matrix đủ 30 clip test và git diff --check. Không chạy lại frontend build vì không sửa frontend hoặc runtime backend trong lượt này.

```bash
OMP_NUM_THREADS=4 MKL_NUM_THREADS=4 backend/.venv/bin/python -B models/train_b0_pilot.py
```

Lệnh dùng cache 385 khung của các lượt benchmark trước trong models/runs/yunet-reassessment/. Các tệp và thư mục models/runs/ được giữ cục bộ; môi trường cài mới cần chuẩn bị lại dữ liệu/cache. Không cài TensorFlow hoặc thay dependency của web.

Nguồn: [Notebook Kaggle](https://www.kaggle.com/code/adegbaju/deepfake-detection-2026-end-to-end-ml-pipeline), [CSV dataset](https://www.kaggle.com/datasets/chuneeb/deepfake-detection-dataset-2026), [torchvision B0 và transforms](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.efficientnet_b0.html), [DiceBear Personas](https://www.dicebear.com/styles/personas/), [RandomUser Photos](https://randomuser.me/photos).
