"""Aggregate timestamped Fake scores from one video session."""

from collections import deque
from dataclasses import dataclass
from numbers import Real
from statistics import mean


@dataclass(frozen=True)
class VisualDecision:
    score: float | None
    valid_samples: int
    high: bool | None
    high_transition: bool


def _validated_score(value: float, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, Real) or not 0 <= value <= 1:
        raise ValueError(f"{name} must be a number between 0 and 1")
    return float(value)


class VisualWindow:
    """Apply the pilot's mean/max rule to the last three seconds of evidence."""

    def __init__(self, *, high_threshold: float) -> None:
        self._threshold = _validated_score(high_threshold, "high_threshold")
        self._samples: deque[tuple[int, float]] = deque()
        self._last_timestamp_ms: int | None = None
        self._last_high = False

    def update(self, timestamp_ms: int, fake_score: float | None) -> VisualDecision:
        """Record a sample in media time. None means the frame could not be scored."""
        if type(timestamp_ms) is not int or timestamp_ms < 0:
            raise ValueError("timestamp_ms must be a nonnegative integer")
        if self._last_timestamp_ms is not None and timestamp_ms <= self._last_timestamp_ms:
            raise ValueError("timestamp_ms must increase within a video session")
        if fake_score is not None:
            fake_score = _validated_score(fake_score, "fake_score")

        self._last_timestamp_ms = timestamp_ms
        while self._samples and self._samples[0][0] <= timestamp_ms - 3000:
            self._samples.popleft()
        if fake_score is not None:
            self._samples.append((timestamp_ms, fake_score))

        valid_count = len(self._samples)
        if valid_count < 2:
            return VisualDecision(None, valid_count, None, False)

        scores = [score for _, score in self._samples]
        score = (mean(scores) + max(scores)) / 2
        high = score >= self._threshold
        transition = high and not self._last_high
        self._last_high = high
        return VisualDecision(score, valid_count, high, transition)
