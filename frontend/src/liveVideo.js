import { waitForNextSample } from "./liveAnalysis";
import { captureLiveFrame } from "./media";

export const terminalCameraResults = new Set(["model_unavailable", "unsupported", "invalid_media", "payload_too_large"]);

export async function monitorCamera(video, signal, analyze, onResult) {
  const canvas = document.createElement("canvas");
  while (!signal.aborted) {
    try {
      const first = captureLiveFrame(video, canvas);
      await waitForNextSample(1400, signal);
      if (signal.aborted) return;
      const second = captureLiveFrame(video, canvas);
      if (first && second) {
        const result = await analyze({ media_type: "video", frames: [first, second] }, signal);
        if (signal.aborted) return;
        onResult(result);
        if (terminalCameraResults.has(result.status)) return;
      }
    } catch {
      if (signal.aborted) return;
      onResult({ status: "network_error" });
    }
    await waitForNextSample(3400, signal);
  }
}
