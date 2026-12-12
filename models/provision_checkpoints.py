"""Install the pinned CPU models during the container build."""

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
VI_PROBE = "vi_whisper_probe.joblib"
SCAM_TEXT_PROBE = "vi_scam_text_probe.joblib"
AASIST_PATHS = {
    "AASIST-L.conf": "config/AASIST-L.conf",
    "AASIST-L.pth": "models/weights/AASIST-L.pth",
    "AASIST.py": "models/AASIST.py",
}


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

    for name in (VI_PROBE, SCAM_TEXT_PROBE):
        probe = manifests.pop(name, {})
        if probe.get("sha256"):
            if not matches(MODELS_DIR / "checkpoints" / name, probe["sha256"]):
                raise RuntimeError(f"Missing or invalid bundled checkpoint: {name}")
            print(f"Verified local checkpoint {name}")
    probe = manifests.pop(VI_PROBE, None)
    if probe is not None:
        if not matches(MODELS_DIR / "checkpoints" / VI_PROBE, probe["sha256"]):
            raise RuntimeError(f"Missing or invalid bundled checkpoint: {VI_PROBE}")
        print(f"Verified bundled checkpoint {VI_PROBE}")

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
    provision()
