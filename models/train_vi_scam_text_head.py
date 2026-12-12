#!/usr/bin/env python3
"""Train the Vietnamese scam intent probe using the local multilingual E5 checkpoint."""

import argparse
from collections import Counter
import csv
from dataclasses import dataclass
import hashlib
import io
import json
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
import unicodedata

import joblib
import numpy as np
import requests
from scipy.optimize import minimize
from scipy.special import expit, logit
from scipy.sparse.csgraph import connected_components
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, average_precision_score, f1_score, precision_score
from sklearn.metrics import precision_recall_curve, recall_score, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold
from threadpoolctl import threadpool_limits
from tqdm import tqdm

MODELS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(MODELS_DIR.parent / "backend"))
from src import voice_detector as voice

SMS_PATH = "/datasets/trannguyenthaituan/vietnamese_sms_dataset/raw/a90e2bd/full_dataset.csv"
SMS_URLS = (
    f"https://huggingface.co{SMS_PATH}",
    f"https://cdn-avatars.qwak.ai{SMS_PATH}",
)
VIVOS_URL = "https://s3.amazonaws.com/datasets.huggingface.co/vivos/train/prompts.txt"
SEED = 42
CURATED = "hội thoại biên soạn"
SMS = "SMS Hugging Face"
VIVOS = "VIVOS"

_PRIVATE = re.compile(
    r"https?://\S+|www\.\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|vip|top|xyz)(?:/\S*)?"
    r"|\[[a-z_]+\]|\d+", re.IGNORECASE,
)
# The source label 1 includes general spam. Keep rows with a plausible fraud request.
_FRAUD_CUE = re.compile(
    r"\b(?:otp|ma xac thuc|mat khau|khoa tai khoan|phong toa|xac minh|dang nhap|"
    r"cap nhat (?:thong tin|sinh trac hoc)|chuyen khoan|chuyen tien|nop phi|dong coc|"
    r"viec nhe luong cao|lam nhiem vu|bao lo|cam ket loi nhuan|lai suat cao|lenh bat|rua tien)\b",
)


@dataclass(frozen=True)
class Example:
    text: str
    topic: str
    source: str

    @property
    def label(self) -> int:
        return int(self.topic != "normal")


def fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text).replace("đ", "d")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def transcript(text: str) -> str:
    text = unicodedata.normalize("NFC", text.lower())
    return " ".join(word for word in voice._TOKEN.findall(text) if word[0].isalnum() or word == ",")


def curated_examples():
    train, validation = [], []
    with (MODELS_DIR / "vi_scam_text_examples.tsv").open(encoding="utf-8") as file:
        for row in csv.DictReader(file, delimiter="\t"):
            split = {"train": train, "validation": validation}[row["split"]]
            split.append(Example(row["text"], row["topic"], CURATED))
    for split in (train, validation):
        if {row.topic for row in split} != {*voice.SCAM_TEXT_TOPICS, "normal"}:
            raise ValueError("curated split is missing scam topics or normal")
    return sorted(train, key=lambda row: -row.label), validation


def download(url: str) -> str:
    # The small source files are streamed into memory without a Hugging Face cache.
    with requests.get(url, stream=True, timeout=(6, 15)) as response:
        response.raise_for_status()
        size = int(response.headers.get("Content-Length", 0))
        with tqdm(total=size or None, unit="B", unit_scale=True, desc="Tải dữ liệu") as progress:
            buffer = io.BytesIO()
            for chunk in response.iter_content(32 * 1024):
                buffer.write(chunk)
                progress.update(len(chunk))
                if buffer.tell() > 5_000_000:
                    raise ValueError("dataset download exceeds size limit")
        return buffer.getvalue().decode("utf-8-sig")


def sms_examples(data: str) -> list[Example]:
    reader = csv.DictReader(io.StringIO(data))
    if not {"message", "label"} <= set(reader.fieldnames or ()):
        raise ValueError("unsupported SMS schema")
    rows = []
    for row in reader:
        label = row["label"].strip()
        text = transcript(_PRIVATE.sub(" ", row["message"]))
        if len(text.split()) < 6:
            continue
        if label == "0":
            rows.append(Example(text, "normal", SMS))
        elif label == "1" and _FRAUD_CUE.search(fold(text)):
            rows.append(Example(text, "scam", SMS))
    if {row.label for row in rows} != {0, 1}:
        raise ValueError("SMS dataset has no usable examples for both classes")
    return rows


def vivos_examples(data: str) -> list[Example]:
    texts = [transcript(line.partition(" ")[2]) for line in data.splitlines()]
    texts = sorted({text for text in texts if 6 <= len(text.split()) <= 35})
    if not texts:
        raise ValueError("no VIVOS transcripts")
    rng = np.random.default_rng(SEED)
    return [Example(texts[i], "normal", VIVOS) for i in rng.permutation(len(texts))[:600]]


def fetch_examples(urls, parser, source: str) -> list[Example]:
    for url in urls:
        try:
            rows = parser(download(url))
        except (requests.RequestException, ValueError, KeyError) as error:
            tqdm.write(f"{source}: {type(error).__name__} ({url})")
        else:
            tqdm.write(f"{source}: {len(rows)} dòng phù hợp ({url})")
            return rows
    tqdm.write(f"{source}: dùng dữ liệu hội thoại biên soạn làm dự phòng.")
    return []


def split_external(rows: list[Example], curated: list[Example]):
    def key(row):
        return " ".join(fold(transcript(row.text)).replace(",", " ").split())

    curated_keys = {key(row) for row in curated}
    unique = {}
    conflicting = set()
    for row in rows:
        normalized = key(row)
        if normalized in curated_keys:
            continue
        previous = unique.setdefault(normalized, row)
        if previous.label != row.label:
            conflicting.add(normalized)
    keys = sorted(unique.keys() - conflicting)
    rows = [unique[normalized] for normalized in keys]
    if not rows:
        return [], []

    # Group template variants after stripping identifiers and accents. Related
    # messages stay together even when their corpus labels disagree.
    features = TfidfVectorizer(analyzer="char", ngram_range=(3, 5), min_df=1).fit_transform(keys)
    similarity = (features @ features.T).tocsr()
    similarity.data[similarity.data < 0.85] = 0
    similarity.eliminate_zeros()
    _, groups = connected_components(similarity, directed=False)
    strata = [f"{row.source}:{row.label}" for row in rows]
    splitter = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
    train, validation = next(splitter.split(keys, strata, groups))
    return [rows[i] for i in train], [rows[i] for i in validation]


def encode(texts, batch_size):
    tokenizer, model = voice._load_e5()
    # Bucket by length to avoid padding whole batches to the longest SMS.
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    vectors = np.empty((len(texts), model.config.hidden_size), dtype=np.float32)
    for start in tqdm(range(0, len(order), batch_size), desc="Mã hóa E5", unit="batch"):
        indices = order[start:start + batch_size]
        vectors[indices] = voice._embed(tokenizer, model, [texts[i] for i in indices]).numpy()
    return vectors


def fit_probe(train_texts, train_x, train_y, topics, reference_anchors):
    count = len(topics)
    sample_weights = np.ones(len(train_y))
    sample_weights[:count] = 4.0
    classifier = LogisticRegression(C=30, class_weight="balanced", max_iter=1000)
    external = np.arange(count, len(train_y))
    blend_features = np.empty((count, 2), dtype=np.float32)
    folds = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    # Each blend-training prediction excludes the example from both the
    # anchor bank and the classifier fit. Validation never enters these folds.
    for anchors, heldout in folds.split(train_x[:count], topics):
        fit = np.concatenate((anchors, external))
        classifier.fit(train_x[fit], train_y[fit], sample_weight=sample_weights[fit])
        blend_features[heldout], _ = voice._text_vector_features(
            [train_texts[i] for i in heldout], train_x[heldout],
            train_x[anchors], tuple(topics[i] for i in anchors),
            classifier.coef_[0], classifier.intercept_[0],
        )
    blend_weights, blend_offset = fit_blend(blend_features, train_y[:count])
    classifier.fit(train_x, train_y, sample_weight=sample_weights)
    return voice._TextProbe(
        train_x[:count], reference_anchors, topics, classifier.coef_[0].astype(np.float32),
        float(classifier.intercept_[0]), blend_weights, blend_offset,
    )


def fit_blend(features, labels):
    # Both kinds of evidence must increase risk in the fitted logistic blend.
    sample_weights = len(labels) / (2 * np.bincount(labels)[labels])

    def loss(parameters):
        weights, offset = parameters[:2], parameters[2]
        logits = features @ weights + offset
        cost = sample_weights @ (np.logaddexp(0, logits) - labels * logits) + weights @ weights / 2
        error = sample_weights * (expit(logits) - labels)
        return cost, np.r_[features.T @ error + weights, error.sum()]

    result = minimize(loss, [1.0, 0.1, 0.0], jac=True, method="L-BFGS-B",
                      bounds=[(0.05, None), (0.05, None), (None, None)])
    if not result.success:
        raise RuntimeError(f"could not fit the logistic blend ({result.message})")
    weights, offset = result.x[:2], result.x[2]
    # Choose a high-risk cutoff on out-of-fold features, emphasizing precision.
    logits = features @ weights + offset
    precision, recall, cutoffs = precision_recall_curve(labels, logits)
    f_half = 1.25 * precision[:-1] * recall[:-1] / np.maximum(0.25 * precision[:-1] + recall[:-1], 1e-12)
    return weights.astype(np.float32), float(offset + logit(0.70) - cutoffs[f_half.argmax()])


def measures(labels, probabilities, threshold):
    predictions = probabilities >= threshold
    result = {
        "size": len(labels),
        "scam": int(labels.sum()),
        "accuracy": accuracy_score(labels, predictions),
    }
    if len(set(labels)) == 2:
        result.update(
            precision=precision_score(labels, predictions, zero_division=0),
            recall=recall_score(labels, predictions, zero_division=0),
            f1=f1_score(labels, predictions, zero_division=0),
            roc_auc=roc_auc_score(labels, probabilities),
            average_precision=average_precision_score(labels, probabilities),
        )
    return result


def report(rows, labels, probabilities, hybrid_scores):
    metrics = {"probe_all": measures(labels, probabilities, 0.50)}
    for source in (SMS, VIVOS, CURATED):
        mask = np.array([row.source == source for row in rows])
        if mask.any():
            metrics[f"probe_{source}"] = measures(labels[mask], probabilities[mask], 0.50)
    mask = np.array([row.source == CURATED for row in rows])
    metrics["hybrid_heldout_dialogue"] = measures(labels[mask], hybrid_scores[mask], 0.70)
    print(f"{'Validation':<28} {'N':>5} {'Scam':>5} {'Acc':>7} {'Prec':>7} {'Recall':>7} {'F1':>7} {'ROC AUC':>8} {'AP':>7}")
    for name, values in metrics.items():
        scores = " ".join(f"{values[key]:7.3f}" if key in values else f"{'—':>7}" for key in
                          ("accuracy", "precision", "recall", "f1", "roc_auc", "average_precision"))
        print(f"{name:<28} {values['size']:5} {values['scam']:5} {scores}")
    return metrics


def save(output, artifact):
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, delete=False) as file:
        temporary = Path(file.name)
    try:
        joblib.dump(artifact, temporary, compress=3)
        if temporary.stat().st_size >= 1_000_000:
            raise ValueError("text probe exceeds 1 MB")
        digest = hashlib.sha256(temporary.read_bytes()).hexdigest()
        temporary.chmod(0o644)  # The Docker backend loads checkpoints as an unprivileged user.
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    if output.resolve() == (voice.CHECKPOINTS / voice.SCAM_TEXT_PROBE).resolve():
        manifest = json.loads(voice.MANIFEST.read_text(encoding="utf-8"))
        manifest[voice.SCAM_TEXT_PROBE] = {
            "format": voice.SCAM_TEXT_FORMAT,
            "encoder_revision": artifact["encoder_revision"],
            "sha256": digest,
        }
        voice.MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"{output} ({output.stat().st_size:,} bytes, SHA-256 {digest})")


def main():
    import torch

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Chỉ dùng hội thoại biên soạn")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--output", type=Path, default=voice.CHECKPOINTS / voice.SCAM_TEXT_PROBE)
    args = parser.parse_args()
    if min(args.batch_size, args.threads) < 1:
        parser.error("--batch-size and --threads must be positive")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    curated_train, curated_validation = curated_examples()
    external = []
    if not args.offline:
        external.extend(fetch_examples(SMS_URLS, sms_examples, SMS))
        external.extend(fetch_examples((VIVOS_URL,), vivos_examples, VIVOS))
    train, validation = split_external(external, curated_train + curated_validation)
    train = curated_train + train
    validation = curated_validation + validation
    print("Train:", dict(Counter((row.source, row.label) for row in train)))
    print("Validation:", dict(Counter((row.source, row.label) for row in validation)))
    rows = train + validation
    texts = [transcript(row.text) for row in rows]
    vectors = encode(texts + voice._reference_texts(), args.batch_size)
    train_x, validation_x = vectors[:len(train)], vectors[len(train):len(rows)]
    train_y = np.array([row.label for row in train])
    validation_y = np.array([row.label for row in validation])
    topics = tuple(row.topic for row in curated_train)
    with threadpool_limits(limits=args.threads):
        probe = fit_probe(texts[:len(train)], train_x, train_y, topics, vectors[len(rows):])
        probabilities = expit(validation_x @ probe.weights + probe.offset)
    semantic_scores, _ = voice._score_text_vectors(texts[len(train):], validation_x, probe)
    reference_scores, _ = voice._score_reference_vectors(validation_x, probe.reference_anchors)
    hybrid_scores = []
    for row, semantic in zip(validation, np.maximum(semantic_scores, reference_scores)):
        segments = [voice._Segment(row.text, 0, 1)]
        lexical, _ = voice._score_context(segments)
        hybrid_scores.append(max(lexical or 0, semantic if list(voice._semantic_clauses(segments)) else 0))
    metrics = report(validation, validation_y, probabilities, np.asarray(hybrid_scores))
    revision = json.loads(voice.MANIFEST.read_text(encoding="utf-8"))[voice.EMBEDDING]["revision"]
    save(args.output, {
        "format": voice.SCAM_TEXT_FORMAT,
        "encoder_revision": revision,
        "weights": probe.weights,
        "offset": probe.offset,
        "blend_weights": probe.blend_weights,
        "blend_offset": probe.blend_offset,
        "anchors": probe.anchors,
        "reference_anchors": probe.reference_anchors,
        "topics": probe.topics,
        "training_counts": dict(Counter((row.source, row.label) for row in train)),
        "validation": metrics,
    })


if __name__ == "__main__":
    main()
