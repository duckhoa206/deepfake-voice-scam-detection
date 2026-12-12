import { encodeAudioWav } from "./audio.js";
import { waitForNextSample } from "./liveAnalysis.js";

const segmentMs = 4000;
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

function recordSegment(stream, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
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
      if (recorder.state !== "inactive") recorder.stop();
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

export async function monitorMicrophone(stream, signal, { analyze, onPhase, onResult }) {
  const sourceRate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
  const capture = new AbortController();
  const stopCapture = () => capture.abort();
  signal.addEventListener("abort", stopCapture, { once: true });
  if (signal.aborted) stopCapture();

  let latest;
  let segmentNumber = 0;
  let notify;
  let captureFailed = false;
  // Keep recording while the server works. Hold at most one completed
  // segment so a slow connection cannot build up a backlog of stale audio.
  const recording = (async () => {
    while (!capture.signal.aborted) {
      segmentNumber += 1;
      const blob = await recordSegment(stream, capture.signal);
      latest = { blob, number: segmentNumber };
      notify?.();
    }
  })().catch(() => {
    captureFailed = !capture.signal.aborted;
    notify?.();
  });

  let retryMs = segmentMs;
  try {
    while (!signal.aborted) {
      if (!latest && !captureFailed) {
        onPhase("recording", segmentNumber);
        await new Promise(resolve => { notify = resolve; });
        notify = undefined;
      }
      if (signal.aborted) return;
      if (captureFailed) {
        onResult({ status: "capture_error" }, segmentNumber);
        return;
      }
      const { blob, number } = latest;
      latest = undefined;

      let audioWav;
      try {
        audioWav = await encodeAudioWav(blob, enhanceContext ? 48000 : undefined);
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
      if (result.status === "busy" || result.status === "network_error") {
        await waitForNextSample(retryMs, signal);
        retryMs = Math.min(retryMs * 2, maxRetryMs);
      } else {
        retryMs = segmentMs;
      }
    }
  } finally {
    stopCapture();
    signal.removeEventListener("abort", stopCapture);
    await recording;
  }
}
