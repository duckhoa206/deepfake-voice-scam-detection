"""Prepare local, silent video fixtures from the SWAN-DF pair 1 examples."""

import argparse
from hashlib import file_digest
from pathlib import Path
import subprocess


DATA = Path(__file__).resolve().parent
PAIR = DATA / "raw" / "swan-df" / "pair1"
REAL = PAIR / "real.mp4"
FAKE = PAIR / "fake-320.mp4"
EXPECTED_HASHES = {
    REAL: "d7e528b5a7439ca684a38eeb1aa07940f91a00ef43251540f154cb36c5322bfb",
    FAKE: "d635295bdee13ed707f6fe8207c48120bc144530c7ea30a381f062c2789da6e4",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg", default="ffmpeg", help="FFmpeg executable with libx264")
    args = parser.parse_args()

    for path, expected_hash in EXPECTED_HASHES.items():
        try:
            with path.open("rb") as clip:
                actual_hash = file_digest(clip, "sha256").hexdigest()
        except FileNotFoundError:
            parser.error(f"Missing {path}. See data/README.md for the source files.")
        if actual_hash != expected_hash:
            parser.error(f"Unexpected SHA-256 for {path}. Check the variant and download.")

    output = DATA / "processed"
    output.mkdir(exist_ok=True)
    common = [args.ffmpeg, "-hide_banner", "-loglevel", "error", "-n"]
    encode = ["-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    # FFmpeg applies the original's display rotation before resizing.
    normalize = (
        "fps=30,scale=432:768:force_original_aspect_ratio=decrease:"
        "force_divisible_by=2,pad=432:768:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
    )
    graph = (
        f"[0:v]{normalize},trim=end_frame=120,setpts=PTS-STARTPTS,split[real_a][real_b];"
        f"[1:v]{normalize},trim=start_frame=30:end_frame=120,setpts=PTS-STARTPTS[fake];"
        "[real_a][fake][real_b]concat=n=3:v=1:a=0,fps=30[out]"
    )
    subprocess.run(
        [*common, "-i", str(REAL), "-i", str(FAKE), "-filter_complex", graph,
         "-map", "[out]", *encode, str(output / "swan-pair1-real-fake-real.mp4")],
        check=True,
    )
    subprocess.run(
        [*common, "-f", "lavfi", "-i", "color=c=black:s=432x768:r=30:d=5",
         *encode, str(output / "no-face-smoke.mp4")],
        check=True,
    )


if __name__ == "__main__":
    main()
