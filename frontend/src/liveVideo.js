import { waitForNextSample } from "./liveAnalysis";
import { captureLiveFrame } from "./media";

const sampleIntervalMs = 2000;
const frameReadyRetryMs = 125;
export const terminalCameraResults = new Set(["model_unavailable", "unsupported", "invalid_media", "payload_too_large"]);

export async function monitorCamera(video, signal, analyze, onResult) {
  const canvas = document.createElement("canvas");
  while (!signal.aborted) {
    let sentAt;
    try {
      const result = await analyze(() => {
        const frame = captureLiveFrame(video, canvas);
        return frame ? { media_type: "image", frames: [frame] } : null;
      }, signal, () => { sentAt = performance.now(); });
      if (signal.aborted) return;
      if (result) {
        onResult(result);
        if (terminalCameraResults.has(result.status)) return;
      }
    } catch {
      if (signal.aborted) return;
      onResult({ status: "network_error" });
      await waitForNextSample(sampleIntervalMs, signal);
      continue;
    }
    const wait = sentAt === undefined ? frameReadyRetryMs
      : Math.max(0, sampleIntervalMs - (performance.now() - sentAt));
    await waitForNextSample(wait, signal);
  }
}
