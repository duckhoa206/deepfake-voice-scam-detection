import assert from "node:assert/strict";
import { test } from "node:test";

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
  advance(1000);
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
