import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { micMaxSegmentMs, micSilenceMs } from "../frontend/src/liveAudio.js";

const worklet = await readFile(new URL("./audio-worklet.js", import.meta.url), "utf8");

function capture() {
  let Processor;
  const messages = [];
  vm.runInNewContext(worklet, {
    sampleRate: 1000,
    AudioWorkletProcessor: class {
      port = { postMessage: message => messages.push(message) };
    },
    registerProcessor: (_name, processor) => { Processor = processor; },
  });
  const processor = new Processor();
  return {
    feed: (sample, milliseconds) => processor.process([[new Float32Array(milliseconds).fill(sample)]]),
    segments: () => messages.filter(message => message.samples),
    meter: () => messages.filter(message => "rms" in message),
  };
}

test("Meet matches Realtime silence timing, preserves a short pause, and discards idle audio", () => {
  const { feed, segments, meter } = capture();
  feed(0, 2000);
  assert.equal(segments().length, 0);
  assert(meter().every(message => !message.audible));

  const voice = 0.125;
  feed(voice, 1200);
  feed(0, 520);
  feed(voice, 1000);
  feed(0, micSilenceMs - 1);
  assert.equal(segments().length, 0);
  feed(0, 1);

  assert.equal(segments().length, 1);
  const [{ samples, endMs }] = segments();
  assert.deepEqual(Array.from(samples), [
    ...Array(1200).fill(voice), ...Array(520).fill(0),
    ...Array(1000).fill(voice), ...Array(micSilenceMs).fill(0),
  ]);
  assert.equal(endMs, 2000 + samples.length);
  feed(0, 20000);
  assert.equal(segments().length, 1);
});

test("Meet caps continuous speech at the Realtime limit and starts a new segment", () => {
  const { feed, segments } = capture();
  feed(0.25, micMaxSegmentMs - 1);
  assert.equal(segments().length, 0);
  feed(0.25, 1);
  feed(0.5, 800);
  feed(0, micSilenceMs);
  assert.deepEqual(segments().map(({ samples, endMs }) => [samples.length, endMs, samples[0]]), [
    [micMaxSegmentMs, micMaxSegmentMs, 0.25],
    [800 + micSilenceMs, micMaxSegmentMs + 800 + micSilenceMs, 0.5],
  ]);
});
