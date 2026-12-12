import { waitForNextSample } from "./liveAnalysis";
import { captureLiveFrame } from "./media";

const configuredSampleIntervalMs = Number(import.meta.env.VITE_CAMERA_SAMPLE_INTERVAL_MS);
const sampleIntervalMs = [250, 500, 1000, 2000].includes(configuredSampleIntervalMs)
  ? configuredSampleIntervalMs : 500;
const frameReadyRetryMs = 125;
const retryIntervalMs = 2000;
export const terminalCameraResults = new Set(["model_unavailable", "unsupported", "invalid_media", "payload_too_large"]);

export async function monitorCamera(video, signal, analyze, onResult, centerOnly = false) {
  const canvas = document.createElement("canvas");
  while (!signal.aborted) {
    let sentAt;
    try {
      const result = await analyze(() => {
        const frame = captureLiveFrame(video, canvas, centerOnly);
        return frame ? { media_type: "image", frames: [frame] } : null;
      }, signal, () => { sentAt = performance.now(); });
      if (signal.aborted) return;
      if (result) {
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
    const wait = sentAt === undefined ? frameReadyRetryMs
      : Math.max(0, sampleIntervalMs - (performance.now() - sentAt));
    await waitForNextSample(wait, signal);
  }
}
