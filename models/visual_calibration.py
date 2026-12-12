"""Choose an alert threshold on dev scores and evaluate it on separate test scores."""

import argparse
import csv
import json
from bisect import bisect_left
from dataclasses import dataclass
from pathlib import Path

from models.visual_temporal import VisualWindow


PROTOCOL = "visual-window-3000ms-v2"


@dataclass(frozen=True)
class ClipScores:
    source_id: str
    fake_period: tuple[int, int] | None
    timeline: tuple[tuple[int, float | None], ...]
    samples: tuple[tuple[int, float | None], ...] = ()
    person_id: str | None = None


def load_scores(path: Path, split: str) -> dict[str, ClipScores]:
    frames: dict[str, list[tuple[int, float | None]]] = {}
    labels: dict[str, tuple[str, str, tuple[int, int] | None]] = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        fields = {
            "split", "source_id", "person_id", "clip_id", "timestamp_ms",
            "fake_score", "fake_start_ms", "fake_end_ms",
        }
        if not fields.issubset(reader.fieldnames or []):
            raise ValueError(f"Missing CSV columns: {sorted(fields - set(reader.fieldnames or []))}")
        for row in reader:
            if any(row[field] is None for field in fields):
                raise ValueError(f"Missing CSV values on line {reader.line_num}")
            clip_id, source_id = row["clip_id"].strip(), row["source_id"].strip()
            person_id = row["person_id"].strip()
            if row["split"] != split or not all((clip_id, source_id, person_id)):
                raise ValueError(f"Expected {split} and nonempty clip/source/person IDs on line {reader.line_num}")
            start, end = row["fake_start_ms"], row["fake_end_ms"]
            if bool(start) != bool(end):
                raise ValueError(f"Incomplete fake interval for {clip_id}")
            period = (int(start), int(end)) if start else None
            if period is not None and not 0 <= period[0] < period[1]:
                raise ValueError(f"Invalid fake interval for {clip_id}")
            metadata = (source_id, person_id, period)
            if labels.setdefault(clip_id, metadata) != metadata:
                raise ValueError(f"Conflicting metadata for {clip_id}")
            score = float(row["fake_score"]) if row["fake_score"] else None
            frames.setdefault(clip_id, []).append((int(row["timestamp_ms"]), score))

    clips = {}
    for clip_id, samples in frames.items():
        source_id, person_id, period = labels[clip_id]
        window = VisualWindow(high_threshold=1.0)
        timeline = []
        for timestamp, score in samples:
            decision = window.update(timestamp, score)
            # Expiry can change the score; a missing frame cannot trigger a new alert.
            timeline.append((timestamp, decision.score if score is not None else None))
        clips[clip_id] = ClipScores(source_id, period, tuple(timeline), tuple(samples), person_id)
    if {clip.fake_period is None for clip in clips.values()} != {True, False}:
        raise ValueError(f"The {split} split must contain both real and annotated fake clips")
    return clips


def measure(clips: dict[str, ClipScores], threshold: float) -> dict[str, int | float | None]:
    real = fake = false_alerts = hits = early_alerts = unavailable = 0
    real_evaluable = fake_evaluable = 0
    for clip in clips.values():
        previous_high = False
        events = []
        available = False
        fake_evidence = False
        for timestamp, score in clip.timeline:
            if score is None:
                continue
            available = True
            if clip.fake_period is not None:
                start, end = clip.fake_period
                fake_evidence |= start <= timestamp < end
            high = score >= threshold
            if high and not previous_high:
                events.append(timestamp)
            previous_high = high
        unavailable += not available
        if clip.fake_period is None:
            real += 1
            real_evaluable += available
            false_alerts += bool(events)
        else:
            fake += 1
            fake_evaluable += fake_evidence
            start, end = clip.fake_period
            hits += any(start <= event < end for event in events)
            early_alerts += any(event < start for event in events)
    return dict(real_clips=real, fake_clips=fake, real_with_alert=false_alerts,
                real_evaluable_clips=real_evaluable, fake_evaluable_clips=fake_evaluable,
                fake_hit_in_period=hits, fake_with_early_alert=early_alerts,
                unavailable_clips=unavailable,
                false_alert_rate=false_alerts / real_evaluable if real_evaluable else None,
                timely_recall=hits / fake if fake else None)


def _frame_scores(clips: dict[str, ClipScores]) -> tuple[list[float], list[float]]:
    real, fake = [], []
    for clip in clips.values():
        for timestamp, score in clip.samples:
            if score is None:
                continue
            if clip.fake_period is None:
                real.append(score)
            elif clip.fake_period[0] <= timestamp < clip.fake_period[1]:
                fake.append(score)
    return sorted(real), sorted(fake)


def _frame_metrics(real: list[float], fake: list[float], threshold: float) -> dict[str, float | int | None]:
    real_high = len(real) - bisect_left(real, threshold)
    fake_high = len(fake) - bisect_left(fake, threshold)
    return dict(real_scored_frames=len(real), fake_scored_frames=len(fake), real_high=real_high,
                fake_high=fake_high, false_alert_rate=real_high / len(real) if real else None,
                recall=fake_high / len(fake) if fake else None)


def calibrate(dev: dict[str, ClipScores], max_false_alert_rate: float, *, unit: str = "clip") -> dict:
    if not 0 <= max_false_alert_rate <= 1:
        raise ValueError("max_false_alert_rate must be between 0 and 1")
    frame_metrics = None
    if unit == "frame":
        real, fake = _frame_scores(dev)
        if not real or not fake:
            raise ValueError("Frame calibration requires scored original frames and frames inside a fake interval")
        eligible = []
        for threshold in set(real + fake + [1.0]):
            candidate = _frame_metrics(real, fake, threshold)
            if candidate["false_alert_rate"] <= max_false_alert_rate and candidate["fake_high"] > 0:
                eligible.append((threshold, candidate))
        if not eligible:
            raise ValueError("No dev threshold detects fake frames within the frame false-alert budget")
        threshold, frame_metrics = max(eligible, key=lambda item: (
            item[1]["recall"], -item[1]["false_alert_rate"], item[0],
        ))
        metrics = measure(dev, threshold)
    else:
        candidates = {score for clip in dev.values() for _, score in clip.timeline if score is not None}
        eligible = []
        for threshold in candidates | {1.0}:
            metrics = measure(dev, threshold)
            rate = metrics["false_alert_rate"]
            if rate is not None and rate <= max_false_alert_rate and metrics["fake_hit_in_period"] > 0:
                eligible.append((threshold, metrics))
        if not eligible:
            raise ValueError("No dev threshold detects an annotated segment within the false-alert budget")
        threshold, metrics = max(eligible, key=lambda item: (
            item[1]["timely_recall"], -item[1]["false_alert_rate"],
            -item[1]["fake_with_early_alert"], item[0],
        ))
    return dict(protocol=PROTOCOL, high_threshold=threshold,
                selection_unit=unit, max_false_alert_rate=max_false_alert_rate, dev_metrics=metrics,
                dev_frame_metrics=frame_metrics,
                dev_source_ids=sorted({clip.source_id for clip in dev.values()}),
                dev_person_ids=sorted({clip.person_id for clip in dev.values() if clip.person_id is not None}),
                dev_clip_ids=sorted(dev))


def evaluate(test: dict[str, ClipScores], lock: dict) -> dict:
    if lock["protocol"] != PROTOCOL:
        raise ValueError("Threshold lock uses an incompatible scoring protocol")
    overlap = {clip.source_id for clip in test.values()}.intersection(lock["dev_source_ids"])
    people_overlap = {clip.person_id for clip in test.values()}.intersection(lock["dev_person_ids"])
    if overlap or people_overlap or set(test).intersection(lock["dev_clip_ids"]):
        raise ValueError("Dev and test overlap by clip, source, or person ID")
    threshold = lock["high_threshold"]
    VisualWindow(high_threshold=threshold)
    result = dict(protocol=lock["protocol"], high_threshold=threshold, test_metrics=measure(test, threshold))
    if lock.get("selection_unit") == "frame":
        result["test_frame_metrics"] = _frame_metrics(*_frame_scores(test), threshold)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="action", required=True)
    dev = subcommands.add_parser("calibrate")
    dev.add_argument("scores", type=Path)
    dev.add_argument("lock", type=Path)
    dev.add_argument("--max-false-alert-rate", type=float, default=0.10)
    dev.add_argument("--unit", choices=("clip", "frame"), default="clip")
    dev.add_argument("--profile", required=True)
    test = subcommands.add_parser("evaluate")
    test.add_argument("scores", type=Path)
    test.add_argument("lock", type=Path)
    test.add_argument("--profile", required=True)
    args = parser.parse_args()
    try:
        if args.action == "calibrate":
            result = calibrate(load_scores(args.scores, "dev"), args.max_false_alert_rate, unit=args.unit)
            result["profile"] = args.profile
            with args.lock.open("x", encoding="utf-8") as stream:
                json.dump(result, stream, indent=2, allow_nan=False)
                stream.write("\n")
        else:
            lock = json.loads(args.lock.read_text(encoding="utf-8"))
            if args.profile != lock["profile"]:
                raise ValueError("Test profile does not match the threshold lock")
            result = evaluate(load_scores(args.scores, "test"), lock)
    except (KeyError, OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
