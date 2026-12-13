"""Compare detector inputs for direct footage and a simulated shared window.

Run from the repository root with backend on PYTHONPATH. The JSON manifest
contains dataset, split, clip, group, label, path and period fields.
"""

import argparse
import base64
import csv
import json
import os
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np


@dataclass(frozen=True)
class VideoSample:
    tick_ms: int
    source_pts_ms: float
    frame_index: int
    estimated_pts: bool
    pixels: np.ndarray


def sample_video(path, interval_ms=500):
    capture = cv2.VideoCapture(str(path))
    try:
        if not capture.isOpened():
            raise ValueError(f"Cannot open {path}")
        fps = capture.get(cv2.CAP_PROP_FPS)
        if not np.isfinite(fps) or fps <= 0:
            raise ValueError(f"Invalid video metadata for {path}")
        ok, previous = capture.read()
        if not ok:
            raise ValueError(f"Cannot decode the first frame of {path}")
        origin = capture.get(cv2.CAP_PROP_POS_MSEC)
        previous_time = next_sample = frame_index = 0
        estimated_pts = not np.isfinite(origin)
        while True:
            ok, current = capture.read()
            if not ok:
                break
            current_time = capture.get(cv2.CAP_PROP_POS_MSEC) - origin
            estimate_current = not np.isfinite(current_time) or current_time <= previous_time
            if estimate_current:
                current_time = previous_time + 1000 / fps
            while next_sample < current_time - 1e-6:
                yield VideoSample(next_sample, previous_time, frame_index, estimated_pts, previous)
                next_sample += interval_ms
            previous, previous_time = current, current_time
            estimated_pts = estimate_current
            frame_index += 1
        while next_sample < previous_time + 1000 / fps - 1e-6:
            yield VideoSample(next_sample, previous_time, frame_index, estimated_pts, previous)
            next_sample += interval_ms
    finally:
        capture.release()


def frame_inputs(frame):
    # A deterministic window fixture with a top bar and side margins.
    window = np.full((680, 1280, 3), 32, dtype=np.uint8)
    height, width = frame.shape[:2]
    scale = min(704 / width, 572 / height)
    content_width, content_height = round(width * scale), round(height * scale)
    left = (1280 - content_width) // 2
    top = 40 + (640 - content_height) // 2
    content = window[top:top + content_height, left:left + content_width]
    content[:] = cv2.resize(frame, (content_width, content_height))
    # The app's center option uses 44% of the original capture width here.
    center_width = round(window.shape[1] * 0.44)
    center_left = (window.shape[1] - center_width) // 2
    center = window[:, center_left:center_left + center_width]
    return {"direct": frame, "window": window, "content": content, "center": center}


def encode_for_detector(frame):
    from src.media import check_media

    height, width = frame.shape[:2]
    scale = min(1, 768 / max(width, height))
    if scale < 1:
        frame = cv2.resize(frame, (round(width * scale), round(height * scale)))
    ok, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise ValueError("Could not encode JPEG")
    payload = {"media_type": "image", "frames": [base64.b64encode(jpeg).decode("ascii")]}
    frames = check_media(payload, return_frames=True)
    return frames[0] if frames else None


def face_predictor(checkpoints, device, classify):
    import torch

    from src.face_crop import YuNetFaceCropper

    cropper = YuNetFaceCropper(checkpoints / "yunet/face_detection_yunet_2023mar.onnx", padding=0)

    @torch.inference_mode()
    def predict(image):
        face = cropper.crop(image)
        if face is None:
            return None
        crop = cv2.resize(np.asarray(face), (256, 256))
        rgb = torch.from_numpy(crop).permute(2, 0, 1).unsqueeze(0).to(device).float() / 127.5 - 1
        return classify(rgb).softmax(dim=-1)[0, 1].item()

    return predict


def load_spsl(checkpoints, weights):
    """Load the DeepfakeBench SPSL release (original four-channel Xception)."""
    import timm
    import torch

    weights = torch.load(weights, map_location="cpu", weights_only=True)
    state = {
        name.removeprefix("backbone."): weight
        for name, weight in weights.items()
        if not name.startswith("backbone.adjust_channel.")
    }
    state["fc.weight"] = state.pop("last_linear.weight")
    state["fc.bias"] = state.pop("last_linear.bias")
    device = torch.device(os.environ["FACE_DEVICE"])
    model = timm.create_model("legacy_xception", pretrained=False, in_chans=4, num_classes=2)
    model.load_state_dict(state)
    model.to(device).eval()

    def classify(rgb):
        spectrum = torch.fft.fft2(rgb.mean(dim=1, keepdim=True))
        phase = torch.fft.ifft2(torch.polar(torch.ones_like(spectrum.real), spectrum.angle())).real
        return model(torch.cat((rgb, phase), dim=1))

    return face_predictor(checkpoints, device, classify)


def load_ucf(checkpoints, weights):
    """Load the shared forgery inference branch from the DeepfakeBench UCF release."""
    import timm
    import torch
    from torch import nn

    state = torch.load(weights, map_location="cpu", weights_only=True)

    def load_prefix(module, prefix, exclude=()):
        module.load_state_dict({key[len(prefix):]: value for key, value in state.items()
                                if key.startswith(prefix) and not key.startswith(exclude)})
        return module

    encoder = load_prefix(timm.create_model("legacy_xception", pretrained=False, num_classes=0),
                          "encoder_f.", ("encoder_f.adjust_channel.", "encoder_f.last_linear."))
    # The shared UCF branch consumes batch-normalized features before activation.
    encoder.act4 = nn.Identity()
    adjust = load_prefix(nn.Sequential(nn.Conv2d(2048, 512, 1), nn.BatchNorm2d(512), nn.ReLU()),
                         "encoder_f.adjust_channel.")
    shared = load_prefix(nn.Sequential(nn.Conv2d(512, 256, 1), nn.LeakyReLU(),
                                        nn.Conv2d(256, 256, 1), nn.LeakyReLU(),
                                        nn.Conv2d(256, 256, 1)), "block_sha.conv2d.")
    head = load_prefix(nn.Sequential(nn.Linear(256, 512), nn.LeakyReLU(), nn.Linear(512, 2)),
                       "head_sha.mlp.")
    device = torch.device(os.environ["FACE_DEVICE"])
    for module in (encoder, adjust, shared, head):
        module.to(device).eval()

    def classify(rgb):
        return head(shared(adjust(encoder.forward_features(rgb))).mean(dim=(-1, -2)))

    return face_predictor(checkpoints, device, classify)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--checkpoints", type=Path, default=Path("models/checkpoints"))
    parser.add_argument("--dataset", action="append")
    parser.add_argument("--input", choices=("direct", "window", "content", "center"), action="append")
    parser.add_argument("--interval-ms", type=int, choices=(250, 500, 1000, 2000), default=500)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--spsl", type=Path)
    parser.add_argument("--ucf", type=Path)
    args = parser.parse_args()
    inputs = args.input or ("direct", "window", "content")
    os.environ["FACE_DEVICE"] = args.device
    clips = [
        clip for clip in json.loads(args.manifest.read_text(encoding="utf-8"))
        if (not args.dataset or clip["dataset"] in args.dataset) and clip["label"] in {"real", "fake"}
        and Path(clip["path"]).suffix.lower() == ".mp4"
    ]
    if not clips:
        parser.error("No labeled MP4 clips match the manifest and datasets")

    from src.xception import load_detector

    methods = {"xception": load_detector(args.checkpoints)}
    if args.spsl:
        methods["spsl"] = load_spsl(args.checkpoints, args.spsl)
    if args.ucf:
        methods["ucf"] = load_ucf(args.checkpoints, args.ucf)
    fields = ("dataset", "split", "clip", "group", "label", "fake_start_ms", "fake_end_ms",
              "timestamp_ms", "source_pts_ms", "frame_index", "estimated_pts", "interval_ms",
              "input", "model", "score", "model_ms")
    with args.output.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for index, clip in enumerate(clips, 1):
            metadata = {name: clip[name] for name in ("dataset", "split", "clip", "group", "label")}
            if clip["period"] is not None:
                start, end = clip["period"]
                metadata.update(fake_start_ms=round(1000 * start), fake_end_ms=round(1000 * end))
            for sample in sample_video(clip["path"], args.interval_ms):
                timing = dict(timestamp_ms=sample.tick_ms, source_pts_ms=round(sample.source_pts_ms, 6),
                              frame_index=sample.frame_index, estimated_pts=int(sample.estimated_pts),
                              interval_ms=args.interval_ms)
                for input_name, pixels in frame_inputs(sample.pixels).items():
                    if input_name not in inputs:
                        continue
                    image = encode_for_detector(pixels)
                    for model_name, predict in methods.items():
                        start = perf_counter()
                        score = predict(image) if image is not None else None
                        elapsed = 1000 * (perf_counter() - start)
                        writer.writerow(dict(metadata, **timing, input=input_name,
                                             model=model_name, score=score, model_ms=round(elapsed, 4)))
            stream.flush()
            if index % 10 == 0 or index == len(clips):
                print(f"{index}/{len(clips)} clips", flush=True)


if __name__ == "__main__":
    main()
