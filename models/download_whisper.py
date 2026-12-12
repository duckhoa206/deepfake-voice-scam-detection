"""Populate the pinned offline Whisper snapshot. Run with python models/download_whisper.py."""

from hashlib import file_digest
import json
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen


MODEL = "openai/whisper-base"
MIRROR = "https://modelscope.cn/api/v1/models/openai-mirror/whisper-base/repo"
ROOT = Path(__file__).resolve().parent


def sha256(path):
    with path.open("rb") as source:
        return file_digest(source, "sha256").hexdigest()


def download_snapshot():
    entry = json.loads((ROOT / "voice-checkpoints.json").read_text(encoding="utf-8"))[MODEL]
    revision = entry["revision"]
    directory = ROOT / "checkpoints" / MODEL / revision
    directory.mkdir(parents=True, exist_ok=True)
    use_mirror = False
    with TemporaryDirectory(dir=directory) as staging:
        for name, digest in entry["sha256"].items():
            destination = directory / name
            if destination.is_file() and sha256(destination) == digest:
                continue
            url = f"https://huggingface.co/{MODEL}/resolve/{revision}/{name}?download=true"
            if not use_mirror:
                try:
                    response = urlopen(url, timeout=60)
                except HTTPError as error:
                    if error.code != 429:
                        raise
                    error.close()
                    print("Hugging Face returned HTTP 429. Using ModelScope.", flush=True)
                    use_mirror = True
            if use_mirror:
                query = urlencode({"Revision": "master", "FilePath": name})
                response = urlopen(f"{MIRROR}?{query}", timeout=60)
            path = Path(staging) / name
            with response, path.open("wb") as output:
                copyfileobj(response, output)
            if sha256(path) != digest:
                raise ValueError(f"SHA-256 mismatch for {name}")
            path.replace(destination)
    return directory


if __name__ == "__main__":
    print(download_snapshot())
