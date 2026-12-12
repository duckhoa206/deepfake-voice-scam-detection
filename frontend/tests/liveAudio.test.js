import assert from "node:assert/strict";
import { test } from "node:test";

import { encodeMicrophoneWav } from "../src/audio.js";
import { createLiveAnalysisQueue } from "../src/liveAnalysis.js";
import { monitorMicrophone, openMicrophoneMeter } from "../src/liveAudio.js";

test("a suspended meter does not block PCM16 WAV upload, and closes on stop", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const phases = [];
  let resumeCount = 0;
  let closeCount = 0;
  let requestCount = 0;
  t.mock.method(globalThis, "fetch", async (path, request) => {
    requestCount++;
    assert.equal(path, "/api/analyze");
    assert.equal(request.method, "POST");
    const payload = JSON.parse(request.body);
    assert.equal(payload.media_type, "audio");
    assert.equal(payload.source_sample_rate_hz, 48000);
    const wave = Buffer.from(payload.audio_wav, "base64");
    assert.equal(wave.toString("ascii", 0, 4), "RIFF");
    assert.equal(wave.toString("ascii", 8, 16), "WAVEfmt ");
    assert.equal(wave.readUInt16LE(20), 1);
    assert.equal(wave.readUInt16LE(22), 1);
    assert.equal(wave.readUInt32LE(24), 16000);
    assert.equal(wave.readUInt16LE(34), 16);
    assert.equal(wave.readUInt32LE(40), 4);
    assert.equal(wave.readInt16LE(44), -32768);
    assert.equal(wave.readInt16LE(46), 32767);
    return Response.json({ status: "analyzed", risk_level: "low" });
  });
  t.after(() => {
    controller.abort();
    delete globalThis.window;
    delete globalThis.MediaRecorder;
    delete globalThis.OfflineAudioContext;
  });
  globalThis.window = {
    AudioContext: class {
      resume() {
        resumeCount++;
        return new Promise(() => {});
      }
      async close() {
        closeCount++;
      }
    },
  };
  globalThis.MediaRecorder = class {
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["audio"]) });
      this.onstop?.();
    }
  };
  globalThis.OfflineAudioContext = class {
    async decodeAudioData() {
      return { numberOfChannels: 1, length: 2, getChannelData: () => Float32Array.of(-1, 1) };
    }
  };

  assert.ok(openMicrophoneMeter(controller.signal));
  const stream = { getAudioTracks: () => [{ getSettings: () => ({ sampleRate: 48000 }) }] };
  const results = [];
  const recording = monitorMicrophone(stream, controller.signal, {
    analyze: createLiveAnalysisQueue(),
    onPhase: phase => phases.push(phase),
    onResult: result => {
      results.push(result);
      controller.abort();
    },
  });
  t.mock.timers.tick(9999);
  assert.equal(requestCount, 0);
  t.mock.timers.tick(1);
  await recording;
  assert.deepEqual(phases, ["recording", "queued", "sending"]);
  assert.deepEqual(results, [{ status: "analyzed", risk_level: "low", risk: "low" }]);
  assert.equal(requestCount, 1);
  assert.equal(resumeCount, 1);
  assert.equal(closeCount, 1);
});

test("idle audio is discarded and a half-second breath does not end a long sentence", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"] });
  t.mock.method(performance, "now", () => Date.now());
  const controller = new AbortController();
  const phases = [];
  let decibels = -100;
  let stops = 0;
  const analyze = t.mock.fn(async () => ({ status: "analyzed", risk: "low" }));
  t.after(() => {
    controller.abort();
    delete globalThis.MediaRecorder;
    delete globalThis.OfflineAudioContext;
  });
  globalThis.MediaRecorder = class {
    start() {
      this.state = "recording";
    }
    stop() {
      stops++;
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["audio"]) });
      this.onstop?.();
    }
  };
  globalThis.OfflineAudioContext = class {
    async decodeAudioData() {
      return { numberOfChannels: 1, length: 1, getChannelData: () => Float32Array.of(1) };
    }
  };
  const recording = monitorMicrophone({ getAudioTracks: () => [] }, controller.signal, {
    analyze,
    readLevel: () => decibels,
    onPhase: (phase, segment) => phases.push([phase, segment]),
    onResult: () => controller.abort(),
  });
  function advance(ms) {
    for (let elapsed = 0; elapsed < ms; elapsed += 40) t.mock.timers.tick(40);
  }
  advance(1240);
  assert.equal(stops, 1);
  await Promise.resolve();
  assert.equal(analyze.mock.callCount(), 0);

  decibels = -24;
  advance(3200);
  decibels = -100;
  advance(520);
  decibels = -24;
  advance(2800);
  assert.equal(stops, 1);
  decibels = -100;
  advance(1400);
  assert.equal(stops, 1);
  advance(40);
  assert.equal(stops, 2);
  await recording;
  assert.equal(analyze.mock.callCount(), 1);
  assert.deepEqual(phases, [["recording", 1], ["queued", 1]]);
});

test("stopping while recording discards the segment", async t => {
  const controller = new AbortController();
  const stream = { getAudioTracks: () => [] };
  const analyze = t.mock.fn();
  let stopped = false;
  t.after(() => delete globalThis.MediaRecorder);
  globalThis.MediaRecorder = class {
    start() {
      this.state = "recording";
    }
    stop() {
      stopped = true;
      this.state = "inactive";
    }
  };
  const recording = monitorMicrophone(stream, controller.signal, {
    analyze,
    onPhase() {},
    onResult: t.mock.fn(),
  });
  controller.abort();
  await recording;
  assert.equal(stopped, true);
  assert.equal(analyze.mock.callCount(), 0);
});


test("AudioWorklet retains the last 450 ms before voice onset and waits through a brief pause", async t => {
  let Worklet;
  const segments = [];
  globalThis.sampleRate = 16000;
  globalThis.AudioWorkletProcessor = class {
    port = { postMessage: segment => segments.push(segment) };
  };
  globalThis.registerProcessor = (_name, processor) => { Worklet = processor; };
  t.after(() => {
    delete globalThis.sampleRate;
    delete globalThis.AudioWorkletProcessor;
    delete globalThis.registerProcessor;
  });
  await import("../src/micCaptureWorklet.js");
  const processor = new Worklet({
    processorOptions: { preRollMs: 450, silenceMs: 1400, maxSegmentMs: 10000, onsetDb: -56, activeDb: -62 },
  });
  function feed(frames, amplitude) {
    for (let i = 0; i < frames; i++) {
      processor.process([[new Float32Array(128).fill(amplitude)]]);
    }
  }
  feed(60, 0.0002);
  feed(2, 0.0005);
  feed(1, 0.05);
  feed(60, 0);
  assert.equal(segments.length, 0);
  feed(1, 0.05);
  feed(175, 0);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].length, 7200 + (2 + 60 + 175) * 128);
  assert.deepEqual(Array.from(segments[0].slice(6944, 7200)), Array(256).fill(Math.fround(0.0005)));
  assert.equal(segments[0][7200], Math.fround(0.05));
});

test("PCM capture normalizes quiet voice and stops its producer when the user turns off the mic", async () => {
  const controller = new AbortController();
  let publish;
  let stopped = false;
  const recording = monitorMicrophone({ getAudioTracks: () => [] }, controller.signal, {
    startPcm(onSegment) {
      publish = onSegment;
      return () => { stopped = true; };
    },
    async analyze({ audio_wav: audioWav }) {
      const wave = Buffer.from(audioWav, "base64");
      assert.equal(wave.readUInt32LE(24), 16000);
      assert.equal(wave.readUInt16LE(22), 1);
      assert.equal(wave.readInt16LE(44), 0);
      assert.equal(wave.readInt16LE(44 + 320 * 2), 3277);
      return { status: "analyzed" };
    },
    onPhase() {},
    onResult(result) {
      assert.equal(result.status, "analyzed");
      controller.abort();
    },
  });
  const samples = new Float32Array(640);
  samples.fill(0.05, 320);
  publish({ samples, rate: 16000 });
  await recording;
  assert.ok(stopped);
  const silent = Buffer.from(await encodeMicrophoneWav(new Float32Array(320), 16000), "base64");
  assert.equal(silent.readInt16LE(44), 0);
});
