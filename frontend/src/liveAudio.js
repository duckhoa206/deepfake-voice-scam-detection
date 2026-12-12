import { startSpeechCapture } from "../../extension/vad/capture.mjs";
import { wavBase64 } from "../../extension/vad/wav.mjs";
import { waitForNextSample } from "./liveAnalysis.js";

const initialRetryMs = 4000;
const maxRetryMs = 30000;
const enhanceContext = import.meta.env?.VITE_HARMOCHRONO === "1";
export const terminalMicResults = new Set(["model_unavailable", "unsupported", "invalid_media", "payload_too_large", "capture_error"]);

export function openMicrophoneMeter(signal) {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context || signal.aborted) return null;
  try {
    const audioContext = new Context();
    signal.addEventListener("abort", () => {
      audioContext.close().catch(() => {});
    }, { once: true });
    async function resume() {
      try {
        await audioContext.resume();
      } catch {
        // The capture loop reports a suspended context.
      }
    }
    void resume();
    return audioContext;
  } catch {
    return null;
  }
}

export function createMicrophoneLevel(stream, audioContext, signal) {
  if (!audioContext || signal.aborted) return null;
  let input;
  try {
    const analyser = audioContext.createAnalyser();
    input = audioContext.createMediaStreamSource(stream);
    input.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    signal.addEventListener("abort", () => input.disconnect(), { once: true });
    return () => {
      if (audioContext.state !== "running") return null;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      return 20 * Math.log10(Math.max(rms, 1e-6));
    };
  } catch {
    input?.disconnect();
    return null;
  }
}

export async function monitorMicrophone(stream, signal, { analyze, onPhase, onResult, audioContext, onCapture = () => {} }) {
  const sourceRate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
  let notify;
  const capture = new AbortController();
  const stopCapture = () => { capture.abort(); notify?.(); };
  signal.addEventListener("abort", stopCapture, { once: true });
  if (signal.aborted) stopCapture();

  let latest;
  let segmentNumber = 0;
  let captureFailed = false;
  // Keep recording while the server works. Hold at most one completed
  // segment so a slow connection cannot build up a backlog of stale audio.
  const recording = (async () => {
    onCapture({ phase: "unavailable" });
    if (audioContext?.state !== "running" || !audioContext.audioWorklet) {
      captureFailed = true;
      return;
    }
    await startSpeechCapture({
      base: new URL("/", location.href), context: audioContext, stream, closeMic: true,
      signal: capture.signal,
      onData(data) {
        if (!data.samples) {
          onCapture(data);
          return;
        }
        onCapture({ phase: "listening" });
        latest = data.samples;
        notify?.();
      },
      onError() {
        captureFailed = true;
        notify?.();
      },
    });
  })().catch(() => {
    captureFailed = !capture.signal.aborted;
    notify?.();
  });

  let retryMs = initialRetryMs;
  try {
    while (!signal.aborted) {
      if (!latest && !captureFailed) {
        await new Promise(resolve => { notify = resolve; });
        notify = undefined;
      }
      if (signal.aborted) return;
      if (captureFailed) {
        onResult({ status: "capture_error" });
        return;
      }
      const samples = latest;
      latest = undefined;

      let audioWav;
      try {
        const rate = enhanceContext ? 48000 : 16000;
        audioWav = await wavBase64(samples, audioContext.sampleRate, rate);
      } catch {
        if (!signal.aborted) onResult({ status: "capture_error" });
        return;
      }
      if (signal.aborted) return;

      const number = ++segmentNumber;
      let result;
      try {
        onPhase("queued", number);
        result = await analyze({
          media_type: "audio",
          audio_wav: audioWav,
          ...(enhanceContext ? { enhance_context: true } : {}),
          ...(Number.isInteger(sourceRate) && sourceRate > 0 ? { source_sample_rate_hz: sourceRate } : {}),
        }, signal, () => onPhase("sending", number));
      } catch {
        if (signal.aborted) return;
        result = { status: "network_error" };
      }
      if (signal.aborted) return;
      onResult(result, number);
      if (terminalMicResults.has(result.status)) return;
      if (["busy", "network_error", "timeout"].includes(result.status)) {
        await waitForNextSample(retryMs, signal);
        retryMs = Math.min(retryMs * 2, maxRetryMs);
      } else {
        retryMs = initialRetryMs;
      }
    }
  } finally {
    stopCapture();
    signal.removeEventListener("abort", stopCapture);
    await recording;
  }
}
