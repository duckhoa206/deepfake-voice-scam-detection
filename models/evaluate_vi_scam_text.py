#!/usr/bin/env python3
"""Measure the deployed v2 components and optionally compare an experimental v3."""

import argparse
from collections import defaultdict
import csv
from dataclasses import dataclass
import json
from pathlib import Path

import numpy as np
from scipy.special import expit

from train_vi_scam_text_head import P0_DEV_PATH, SEED, curated_examples, encode, voice

THRESHOLDS = (0.70, voice.SCAM_TEXT_HIGH)


@dataclass(frozen=True)
class Case:
    text: str
    label: int
    group: str
    pair: str | None = None


def datasets():
    with P0_DEV_PATH.open(encoding="utf-8", newline="") as file:
        dev = [
            Case(row["text"], {"normal": 0, "scam": 1}[row["label"]], row["scenario"], row["pair"])
            for row in csv.DictReader(file, delimiter="\t")
        ]
    _, validation = curated_examples()
    return {
        "p0_dev": dev,
        "validation": [Case(row.text, row.label, row.topic) for row in validation],
    }


def v2_ablation(rows, tokenizer, model, probe):
    segments = [[voice._Segment(row.text, 0, 1)] for row in rows]
    clauses = [
        [" ".join(word for word, _, _ in clause)
         for clause in voice._clauses(parts, keep_commas=True, preserve_case=True) if len(clause) >= 3]
        for parts in segments
    ]
    vectors = encode(tokenizer, model, [
        view for texts in clauses for text in texts for view in voice._text_views(text)
    ], voice.E5_BATCH_SIZE)
    raw = expit(vectors @ probe.weights + probe.offset)
    stages = {
        "a_e5_lr": raw[::2],
        "b_dual_view": raw.reshape(-1, 2).max(axis=1),
        "c_centroid_top3": voice._score_text_vectors(vectors, probe).reshape(
            -1, 2, len(voice.SCAM_TEXT_TOPICS)
        ).max(axis=(1, 2)),
        "c_plus_otp_reference": voice._score_dual_view(vectors, probe).max(axis=1),
    }
    results = {stage: [] for stage in stages}
    results["c_plus_negation_gate"] = []
    results["d_v2_full"] = []
    offset = 0
    for parts, texts in zip(segments, clauses):
        stop = offset + len(texts)
        for stage, scores in stages.items():
            results[stage].append(float(scores[offset:stop].max(initial=0.0)))
        allowed = np.array([not voice._NEGATION.search(text.lower()) for text in texts], dtype=bool)
        semantic = stages["c_plus_otp_reference"][offset:stop][allowed].max(initial=0.0)
        results["c_plus_negation_gate"].append(float(semantic))
        lexical, _ = voice._score_context(parts)
        results["d_v2_full"].append(max(lexical or 0.0, float(semantic)))
        offset = stop
    return results


def summarize(rows, scores, threshold):
    labels = np.array([row.label for row in rows], dtype=bool)
    scores = np.asarray(scores)
    predictions = scores >= threshold
    tp = int((labels & predictions).sum())
    fp = int((~labels & predictions).sum())
    tn = int((~labels & ~predictions).sum())
    fn = int((labels & ~predictions).sum())
    groups = defaultdict(dict)
    for row, score in zip(rows, scores):
        if row.pair is not None:
            if row.label in groups[row.pair]:
                raise ValueError(f"duplicate label in pair {row.pair}")
            groups[row.pair][row.label] = float(score)
    if any(set(pair) != {0, 1} for pair in groups.values()):
        raise ValueError("each pair needs a scam and a normal case")
    correct = [name for name, pair in groups.items() if pair[0] < threshold <= pair[1]]
    ranked = [name for name, pair in groups.items() if pair[0] < pair[1]]
    return dict(tp=tp, fp=fp, tn=tn, fn=fn, f1=2 * tp / max(2 * tp + fp + fn, 1),
                pairs=len(groups), correct_pairs=correct, ranked_pairs=ranked)


def promotion_gate(report):
    changes = []
    for split in ("p0_dev", "validation"):
        metrics = report[split]["metrics"]["0.70"]
        v2, v3 = metrics["d_v2_full"], metrics["v3_behavior"]
        changes.append({
            "split": split,
            "tp": v3["tp"] - v2["tp"],
            "fp": v3["fp"] - v2["fp"],
            "pairs": len(v3["correct_pairs"]) - len(v2["correct_pairs"]),
        })
    passed = (
        all(row["tp"] >= 0 and row["fp"] <= 0 for row in changes)
        and sum(row["tp"] for row in changes) >= 2
        and changes[0]["pairs"] >= 2
    )
    return {"passed": passed, "changes": changes}


def main():
    import torch

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--v3-checkpoint", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(2)
    torch.manual_seed(SEED)
    tokenizer, model = voice._load_e5()
    probe = voice._load_scam_text_probe(model.config.hidden_size)
    if probe is None:
        raise RuntimeError("verified v2 probe is required")
    device = torch.cuda.get_device_name(model.device) if model.device.type == "cuda" else "CPU"
    print(f"E5 {device} / {model.dtype}", flush=True)

    v3 = None
    if args.v3_checkpoint:
        from vi_scam_behavior import load_probe, score_rows

        v3 = load_probe(args.v3_checkpoint)

    report = {}
    for name, rows in datasets().items():
        results = v2_ablation(rows, tokenizer, model, probe)
        if v3 is not None:
            risks, behaviors = score_rows(tokenizer, model, rows, v3)
            results["v3_behavior"] = risks.tolist()

        print(f"\n{name:<12} {'Model':<23} {'Cut':>4} {'TP':>3} {'FP':>3} {'TN':>3} {'FN':>3} {'F1':>6} {'Pairs':>12}")
        table = {}
        for threshold in THRESHOLDS:
            table[f"{threshold:.2f}"] = metrics = {}
            for stage, scores in results.items():
                stats = metrics[stage] = summarize(rows, scores, threshold)
                correct, count = len(stats["correct_pairs"]), stats["pairs"]
                pair_rate = f"{correct}/{count} ({correct / count:.0%})" if count else "N/A"
                print(f"{'':12} {stage:<23} {threshold:.2f} {stats['tp']:3} {stats['fp']:3} "
                      f"{stats['tn']:3} {stats['fn']:3} {stats['f1']:6.3f} {pair_rate:>12}")
        details = [
            {"id": index, "pair": row.pair, "group": row.group, "label": row.label,
             "whitespace_tokens": len(row.text.split()),
             "scores": {stage: scores[index - 1] for stage, scores in results.items()}}
            for index, row in enumerate(rows, start=1)
        ]
        if v3 is not None:
            for detail, scores in zip(details, behaviors):
                detail["behavior_scores"] = dict(zip(v3["intents"], scores.tolist()))
        report[name] = {"metrics": table, "rows": details}
    if v3 is not None:
        report["promotion_gate"] = promotion_gate(report)
        print(f"\nPromotion gate: {'PASS' if report['promotion_gate']['passed'] else 'FAIL'}")
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
