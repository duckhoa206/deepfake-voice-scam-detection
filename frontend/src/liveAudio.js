import { audioSampleRate, encodeAudioWav } from "./audio";

const segmentMs = 5000;
const requestTimeoutMs = 15000;
const maxRetryMs = 30000;
const unavailableEndpoint = new Set([400, 404, 405, 410, 413, 415, 422, 501]);
const risks = new Set(["low", "uncertain", "high"]);

function recordSegment(stream, signal) {
  return new Promise((resolve, reject) => {
    // The browser chooses a container and codec it can record.
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    let complete = false;
    let timer;

    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    }

    function abort() {
      cleanup();
      if (recorder.state !== "inactive") recorder.stop();
      reject(signal.reason);
    }

    recorder.ondataavailable = ({ data }) => {
      if (data.size) chunks.push(data);
    };
    recorder.onstop = () => {
      cleanup();
      if (!complete || !chunks.length) {
        reject(new Error("Incomplete audio segment"));
        return;
      }
      resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }));
    };
    recorder.onerror = () => {
      cleanup();
      reject(new Error("Audio recording failed"));
    };

    signal.addEventListener("abort", abort, { once: true });
    try {
      recorder.start();
      timer = setTimeout(() => {
        if (recorder.state !== "recording") return;
        complete = true;
        recorder.stop();
      }, segmentMs);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function waitToRetry(ms, signal) {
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

async function analyzeSegment(audioWav, sessionSignal) {
  const request = new AbortController();
  const abort = () => request.abort();
  sessionSignal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, requestTimeoutMs);
  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_type: "audio",
        audio_wav: audioWav,
        source_sample_rate_hz: audioSampleRate,
      }),
      signal: request.signal,
    });
    const data = await response.json().catch(() => null);
    if (data?.status === "model_unavailable") return { status: "model_unavailable" };
    if (data?.status === "invalid_media" || unavailableEndpoint.has(response.status) ||
        (response.ok && response.headers.get("Content-Type")?.includes("text/html"))) {
      return { status: "audio_unsupported" };
    }
    if (response.ok && data?.status === "insufficient_quality") return data;
    const risk = data?.risk_level ?? data?.risk;
    if (response.ok && data?.status === "analyzed" && risks.has(risk)) return { ...data, risk };
    throw new Error("Unexpected audio analysis response");
  } finally {
    clearTimeout(timeout);
    sessionSignal.removeEventListener("abort", abort);
  }
}

export async function monitorMicrophone(stream, signal, onResult) {
  let retryMs = segmentMs;
  while (!signal.aborted) {
    let audioWav;
    try {
      const segment = await recordSegment(stream, signal);
      if (signal.aborted) return;
      audioWav = await encodeAudioWav(segment);
    } catch {
      if (!signal.aborted) onResult({ status: "capture_error" });
      return;
    }
    if (signal.aborted) return;

    let result;
    try {
      result = await analyzeSegment(audioWav, signal);
    } catch {
      if (signal.aborted) return;
      onResult({ status: "network_error" });
      await waitToRetry(retryMs, signal);
      retryMs = Math.min(retryMs * 2, maxRetryMs);
      continue;
    }
    if (signal.aborted) return;
    onResult(result);
    if (result.status === "audio_unsupported" || result.status === "model_unavailable") return;
    retryMs = segmentMs;
  }
}
