"""Install pinned CPU checkpoints for the default build or local Xception pilot."""

import argparse
import json
import sys
from hashlib import file_digest
from http.client import HTTPException
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen


MODELS_DIR = Path(__file__).resolve().parent
FACE = "dima806/deepfake_vs_real_image_detection"
AASIST = "clovaai/aasist"
WHISPER = "openai/whisper-base"
AASIST_PATHS = {
    "AASIST-L.conf": "config/AASIST-L.conf",
    "AASIST-L.pth": "models/weights/AASIST-L.pth",
    "AASIST.py": "models/AASIST.py",
}
XCEPTION_FILES = (
    (
        "deepfakebench/xception_best.pth",
        "dd61186f9ac8e99aae85982cae338b555dfaeef042f6b699e5a55cae3998ba47",
        "https://github.com/SCLBD/DeepfakeBench/releases/download/v1.0.1/xception_best.pth",
    ),
    (
        "yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/"
        "f12e12798e8314f7c074a6656816c048dcc95b7a/"
        "models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    ),
)


def sources(repo, revision, name):
    if repo == AASIST:
        return (f"https://raw.githubusercontent.com/{repo}/{revision}/{AASIST_PATHS.get(name, name)}",)

    upstream = f"https://huggingface.co/{repo}/resolve/{revision}/{name}"
    if repo == FACE:
        query = urlencode({"Revision": "master", "FilePath": name})
        return upstream, f"https://modelscope.cn/api/v1/models/{repo}/repo?{query}"
    return (upstream,)


def matches(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as artifact:
        return file_digest(artifact, "sha256").hexdigest() == expected


def install_file(target, expected, urls):
    if matches(target, expected):
        return

    failures = []
    with TemporaryDirectory(dir=target.parent) as staging:
        candidate = Path(staging) / target.name
        for url in urls:
            try:
                with urlopen(url, timeout=45) as response, candidate.open("wb") as output:
                    copyfileobj(response, output, length=1024 * 1024)
                if not matches(candidate, expected):
                    raise ValueError("SHA-256 mismatch")
            except (HTTPException, OSError, ValueError) as error:
                failures.append(f"{urlsplit(url).hostname}: {error}")
            else:
                candidate.replace(target)
                return

    raise RuntimeError(f"Could not install {target.name}: {'; '.join(failures)}")


def provision():
    manifests = {}
    for filename in ("face-checkpoint.json", "voice-checkpoints.json"):
        manifests.update(json.loads((MODELS_DIR / filename).read_text(encoding="utf-8")))

    for repo, spec in manifests.items():
        revision = spec["revision"]
        checkpoint = MODELS_DIR / "checkpoints" / repo / revision
        checkpoint.mkdir(parents=True, exist_ok=True)
        try:
            for name, expected in spec["sha256"].items():
                install_file(checkpoint / name, expected, sources(repo, revision, name))
        except RuntimeError as error:
            if repo != WHISPER:
                raise RuntimeError(f"{repo}: {error}") from error
            print(f"Warning: scam speech context unavailable ({repo}: {error})", file=sys.stderr)
        else:
            print(f"Verified checkpoint {repo}@{revision}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xception", action="store_true", help="Install Xception and YuNet for the local pilot.")
    if parser.parse_args().xception:
        for relative_path, expected, url in XCEPTION_FILES:
            target = MODELS_DIR / "checkpoints" / relative_path
            target.parent.mkdir(parents=True, exist_ok=True)
            install_file(target, expected, (url,))
            print(f"Verified checkpoint {relative_path}")
    else:
        provision()
