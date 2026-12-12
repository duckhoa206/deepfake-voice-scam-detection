# EfficientNet-B0 pilot

Checkpoint `b0-pilot.pth` chứa backbone EfficientNet-B0 pretrained ImageNet đã đóng băng và đầu phân loại được train trên dữ liệu video pilot. SHA-256: `79ae75692a21eb3167a448a14bc817d1d38ef2b10a8e2bbd130738d0afdfc1dd`.

Dùng ảnh RGB của một khuôn mặt sau YuNet với padding 0. Với PyTorch và torchvision, đoạn sau nạp checkpoint và chấm một ảnh khuôn mặt.

```python
import torch
from PIL import Image
from torch import nn
from torchvision.models import EfficientNet_B0_Weights, efficientnet_b0

checkpoint = torch.load(
    "models/artifacts/b0-pilot/b0-pilot.pth", map_location="cpu", weights_only=True
)
model = efficientnet_b0(weights=None)
model.classifier = nn.Identity()
model.load_state_dict(checkpoint["backbone"])
head = nn.Sequential(nn.Dropout(0.2), nn.Linear(1280, 1))
head.load_state_dict(checkpoint["head"])
model.eval()
head.eval()

face = Image.open("face.jpg").convert("RGB")
preprocess = EfficientNet_B0_Weights.DEFAULT.transforms()
with torch.inference_mode():
    score = head(model(preprocess(face).unsqueeze(0))).sigmoid().item()
print(score)
```

Nhãn REAL=0 và FAKE=1. Ngưỡng pilot khóa trên validation là 0,564954 cho điểm tổng hợp theo clip. Trên 30 clip archive test, accuracy 73,3% và recall 46,7% (7/15 clip giả). [Báo cáo pilot](../../../data/b0-pilot-results.md).
