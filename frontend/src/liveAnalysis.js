const requestTimeoutMs = 15000;
const risks = new Set(["low", "uncertain", "high"]);

export function waitForNextSample(ms, signal) {
  return new Promise(resolve => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}

async function requestAnalysis(payload, signal) {
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, requestTimeoutMs);
  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: request.signal,
    });
    const data = await response.json().catch(() => null);
    const risk = data?.risk_level ?? data?.risk;
    if (response.ok && data?.status === "analyzed" && risks.has(risk)) return { ...data, risk };
    if (response.ok && data?.status === "insufficient_quality") return data;
    if (data?.status === "model_unavailable" || data?.status === "busy") return data;
    if (response.status === 413) return { status: "payload_too_large" };
    if (data?.status === "invalid_media") return data;
    if ([400, 404, 405, 410, 415, 422, 501].includes(response.status) ||
        (response.ok && response.headers.get("Content-Type")?.includes("text/html"))) {
      return { status: "unsupported" };
    }
    throw new Error("Unexpected analysis response");
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

export function createLiveAnalysisQueue() {
  let pending = Promise.resolve();
  return (payload, signal, onSend) => {
    const result = pending.then(() => {
      signal.throwIfAborted();
      const body = typeof payload === "function" ? payload() : payload;
      if (!body) return null;
      onSend?.();
      return requestAnalysis(body, signal);
    });
    pending = result.catch(() => {});
    return result;
  };
}
