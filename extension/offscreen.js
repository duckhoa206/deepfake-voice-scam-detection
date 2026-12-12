import { evaluate, hasScamIntent, production } from "./policy.mjs";

let active;
const localRequestTimeout = 20000;
const productionAudioRequestTimeout = 45000;
const alertCooldown = 60000;

function send(run, action, fields = {}) {
  return chrome.runtime.sendMessage({ target: "worker", id: run.id, action, ...fields });
}

async function wavBase64(samples, rate, outputRate) {
  const context = new OfflineAudioContext(1, Math.round(samples.length * outputRate / rate), outputRate);
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, samples.length, rate);
  source.buffer.copyToChannel(samples, 0);
  source.connect(context.destination);
  source.start();
  const pcm = (await context.startRendering()).getChannelData(0);
  const wav = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(wav);
  const bytes = new Uint8Array(wav);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WAVEfmt "), 8);
  bytes.set(new TextEncoder().encode("data"), 36);
  view.setUint32(4, wav.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outputRate, true);
  view.setUint32(28, outputRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((sample, index) => {
    const amplitude = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, amplitude * (amplitude < 0 ? 32768 : 32767), true);
  });
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function processQueue(run) {
  if (run.running || run.controller.signal.aborted) return;
  run.running = true;
  const signal = run.controller.signal;
  try {
    while (!signal.aborted && (run.pending.audio || run.pending.image)) {
      const kind = run.pending.image && (!run.pending.audio || run.last === "audio") ? "image" : "audio";
      const sample = run.pending[kind];
      delete run.pending[kind];
      run.last = kind;
      const imageEpoch = run.imageEpoch;
      const requestTimeout = run.api === production && kind === "audio"
        ? productionAudioRequestTimeout : localRequestTimeout;
      const segmentTiming = kind === "audio" ? { segment: sample.segment, startMs: sample.startMs, endMs: sample.endMs } : {};
      let httpStatus;
      let sentAt;
      let deadline;
      try {
        const audioRate = run.enhanceContext ? 48000 : 16000;
        const payload = kind === "audio"
          ? {
              media_type: kind,
              audio_wav: await wavBase64(sample.samples, run.context.sampleRate, audioRate),
              ...(run.enhanceContext ? { enhance_context: true } : {}),
              ...(run.sourceRate ? { source_sample_rate_hz: run.sourceRate } : {}),
            }
          : { media_type: kind, frames: [sample.jpeg] };
        if (signal.aborted || (kind === "audio" && run.audioEnded)) continue;
        sentAt = Date.now();
        void send(run, "analysis", { kind, phase: "sending", sentAt }).catch(console.error);
        deadline = AbortSignal.timeout(requestTimeout);
        const response = await fetch(run.api + "/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.any([signal, deadline]),
        });
        httpStatus = response.status;
        const result = await response.json().catch(error => {
          if (deadline.aborted) throw error;
          return {};
        });
        const receivedAt = Date.now();
        if (signal.aborted) return;
        if (kind === "audio" && run.audioEnded) continue;
        if (kind === "image" && imageEpoch !== run.imageEpoch) continue;
        const phase = ["model_unavailable", "busy"].includes(result.status) ? result.status
          : response.ok && ["analyzed", "insufficient_quality"].includes(result.status) ? result.status : "error";
        await send(run, "analysis", {
          kind, phase, httpStatus, voice: result.branches?.voice, context: result.branches?.context,
          sampledAt: sample.sampledAt, sentAt, receivedAt, ...segmentTiming,
          scamIntent: hasScamIntent(result),
          contextAudio: result.context_audio, voiceScore: result.voice_fake_score, contextScore: result.scam_intent_score,
        });
        if (phase !== "analyzed") {
          delete run.scores[kind];
          continue;
        }
        if (receivedAt - sample.sampledAt > requestTimeout) {
          delete run.scores[kind];
          continue;
        }
        const types = evaluate(kind, result, sample.sampledAt, run.scores);
        for (const type of types) {
          if (signal.aborted || (kind === "audio" && run.audioEnded)) break;
          if (Date.now() - (run.alerted[type] ?? 0) < alertCooldown) continue;
          const result = await send(run, "alert", { type, sampledAt: sample.sampledAt, sentAt, receivedAt });
          if (result?.ok) run.alerted[type] = Date.now();
        }
      } catch {
        if (!signal.aborted && !(kind === "audio" && run.audioEnded) && (kind !== "image" || imageEpoch === run.imageEpoch)) {
          delete run.scores[kind];
          const phase = deadline?.aborted ? "timeout" : "error";
          await send(run, "analysis", { kind, phase, httpStatus, ...segmentTiming, sampledAt: sample.sampledAt, sentAt, receivedAt: httpStatus ? Date.now() : undefined }).catch(() => {});
        }
      }
    }
  } finally {
    run.running = false;
  }
}

async function start(message) {
  const run = {
    id: message.id, api: message.api, controller: new AbortController(),
    pending: {}, scores: {}, alerted: {}, imageEpoch: 0, audioSequence: 0,
    enhanceContext: message.enhanceContext === true,
  };
  active = run;
  if (!message.streamId) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } },
    video: false,
  });
  run.stream = stream;
  const [track] = stream.getAudioTracks();
  if (!track) throw new Error("Meet tab capture has no audio track");
  const sourceRate = track.getSettings().sampleRate;
  if (Number.isInteger(sourceRate) && sourceRate > 0) run.sourceRate = sourceRate;
  track.addEventListener("ended", () => {
    run.audioEnded = true;
    delete run.pending.audio;
    delete run.scores.audio;
    if (!run.controller.signal.aborted) void send(run, "audioEnded").catch(console.error);
  });
  run.context = new AudioContext();
  const source = run.context.createMediaStreamSource(stream);
  source.connect(run.context.destination);
  await run.context.audioWorklet.addModule("audio-worklet.js");
  run.worklet = new AudioWorkletNode(run.context, "meet-audio");
  run.worklet.port.onmessage = ({ data }) => {
    if (run.controller.signal.aborted || run.audioEnded) return;
    if (!data.samples) {
      void send(run, "audioLevel", { rms: track.muted ? 0 : data.rms, audible: !track.muted && data.audible }).catch(console.error);
      return;
    }
    const sampledAt = Date.now();
    void send(run, "audioSample", { dropped: Boolean(run.pending.audio) }).catch(console.error);
    run.pending.audio = {
      samples: data.samples, sampledAt, segment: ++run.audioSequence,
      startMs: data.endMs - data.samples.length * 1000 / run.context.sampleRate,
      endMs: data.endMs,
    };
    void processQueue(run);
  };
  const silentOutput = run.context.createGain();
  silentOutput.gain.value = 0;
  source.connect(run.worklet).connect(silentOutput).connect(run.context.destination);
  await run.context.resume();
}

async function stop(run) {
  if (!run) return;
  active = undefined;
  run.controller.abort();
  run.pending = {};
  run.worklet?.port.close();
  run.stream?.getTracks().forEach(track => track.stop());
  await run.context?.close();
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.target !== "offscreen") return;
  if (message.action === "start") {
    start(message).then(() => reply({ ok: true }), async () => {
      await stop(active).catch(() => {});
      reply({ ok: false });
    });
    return true;
  }
  if (active?.id !== message.id) return;
  if (message.action === "stop") {
    stop(active).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (message.action === "image") {
    active.pending.image = { jpeg: message.jpeg, sampledAt: message.sampledAt };
    void processQueue(active);
  } else if (message.action === "imagePaused") {
    active.imageEpoch++;
    delete active.pending.image;
    delete active.scores.image;
  }
  reply({ ok: true });
});
