# CallGuard EfficientNet-B0 — RTFS sprint

Checkpoint phục vụ nghiên cứu. Kết quả chưa đạt đủ tiêu chí thay model mặc định.

Checkpoint `b0-rtfs-sprint.pth` có SHA-256 `1567cd346eb7686215d47ac8f05c4d418509b3cb5dcecde8bafddaf8946ae8b9`. Đầu vào RGB của một khuôn mặt YuNet, padding 0. Resize và chuẩn hóa theo `EfficientNet_B0_Weights.DEFAULT.transforms()`. Nhãn REAL=0, FAKE=1. Ngưỡng quyết định tổng hợp clip đã khóa là 0.825670, với điểm clip bằng (mean + max)/2 trên ít nhất hai khung có điểm.

Train trên 96 cặp, validation 24 cặp, test 36 cặp của [RTFS‑10K Kaggle v2](https://www.kaggle.com/datasets/stplusplus/rtfs-10k). Mẫu InSwapper không dùng enhancer. Khóa theo YouTube ID, tên ảnh nguồn và SHA-256. Loại 72 cặp RTFS đã dùng trước đó. Chưa xác minh độc lập danh tính giữa các ID nguồn. Video và khung mặt được giữ trong kho dữ liệu cục bộ.

| Kiểm tra | Bắt đúng clip giả | Báo nhầm clip thật | Accuracy |
| --- | ---: | ---: | ---: |
| B0 sprint, RTFS test mới | 23/36 | 2/36 | 77.8% |
| B0 trước đó, cùng RTFS test | 12/36 | 1/36 | 63.9% |
| B0 sprint, SDFVD | 18/53 | 2/53 | 64.2% |

[SDFVD](https://doi.org/10.17632/bcmkfgct2s.1) dùng Remaker AI và được chấm như bộ regression ngoài miền. Replay RTFS đoạn 0,5/1/3 giây chuyển giữa điểm của cặp clip ở các mốc 2 FPS, chưa thay cho cảnh báo qua cuộc gọi thật. Playwright MCP kiểm thử bốn upload và một luồng camera ảo trên loopback. P95 từ request đến phản hồi là 169 ms. Xem các JSON cùng thư mục để đọc đầy đủ số mẫu và chỉ số.

```python
import torch
from PIL import Image
from torch import nn
from torchvision.models import EfficientNet_B0_Weights, efficientnet_b0

state = torch.load("models/artifacts/rtfs-sprint/b0-rtfs-sprint.pth",
                   map_location="cpu", weights_only=True)
model = efficientnet_b0(weights=None)
model.classifier = nn.Identity()
model.load_state_dict(state["backbone"], strict=True)
head = nn.Sequential(nn.Dropout(0.20), nn.Linear(1280, 64), nn.LayerNorm(64),
                     nn.GELU(), nn.Dropout(0.30), nn.Linear(64, 1))
head.load_state_dict(state["head"], strict=True)
model.eval()
head.eval()
face = Image.open("face.jpg").convert("RGB")
preprocess = EfficientNet_B0_Weights.DEFAULT.transforms()
with torch.inference_mode():
    print(head(model(preprocess(face).unsqueeze(0))).sigmoid().item())
```
