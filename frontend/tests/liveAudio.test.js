import assert from "node:assert/strict";
import { test } from "node:test";

import { monitorMicrophone, openMicrophoneMeter } from "../src/liveAudio.js";

test("a suspended meter discards unconfirmed recordings and closes on stop", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const controller = new AbortController();
  const analyze = t.mock.fn();
  const states = [];
  let discarded = 0;
  let closed = 0;
  t.after(() => {
    controller.abort();
    delete globalThis.window;
    delete globalThis.MediaRecorder;
  });
  globalThis.window = { AudioContext: class {
    resume() { return new Promise(() => {}); }
    async close() { closed++; }
  } };
  globalThis.MediaRecorder = class {
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      if (this.onstop) discarded++;
      this.onstop?.();
    }
  };

  const audioContext = openMicrophoneMeter(controller.signal);
  const recording = monitorMicrophone({ getAudioTracks: () => [] }, controller.signal, {
    audioContext,
    readLevel: () => null,
    analyze,
    onCapture: ({ phase }) => states.push(phase),
    onPhase: t.mock.fn(),
    onResult: t.mock.fn(),
  });
  for (let segment = 0; segment < 3; segment++) {
    t.mock.timers.tick(10000);
    await Promise.resolve();
  }
  assert.equal(discarded, 3);
  assert(states.every(phase => phase === "unavailable"));
  assert.equal(analyze.mock.callCount(), 0);

  controller.abort();
  await recording;
  assert.equal(closed, 1);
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
  assert.deepEqual(phases, [["queued", 1]]);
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
