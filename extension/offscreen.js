import { evaluate } from "./policy.mjs";

let active;

function send(run, action, fields = {}) {
  return chrome.runtime.sendMessage({ target: "worker", id: run.id, action, ...fields });
}

async function wavBase64(samples, rate) {
  const context = new OfflineAudioContext(1, 4 * 16000, 16000);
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
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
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
      try {
        const payload = kind === "audio"
          ? { media_type: kind, audio_wav: await wavBase64(sample.samples, run.context.sampleRate) }
          : { media_type: kind, frames: [sample.jpeg] };
        const response = await fetch(run.api + "/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        });
        const result = await response.json();
        if (signal.aborted) return;
        if ((!response.ok && result.status !== "insufficient_quality")
          || !["analyzed", "insufficient_quality"].includes(result.status)) throw new Error("Analysis unavailable");
        if (kind === "image" && imageEpoch !== run.imageEpoch) continue;
        await send(run, "badge", { badge: "ON" });
        const type = evaluate(kind, result, sample.sampledAt, run.scores);
        if (type && Date.now() - (run.alerted[type] ?? 0) >= 60000 && !signal.aborted) {
          run.alerted[type] = Date.now();
          await send(run, "alert", { type });
        }
      } catch {
        if (!signal.aborted) {
          delete run.scores[kind];
          await send(run, "badge", { badge: "!" }).catch(() => {});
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
    pending: {}, scores: {}, alerted: {}, imageEpoch: 0,
  };
  active = run;
  if (!message.streamId) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } },
    video: false,
  });
  run.stream = stream;
  for (const track of stream.getTracks()) track.addEventListener("ended", () => {
    if (!run.controller.signal.aborted) void send(run, "ended").catch(() => {});
  });
  run.context = new AudioContext();
  const source = run.context.createMediaStreamSource(stream);
  source.connect(run.context.destination);
  await run.context.audioWorklet.addModule("audio-worklet.js");
  run.worklet = new AudioWorkletNode(run.context, "meet-audio");
  run.worklet.port.onmessage = ({ data }) => {
    if (run.controller.signal.aborted) return;
    run.pending.audio = { samples: data, sampledAt: Date.now() };
    void processQueue(run);
  };
  source.connect(run.worklet).connect(run.context.destination);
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
