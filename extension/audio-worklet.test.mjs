import assert from "node:assert/strict";
import test from "node:test";
import { Segmenter } from "./vad/segmenter.mjs";

test("web requires five uninterrupted seconds of loud speech, excluding pre-roll", () => {
  const detector = new Segmenter(1000, true);
  const clips = [];
  const feed = (ms, score, db) => {
    const amplitude = 10 ** (db / 20);
    detector.push(new Float32Array(ms).fill(amplitude), score, amplitude,
      (samples, end) => clips.push({ samples, end }));
  };
  feed(10000, 0.2, -20);
  feed(4900, 0.8, -35);
  feed(1000, 0.1, -60);
  feed(3000, 0.8, -35);
  feed(500, 0.8, -39);
  feed(2000, 0.8, -35);
  feed(1000, 0.2, -20);
  assert.equal(detector.voiced, 0);
  feed(4999, 0.65, -38);
  assert.equal(detector.qualified, false);
  feed(1, 0.65, -38);
  assert.equal(detector.qualified, true);
  feed(300, 0.4, -47);
  feed(999, 0.1, -60);
  assert.equal(clips.length, 0);
  feed(1, 0.1, -60);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].samples.length, 6550);
  assert.equal(clips[0].samples[250], Math.fround(10 ** (-38 / 20)));
  assert.equal(detector.qualified, false);
});

test("speech past the web cap must qualify again", () => {
  const detector = new Segmenter(1000, true);
  const lengths = [];
  detector.push(new Float32Array(14200), 0.9, 0.1, pcm => lengths.push(pcm.length));
  detector.push(new Float32Array(1000), 0.1, 0, pcm => lengths.push(pcm.length));
  assert.deepEqual(lengths, [10000]);
});
test("Meet accepts soft speech and preserves samples across the cap", () => {
  const detector = new Segmenter(1000, false);
  const lengths = [];
  for (let i = 0; i < 110; i++) detector.push(new Float32Array(96), 0.8, 0.001, pcm => lengths.push(pcm.length));
  detector.push(new Float32Array(1100), 0.1, 0.001, pcm => lengths.push(pcm.length));
  assert.deepEqual(lengths, [10000, 1560]);
});
