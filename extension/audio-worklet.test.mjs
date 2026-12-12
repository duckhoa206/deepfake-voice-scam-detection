import assert from "node:assert/strict";
import test from "node:test";
import { Segmenter } from "./vad/segmenter.mjs";

test("close mic uses both thresholds, retains pre-roll and a short pause", () => {
  const detector = new Segmenter(1000, true);
  const clips = [];
  const feed = (ms, score, db) => {
    const amplitude = 10 ** (db / 20);
    detector.push(new Float32Array(ms).fill(amplitude), score, amplitude,
      (samples, end) => clips.push({ samples, end }));
  };
  feed(30000, 0.1, -60);
  feed(30000, 0.2, -20);
  feed(96, 0.8, -35);
  feed(300, 0.8, -40);
  assert.equal(detector.used, 0);
  feed(96, 0.7, -36);
  assert.equal(detector.used, 0);
  feed(96, 0.7, -36);
  assert.equal(detector.used, 442);
  feed(500, 0.1, -55);
  feed(300, 0.4, -47);
  feed(999, 0.2, -30);
  assert.deepEqual(clips, []);
  feed(1, 0.2, -30);
  assert.equal(clips.length, 1);
  const [{ samples, end }] = clips;
  assert.equal(end, 62388);
  assert.equal(samples.length, 2242);
  assert.equal(samples[249], Math.fround(10 ** (-40 / 20)));
  assert.equal(samples[250], Math.fround(10 ** (-36 / 20)));
});
test("Meet accepts soft speech and preserves samples across the cap", () => {
  const detector = new Segmenter(1000, false);
  const lengths = [];
  for (let i = 0; i < 110; i++) detector.push(new Float32Array(96), 0.8, 0.001, pcm => lengths.push(pcm.length));
  detector.push(new Float32Array(1100), 0.1, 0.001, pcm => lengths.push(pcm.length));
  assert.deepEqual(lengths, [10000, 1560]);
});
