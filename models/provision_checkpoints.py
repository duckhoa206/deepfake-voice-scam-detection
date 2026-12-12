"""Install pinned CPU checkpoints for the selected visual model and voice branches."""

import argparse
import json
from os import getenv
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
YUNET_FILE = (
    "yunet/face_detection_yunet_2023mar.onnx",
    "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    "https://media.githubusercontent.com/media/opencv/opencv_zoo/"
    "f12e12798e8314f7c074a6656816c048dcc95b7a/"
    "models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
)
XCEPTION_FILES = (
    (
        "deepfakebench/xception_best.pth",
        "dd61186f9ac8e99aae85982cae338b555dfaeef042f6b699e5a55cae3998ba47",
        "https://github.com/SCLBD/DeepfakeBench/releases/download/v1.0.1/xception_best.pth",
    ),
    YUNET_FILE,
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


def provision_visual(files):
    for relative_path, expected, url in files:
        target = MODELS_DIR / "checkpoints" / relative_path
        target.parent.mkdir(parents=True, exist_ok=True)
        install_file(target, expected, (url,))
        print(f"Verified checkpoint {relative_path}")


def provision():
    face_model = getenv("FACE_MODEL", "xception")
    if face_model not in ("xception", "dima806"):
        raise ValueError(f"Unknown FACE_MODEL: {face_model}")
    manifests = {}
    filenames = ["voice-checkpoints.json"]
    if face_model == "dima806":
        filenames.insert(0, "face-checkpoint.json")
        if getenv("FACE_INPUT", "full_frame") == "face_crop":
            provision_visual((YUNET_FILE,))
    for filename in filenames:
        manifests.update(json.loads((MODELS_DIR / filename).read_text(encoding="utf-8")))

    # Validate bundled probes before starting any network downloads.
    for repo, spec in manifests.items():
        checksum = spec["sha256"]
        if isinstance(checksum, str) and not matches(MODELS_DIR / "checkpoints" / repo, checksum):
            raise RuntimeError(f"Missing or invalid bundled checkpoint: {repo}")
    if face_model == "xception":
        provision_visual(XCEPTION_FILES)

    for repo, spec in manifests.items():
        checksums = spec["sha256"]
        if isinstance(checksums, str):
            # Bundled artifacts have one checksum. Remote snapshots have a checksum per file.
            if not matches(MODELS_DIR / "checkpoints" / repo, checksums):
                raise RuntimeError(f"Missing or invalid bundled checkpoint: {repo}")
            print(f"Verified bundled checkpoint {repo}")
            continue

        revision = spec["revision"]
        checkpoint = MODELS_DIR / "checkpoints" / repo / revision
        checkpoint.mkdir(parents=True, exist_ok=True)
        try:
            for name, expected in checksums.items():
                install_file(checkpoint / name, expected, sources(repo, revision, name))
        except RuntimeError as error:
            if repo != WHISPER:
                raise RuntimeError(f"{repo}: {error}") from error
            print(f"Warning: scam speech context unavailable ({repo}: {error})", file=sys.stderr)
        else:
            print(f"Verified checkpoint {repo}@{revision}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--xception", action="store_true", help="Install only Xception and YuNet.")
    group.add_argument("--yunet", action="store_true", help="Install only the YuNet face detector.")
    args = parser.parse_args()
    if args.xception or args.yunet:
        files = XCEPTION_FILES if args.xception else (YUNET_FILE,)
        provision_visual(files)
    else:
        provision()
