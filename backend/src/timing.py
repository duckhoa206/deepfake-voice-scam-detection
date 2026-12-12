"""Measure request-local processing stages for the Server-Timing header."""

from contextlib import contextmanager
from time import perf_counter


@contextmanager
def measure(timings, name):
    if timings is None:
        yield
        return
    started = perf_counter()
    try:
        yield
    finally:
        elapsed_ms = (perf_counter() - started) * 1000
        timings[name] = timings.get(name, 0) + elapsed_ms
