# Bộ clip và manifest demo

Bộ video đã dựng nằm trong [data/processed/demo-handoff](processed/demo-handoff/README.md). [Manifest dự kiến](demo-manifest.draft.csv) có 96 dòng, gồm 60 clip archive gốc và 36 clip dựng. Các đường dẫn trong CSV tính từ gốc repo.

Archive được ghép thành 30 cặp theo hình ảnh và chia dev/test dự kiến, 15 cặp mỗi tập. Những người và video nguồn giữa các cặp chưa có metadata để xác minh. Cột review_status ghi pending_source_person_label_review, fake_type ghi unknown. Mốc giả trên clip dựng đánh dấu chính xác khoảng chèn video từ thư mục fake. Để chốt đánh giá thay mặt cần xác nhận loại chỉnh sửa và rà soát trùng người/nguồn.

SWAN-DF giữ split=pilot. Mỗi nguồn dựng clip thật 11 giây và clip thật → giả → thật, đoạn giả dài 0,5 / 1 / 3 giây bắt đầu ở giây 4. Mã [prepare_demo_dataset.py](prepare_demo_dataset.py) tái lập bộ clip từ dữ liệu đã kiểm kê, cần FFmpeg hỗ trợ libx264 và bảng kiểm kê cục bộ models/runs/archive-audit/audit.json. Thư mục đầu ra mới được tạo để tránh ghi đè lượt trước.

[Ảnh real để rà soát](../models/runs/demo-preparation/archive-real.jpg) · [Ảnh fake để rà soát](../models/runs/demo-preparation/archive-fake.jpg) · [Kết quả kiểm tra](../models/runs/demo-preparation/verification.json)
