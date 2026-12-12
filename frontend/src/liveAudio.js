import { encodeAudioWav } from "./audio.js";
import { waitForNextSample } from "./liveAnalysis.js";

const segmentMs = 5000;
const maxRetryMs = 30000;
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
  let segmentNumber = 0;
  let retryMs = segmentMs;
  while (!signal.aborted) {
    segmentNumber += 1;
    onPhase("recording", segmentNumber);
    let audioWav;
    try {
      const segment = await recordSegment(stream, signal);
      if (signal.aborted) return;
      audioWav = await encodeAudioWav(segment);
    } catch {
      if (!signal.aborted) onResult({ status: "capture_error" }, segmentNumber);
      return;
    }
    if (signal.aborted) return;

    let result;
    try {
      onPhase("queued", segmentNumber);
      result = await analyze({
        media_type: "audio",
        audio_wav: audioWav,
        ...(Number.isInteger(sourceRate) && sourceRate > 0 ? { source_sample_rate_hz: sourceRate } : {}),
      }, signal, () => onPhase("sending", segmentNumber));
    } catch {
      if (signal.aborted) return;
      onResult({ status: "network_error" }, segmentNumber);
      await waitForNextSample(retryMs, signal);
      retryMs = Math.min(retryMs * 2, maxRetryMs);
      continue;
    }
    if (signal.aborted) return;
    onResult(result, segmentNumber);
    if (terminalMicResults.has(result.status)) return;
    if (result.status === "busy") await waitForNextSample(retryMs, signal);
    retryMs = segmentMs;
  }
}
