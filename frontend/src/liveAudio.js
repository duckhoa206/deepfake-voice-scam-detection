import { micStartDb, micHoldDb } from "../../extension/vad/segmenter.mjs";
import { startSpeechCapture } from "../../extension/vad/capture.mjs";
import { wavBase64 } from "../../extension/vad/wav.mjs";
import { encodeAudioWav } from "./audio.js";
import { waitForNextSample } from "./liveAnalysis.js";

export const micSilenceMs = 1000;
export const micMaxSegmentMs = 10000;
const idleSegmentMs = 1200;
const levelPollMs = 40;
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
        // The level meter is optional. MediaRecorder uses the stream directly.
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

export function hasMicrophoneSignal(decibels, active) {
  return decibels >= (active ? micHoldDb : micStartDb);
}

function recordSegment(stream, signal, readLevel, onCapture) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // The browser chooses a container and codec it can record.
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    let complete = false;
    let idle = false;
    let timer;
    let poll;
    let heardSound = false;
    let startedAt;
    let quietSince = null;

    function cleanup() {
      clearTimeout(timer);
      clearInterval(poll);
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
      if (idle) {
        resolve(null);
        return;
      }
      if (!complete || !chunks.length) {
        reject(new Error("Incomplete audio segment"));
        return;
      }
      resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }));
    };
    recorder.onerror = () => {
      cleanup();
      if (recorder.state !== "inactive") recorder.stop();
      reject(new Error("Audio recording failed"));
    };

    function finish() {
      if (recorder.state !== "recording") return;
      complete = true;
      recorder.stop();
    }

    function checkLevel() {
      const decibels = readLevel?.() ?? null;
      const now = performance.now();
      if (decibels === null) {
        quietSince = null;
        onCapture({ phase: "unavailable" });
        return;
      }
      if (hasMicrophoneSignal(decibels, heardSound)) {
        heardSound = true;
        startedAt ??= now;
        quietSince = null;
        onCapture({ phase: "recording", durationMs: now - startedAt });
        return;
      }
      onCapture({ phase: heardSound ? "pause" : "listening", durationMs: now - startedAt });
      quietSince ??= now;
      if (heardSound && now - quietSince >= micSilenceMs) {
        finish();
      } else if (!heardSound && now - quietSince >= idleSegmentMs) {
        // Keep a short lead-in without spending the next sentence's time limit on silence.
        idle = true;
        finish();
      }
    }

    signal.addEventListener("abort", abort, { once: true });
    try {
      recorder.start();
      timer = setTimeout(() => {
        idle = !heardSound;
        finish();
      }, micMaxSegmentMs);
      poll = setInterval(checkLevel, levelPollMs);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function monitorMicrophone(stream, signal, { analyze, onPhase, onResult, readLevel, audioContext, onCapture = () => {} }) {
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
    if (audioContext?.state === "running" && audioContext.audioWorklet) {
      await startSpeechCapture({
        base: new URL("/", location.href), context: audioContext, stream, closeMic: true,
        signal: capture.signal,
        onData(data) {
          if (!data.samples) {
            onCapture(data);
            return;
          }
          onCapture({ phase: "listening" });
          latest = { samples: data.samples, number: ++segmentNumber };
          notify?.();
        },
        onError() {
          captureFailed = true;
          notify?.();
        },
      });
      return;
    }
    while (!capture.signal.aborted) {
      const blob = await recordSegment(stream, capture.signal, readLevel, onCapture);
      if (!blob) continue;
      onCapture({ phase: "listening" });
      segmentNumber += 1;
      latest = { blob, number: segmentNumber };
      notify?.();
    }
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
        onResult({ status: "capture_error" }, segmentNumber);
        return;
      }
      const { blob, samples, number } = latest;
      latest = undefined;

      let audioWav;
      try {
        const rate = enhanceContext ? 48000 : 16000;
        audioWav = samples ? await wavBase64(samples, audioContext.sampleRate, rate)
          : await encodeAudioWav(blob, rate);
      } catch {
        if (!signal.aborted) onResult({ status: "capture_error" }, number);
        return;
      }
      if (signal.aborted) return;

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
