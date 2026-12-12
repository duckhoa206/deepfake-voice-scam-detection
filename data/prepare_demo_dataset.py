"""Prepare local replay fixtures and a draft manifest from paired archive clips."""

import argparse
import csv
from hashlib import file_digest
import json
from os.path import relpath
from pathlib import Path
import random
import subprocess


ROOT = Path(__file__).resolve().parents[1]
# Pair candidates were reviewed by scene on contact sheets. Source metadata is pending.
ARCHIVE_PAIRS = {
    1: 30, 2: 21, 3: 20, 4: 19, 5: 17, 6: 28, 7: 7, 9: 8, 10: 16, 11: 23,
    12: 22, 13: 27, 14: 9, 15: 25, 16: 26, 17: 24, 18: 10, 19: 11, 20: 12,
    21: 13, 22: 14, 23: 15, 24: 0, 25: 1, 26: 2, 27: 5, 28: 4, 29: 3, 30: 6, 31: 29,
}
FIELDS = (
    "clip_id", "path", "person_id", "source_id", "split", "fake_start_ms", "fake_end_ms",
    "swap_person_id", "label", "fake_type", "review_status", "label_basis", "duration_ms",
    "sha256", "original_real_path", "original_fake_path",
)


def checksum(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def make_row(path, person, source, split, duration, label, fake_type, status, basis,
             real, fake, start="", end="", swap=""):
    return dict(zip(FIELDS, (
        path.stem, Path(relpath(path, ROOT)).as_posix(), person, source, split, start, end,
        swap, label, fake_type, status, basis, duration, checksum(path),
        Path(relpath(real, ROOT)).as_posix(), Path(relpath(fake, ROOT)).as_posix(),
    )))


def render(ffmpeg, real, fake, seconds, target):
    normalize = (
        "fps=30,scale=432:768:force_original_aspect_ratio=decrease:force_divisible_by=2,"
        "pad=432:768:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
    )
    middle_frames = round(seconds * 30)
    graph = (
        f"[0:v]{normalize},trim=end_frame=120,setpts=PTS-STARTPTS,split[a][c];"
        f"[1:v]{normalize},trim=end_frame={middle_frames},setpts=PTS-STARTPTS[b];"
        "[a][b][c]concat=n=3:v=1:a=0,fps=30[out]"
    )
    # Repeating the same four seconds makes the return to real deterministic.
    subprocess.run([
        ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-threads", "2",
        "-i", str(real), "-threads", "2", "-i", str(fake), "-filter_complex_threads", "1",
        "-filter_complex", graph, "-map", "[out]", "-an", "-c:v", "libx264",
        "-threads", "2", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-r", "30", "-movflags", "+faststart", str(target),
    ], check=True)


def validate(rows):
    seen = set()
    people, sources = {"dev": set(), "test": set()}, {"dev": set(), "test": set()}
    for row in rows:
        if row["clip_id"] in seen:
            raise ValueError(f"Duplicate clip_id: {row['clip_id']}")
        seen.add(row["clip_id"])
        if not (ROOT / row["path"]).is_file():
            raise ValueError(f"Missing clip: {row['path']}")
        start, end = row["fake_start_ms"], row["fake_end_ms"]
        if bool(str(start)) != bool(str(end)):
            raise ValueError(f"Incomplete interval: {row['clip_id']}")
        if str(start) and not 0 <= int(start) < int(end) <= row["duration_ms"]:
            raise ValueError(f"Invalid fake interval: {row['clip_id']}")
        if row["split"] in sources:
            sources[row["split"]].add(row["source_id"])
            people[row["split"]].update(filter(None, (row["person_id"], row["swap_person_id"])))
    if sources["dev"] & sources["test"] or people["dev"] & people["test"]:
        raise ValueError("Dev/test share annotated source or person IDs")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--output", type=Path, default=ROOT / "data/processed/demo-handoff")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    audit = json.loads((ROOT / "models/runs/archive-audit/audit.json").read_text())
    archive = Path(audit["data_path"])
    lookup = {entry["path"]: entry for entry in audit["clips"]}
    if len(set(ARCHIVE_PAIRS.values())) != len(ARCHIVE_PAIRS):
        raise ValueError("A fake clip was paired more than once")
    ids = list(ARCHIVE_PAIRS)
    random.Random(20261212).shuffle(ids)
    dev = set(ids[:15])
    rows, groups = [], []
    for number, fake_number in ARCHIVE_PAIRS.items():
        real = archive / f"real/Video Project {number}.mp4"
        fake = archive / (f"fake/output ({fake_number}).mp4" if fake_number else "fake/output.mp4")
        person, source = f"archive-p{number:03d}", f"archive-src{number:03d}"
        split = "dev" if number in dev else "test"
        durations = []
        for path, label in ((real, "real"), (fake, "fake")):
            info = lookup[path.relative_to(archive).as_posix()]
            if checksum(path) != info["sha256"]:
                raise ValueError(f"Archive file changed since audit: {path}")
            duration = round(info["duration"] * 1000)
            durations.append(duration)
            row = make_row(path, person, source, split, duration, label, "unknown",
                           "pending_source_person_label_review", "folder_label", real, fake,
                           0 if label == "fake" else "", duration if label == "fake" else "")
            row["clip_id"] = source + "-original-" + label
            rows.append(row)
        if durations[0] >= 4000 and durations[1] >= 3000:
            groups.append((real, fake, person, source, split, "unknown",
                           "pending_source_person_label_review", ""))
    selected = []
    for split in ("dev", "test"):
        selected.extend([group for group in groups if group[4] == split][:3])
    pilot_ids = (("00040", "00049"), ("00002", "00015"), ("00001", "00006"))
    for pair, (person, swap) in enumerate(pilot_ids, 1):
        folder = ROOT / f"data/raw/swan-df/pair{pair}"
        selected.append((folder / "real.mp4", folder / "fake-320.mp4", f"swan-{person}",
                         f"swan-df-pair{pair}", "pilot", "face_swap", "pilot_previously_used",
                         f"swan-{swap}"))
    for real, fake, person, source, split, fake_type, status, swap in selected:
        folder = output / split
        folder.mkdir(exist_ok=True)
        for suffix, middle, length in (("real", real, 3), ("fake-0500ms", fake, .5),
                                        ("fake-1000ms", fake, 1), ("fake-3000ms", fake, 3)):
            target = folder / f"{source}-{suffix}.mp4"
            render(args.ffmpeg, real, middle, length, target)
            is_fake = suffix != "real"
            rows.append(make_row(
                target, person, source, split, round((8 + length) * 1000),
                "real_fake_real" if is_fake else "real", fake_type, status,
                "render_timeline_and_source_label", real, fake,
                4000 if is_fake else "", round(4000 + length * 1000) if is_fake else "", swap,
            ))
        print(f"Prepared {source} ({split})", flush=True)
    validate(rows)
    manifest = output / "manifest.draft.csv"
    with manifest.open("x", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Validated {len(rows)} rows. Archive labels and identity/source groups need review.")


if __name__ == "__main__":
    main()
