"""Train and score the experimental v3 behavior probe with the local E5 encoder."""

from collections import defaultdict
import csv
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
from time import perf_counter

import joblib
import numpy as np
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from threadpoolctl import threadpool_limits

from train_vi_scam_text_head import (
    MODELS_DIR, P0_DEV_PATH, SEED, curated_examples, encode, fold, save, transcript, voice,
)

PROBE_FORMAT = "vi-scam-behavior-v3"
CHECKPOINT = voice.CHECKPOINTS / "vi_scam_text_probe_v3.joblib"
PAIRS_PATH = MODELS_DIR / "vi_scam_v3_counterfactual_train.tsv"
INTENTS = (
    "sensitive_information",
    "money_request",
    "secrecy",
    "urgency",
    "authority_claim",
    "reward_promise",
    "warning_context",
)
INTENT_FEATURE_SCALE = 0.25


@dataclass(frozen=True)
class PairSide:
    text: str
    pair: str
    label: int
    intents: frozenset[str]


def load_pairs():
    with PAIRS_PATH.open(encoding="utf-8", newline="") as file:
        groups = defaultdict(set)
        rows = []
        for row in csv.DictReader(file, delimiter="\t"):
            text, pair = row["text"], row["pair"]
            label = {"normal": 0, "scam": 1}[row["label"]]
            intents = frozenset(filter(None, row["intents"].split(",")))
            if (row["source_id"] != "counterfactual_v3" or not pair or label in groups[pair]
                    or not 12 <= len(text.split()) <= 22 or not intents <= set(INTENTS)):
                raise ValueError(f"invalid counterfactual pair {pair}")
            groups[pair].add(label)
            rows.append(PairSide(text, pair, label, intents))
    if not rows or any(labels != {0, 1} for labels in groups.values()):
        raise ValueError("each training pair needs one scam and one normal side")
    return rows


def key(text):
    return " ".join(fold(transcript(text.casefold())).replace(",", " ").split())


def verify_split(base, pairs, validation):
    with P0_DEV_PATH.open(encoding="utf-8", newline="") as file:
        dev = {key(row["text"]) for row in csv.DictReader(file, delimiter="\t")}
    legacy = {key(row.text) for row in base + validation}
    new = {key(row.text) for row in pairs}
    if (len(new) != len(pairs) or new & legacy or (legacy | new) & dev
            or {key(row.text) for row in base} & {key(row.text) for row in validation}):
        raise ValueError("normalized duplicate within new pairs or across splits")
    print(f"Split check: {len(dev)} P0 cases excluded, {len(validation)} legacy validation cases excluded")


def revision():
    return json.loads(voice.MANIFEST.read_text(encoding="utf-8"))[voice.EMBEDDING]["revision"]


def load_probe(path: Path):
    probe = joblib.load(path)
    if (probe["format"], probe["encoder_revision"], tuple(probe["intents"])) != (
        PROBE_FORMAT, revision(), INTENTS,
    ):
        raise ValueError("incompatible v3 probe")
    return probe


def length_weights(lengths, labels):
    # Match the weighted length histogram across classes. A length seen in just
    # one class carries no supervised risk weight.
    counts = np.stack([np.bincount(lengths[labels == label], minlength=lengths.max() + 1) for label in (0, 1)])
    shared = counts.min(axis=0)
    weights = shared[lengths] / counts[labels, lengths]
    if not weights.any():
        raise ValueError("no common training lengths")
    return weights / weights.mean()


def report_lengths(name, lengths, labels, weights=None):
    stats = []
    for label, label_name in ((0, "normal"), (1, "scam")):
        mask = labels == label
        subset = lengths[mask]
        avg = np.average(subset, weights=weights[mask] if weights is not None else None)
        stats.append(f"{label_name}={avg:.3f} (n={len(subset)}, range={subset.min()}–{subset.max()})")
    auc = roc_auc_score(labels, lengths, sample_weight=weights)
    print(f"{name}: {', '.join(stats)}, length-only AUC={auc:.4f}")


def fit_intents(vectors, targets):
    heads = [
        LogisticRegression(C=30, class_weight="balanced", max_iter=1000, random_state=SEED).fit(vectors, column)
        for column in targets.T
    ]
    return np.vstack([head.coef_[0] for head in heads]), np.array([head.intercept_[0] for head in heads])


def risk_features(vectors, intent_logits):
    return np.column_stack((vectors, INTENT_FEATURE_SCALE * np.tanh(intent_logits / 2)))


def fit_probe(vectors, labels, weights, pair_rows):
    count = len(pair_rows)
    pair_x = vectors[:count]
    targets = np.array([[intent in row.intents for intent in INTENTS] for row in pair_rows])
    groups = [row.pair for row in pair_rows]
    logits = np.empty((len(labels), len(INTENTS)))
    # Keep both sides out of the intent fit when generating their risk features.
    for train, heldout in GroupKFold(n_splits=5, shuffle=True, random_state=SEED).split(pair_x, groups=groups):
        coef, offset = fit_intents(pair_x[train], targets[train])
        logits[heldout] = pair_x[heldout] @ coef.T + offset
    intent_coef, intent_offset = fit_intents(pair_x, targets)
    logits[count:] = vectors[count:] @ intent_coef.T + intent_offset
    risk = LogisticRegression(C=30, max_iter=1000, random_state=SEED).fit(
        risk_features(vectors, logits), labels, sample_weight=weights,
    )
    print(f"Intent positives over {count} labeled examples: {dict(zip(INTENTS, targets.sum(axis=0).tolist()))}")
    return {
        "format": PROBE_FORMAT,
        "encoder_revision": revision(),
        "intents": INTENTS,
        "intent_weights": intent_coef,
        "intent_offset": intent_offset,
        "risk_weights": risk.coef_[0],
        "risk_offset": float(risk.intercept_[0]),
    }


def score_rows(tokenizer, model, rows, probe):
    texts = [transcript(row.text).lower() for row in rows]
    vectors = encode(tokenizer, model, texts, voice.E5_BATCH_SIZE)
    logits = vectors @ probe["intent_weights"].T + probe["intent_offset"]
    risk = expit(risk_features(vectors, logits) @ probe["risk_weights"] + probe["risk_offset"])
    return risk, expit(logits)


def train(args):
    import torch

    started = perf_counter()
    output = args.output or CHECKPOINT
    if output.resolve() in {(voice.CHECKPOINTS / voice.SCAM_TEXT_PROBE).resolve(), voice.MANIFEST.resolve()}:
        raise ValueError("use a separate experimental checkpoint for v3")
    if not torch.cuda.is_available():
        raise RuntimeError("v3 experiment requires a CUDA device")
    torch.manual_seed(SEED)
    base, validation = curated_examples()
    pairs = load_pairs()
    verify_split(base, pairs, validation)
    train_rows = pairs + base
    texts = [transcript(row.text).lower() for row in train_rows]
    labels = np.array([row.label for row in train_rows], dtype=int)
    lengths = np.array([len(row.text.split()) for row in train_rows])
    count = len(pairs)

    torch.cuda.reset_peak_memory_stats()
    tokenizer, model = voice._load_e5()
    print(f"E5 {torch.cuda.get_device_name(model.device)} / {model.dtype}; seed={SEED}; "
          f"batch_size={args.batch_size}; max_length={voice.E5_MAX_LENGTH}")
    weights = length_weights(lengths, labels)
    report_lengths("Legacy train whitespace tokens", lengths[count:], labels[count:])
    report_lengths("Counterfactual whitespace tokens", lengths[:count], labels[:count])
    report_lengths("Combined train whitespace tokens", lengths, labels)
    report_lengths("Weighted risk train whitespace tokens", lengths, labels, weights)
    e5_lengths = np.array([len(ids) for ids in tokenizer([f"query: {text}" for text in texts])["input_ids"]])
    report_lengths("Weighted risk train E5 tokens", e5_lengths, labels, weights)
    print(f"Risk training rows with positive weight: {np.count_nonzero(weights)}/{len(train_rows)}")

    vectors = encode(tokenizer, model, texts, args.batch_size)
    with threadpool_limits(limits=args.threads):
        probe = fit_probe(vectors, labels, weights, pairs)
    probe.update(
        seed=SEED,
        training_counts={"curated": len(base), "counterfactual_v3": len(pairs)},
        train_sha256={
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in (MODELS_DIR / "vi_scam_text_examples.tsv", PAIRS_PATH)
        },
    )
    save(output, probe)
    print(f"Peak CUDA allocated: {torch.cuda.max_memory_allocated(model.device) / 2**20:.1f} MiB")
    print(f"Elapsed: {perf_counter() - started:.2f} s")
