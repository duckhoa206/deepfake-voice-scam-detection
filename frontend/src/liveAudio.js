import { encodeAudioWav, encodeMicrophoneWav } from "./audio.js";
import { waitForNextSample } from "./liveAnalysis.js";

export const micSilenceMs = 1400;
export const micMaxSegmentMs = 10000;
const micPreRollMs = 450;
const onsetDb = -56;
const activeDb = -62;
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
  return decibels >= (active ? activeDb : onsetDb);
}

export async function prepareMicrophoneCapture(stream, audioContext, signal) {
  if (!audioContext?.audioWorklet || signal.aborted) return null;
  try {
    await audioContext.audioWorklet.addModule(new URL("./micCaptureWorklet.js?no-inline", import.meta.url));
    if (signal.aborted || audioContext.state !== "running") return null;
  } catch {
    return null;
  }
  return onSegment => {
    const input = audioContext.createMediaStreamSource(stream);
    const processor = new AudioWorkletNode(audioContext, "mic-capture", {
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { preRollMs: micPreRollMs, silenceMs: micSilenceMs, maxSegmentMs: micMaxSegmentMs, onsetDb, activeDb },
    });
    processor.port.onmessage = ({ data }) => onSegment({ samples: data, rate: audioContext.sampleRate });
    const disconnect = () => {
      processor.port.close();
      input.disconnect();
      processor.disconnect();
    };
    try {
      input.connect(processor);
      // Keep the worklet scheduled. Its output contains only zeros.
      processor.connect(audioContext.destination);
      return disconnect;
    } catch (error) {
      disconnect();
      throw error;
    }
  };
}

function recordSegment(stream, signal, readLevel) {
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
      const decibels = readLevel();
      if (decibels === null) {
        quietSince = null;
        return;
      }
      if (hasMicrophoneSignal(decibels, heardSound)) {
        heardSound = true;
        quietSince = null;
        return;
      }
      const now = performance.now();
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
      timer = setTimeout(finish, micMaxSegmentMs);
      if (readLevel) poll = setInterval(checkLevel, levelPollMs);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function monitorMicrophone(stream, signal, { analyze, onPhase, onResult, readLevel, startPcm }) {
  const sourceRate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
  const capture = new AbortController();
  let notify;
  const stopCapture = () => {
    capture.abort();
    notify?.();
  };
  signal.addEventListener("abort", stopCapture, { once: true });
  if (signal.aborted) stopCapture();

  let latest;
  let segmentNumber = 0;
  let captureFailed = false;
  // Keep recording while the server works. Hold at most one completed
  // segment so a slow connection cannot build up a backlog of stale audio.
  function publish(segment) {
    if (capture.signal.aborted) return;
    segmentNumber += 1;
    latest = { ...segment, number: segmentNumber };
    notify?.();
  }

  function capturePcm() {
    const disconnect = startPcm(publish);
    return new Promise(resolve => {
      capture.signal.addEventListener("abort", () => {
        disconnect();
        resolve();
      }, { once: true });
    });
  }

  const recording = (async () => {
    if (capture.signal.aborted) return;
    if (startPcm) return capturePcm();
    while (!capture.signal.aborted) {
      const blob = await recordSegment(stream, capture.signal, readLevel);
      if (blob) publish({ blob });
    }
  })().catch(() => {
    captureFailed = !capture.signal.aborted;
    notify?.();
  });

  let retryMs = initialRetryMs;
  try {
    while (!signal.aborted) {
      if (!latest && !captureFailed) {
        onPhase("recording", segmentNumber + 1);
        if (signal.aborted) return;
        await new Promise(resolve => { notify = resolve; });
        notify = undefined;
      }
      if (signal.aborted) return;
      if (captureFailed) {
        onResult({ status: "capture_error" }, segmentNumber);
        return;
      }
      const { blob, samples, rate, number } = latest;
      latest = undefined;

      let audioWav;
      try {
        const targetRate = enhanceContext ? 48000 : undefined;
        audioWav = samples
          ? await encodeMicrophoneWav(samples, rate, targetRate)
          : await encodeAudioWav(blob, targetRate, true);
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
        retryMs = initialRetryMs;
      }
    }
  } finally {
    stopCapture();
    signal.removeEventListener("abort", stopCapture);
    await recording;
  }
}
