import { waitForNextSample } from "./liveAnalysis.js";
import { captureLiveFrame } from "./media.js";

const configuredSampleIntervalMs = Number(import.meta.env?.VITE_CAMERA_SAMPLE_INTERVAL_MS);
const sampleIntervalMs = [250, 500, 1000, 2000].includes(configuredSampleIntervalMs)
  ? configuredSampleIntervalMs : 500;
const frameReadyRetryMs = 125;
const retryIntervalMs = 2000;
const stalledAfterMs = 3000;
export const terminalCameraResults = new Set(["model_unavailable", "unsupported", "invalid_media", "payload_too_large"]);

export function createSharedFrameObserver(startedAt) {
  let previousSignature = null;
  let lastChange = startedAt;
  let wasStalled = false;
  return (signature, now) => {
    const changed = Boolean(signature) && signature !== previousSignature;
    if (changed) {
      previousSignature = signature;
      lastChange = now;
    }
    const stalled = now - lastChange >= stalledAfterMs;
    const state = { changed, stalled, entered: stalled && !wasStalled, resumed: !stalled && wasStalled };
    wasStalled = stalled;
    return state;
  };
}

function sharedWindowSignature(video, canvas) {
  if (video.paused || video.readyState < 2 || video.srcObject?.getVideoTracks()[0]?.muted) return null;
  canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

export async function monitorCamera(video, signal, analyze, onResult, { centerOnly = false, shareWindow = false } = {}) {
  const canvas = document.createElement("canvas");
  const probe = shareWindow ? document.createElement("canvas") : null;
  const observe = probe && createSharedFrameObserver(performance.now());
  if (probe) {
    probe.width = 160;
    probe.height = 90;
  }
  let needsAnalysis = false;
  let lastAnalyzedFrame = null;
  while (!signal.aborted) {
    let sentAt;
    let frame;
    try {
      const result = await analyze(() => {
        if (probe) {
          const signature = sharedWindowSignature(video, probe);
          const state = observe(signature, performance.now());
          if (state.entered) onResult({ status: "stalled" });
          if (state.changed) needsAnalysis = true;
          if (state.resumed) lastAnalyzedFrame = null;
          if (state.stalled || !signature || !needsAnalysis) return null;
        }
        frame = captureLiveFrame(video, canvas, centerOnly);
        if (probe && frame && frame === lastAnalyzedFrame) {
          needsAnalysis = false;
          return null;
        }
        return frame ? { media_type: "image", frames: [frame] } : null;
      }, signal, () => { sentAt = performance.now(); });
      if (signal.aborted) return;
      if (result) {
        if (probe && (result.status === "analyzed" || result.status === "insufficient_quality")) {
          lastAnalyzedFrame = frame;
          needsAnalysis = false;
        }
        onResult(result);
        if (terminalCameraResults.has(result.status)) return;
        if (result.status === "busy") {
          await waitForNextSample(retryIntervalMs, signal);
          continue;
        }
      }
    } catch {
      if (signal.aborted) return;
      onResult({ status: "network_error" });
      await waitForNextSample(retryIntervalMs, signal);
      continue;
    }
    const wait = sentAt === undefined ? (probe ? sampleIntervalMs : frameReadyRetryMs)
      : Math.max(0, sampleIntervalMs - (performance.now() - sentAt));
    await waitForNextSample(wait, signal);
  }
}
