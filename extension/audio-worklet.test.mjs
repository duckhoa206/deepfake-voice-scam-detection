import assert from "node:assert/strict";
import test from "node:test";
import { MicSegmenter } from "./vad/mic-segmenter.mjs";

function microphone() {
  const detector = new MicSegmenter(1000);
  const clips = [];
  function feed(count, probability, db) {
    const rms = 10 ** (db / 20);
    for (let i = 0; i < count; i++) {
      detector.push(new Float32Array(96).fill(rms), probability, rms,
        (samples, end, utterance) => clips.push({ samples, end, ...utterance }));
    }
  }
  return { detector, clips, feed };
}

test("mic adapts to loud steady noise and joins speech across a hesitation", () => {
  const { detector, clips, feed } = microphone();
  feed(80, 0.1, -35);
  assert.equal(detector.noiseDb, -35);
  feed(1, 0.9, -23);
  feed(8, 0.1, -35);
  assert.equal(detector.active, false);
  feed(4, 0.85, -23);
  assert(detector.active);
  feed(8, 0.1, -35);
  assert.equal(clips.length, 0);
  feed(4, 0.75, -29);
  feed(12, 0.1, -35);
  assert.equal(clips.length, 0);
  feed(1, 0.1, -35);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].samples.length, 3034);
  assert.equal(clips[0].samples[250], Math.fround(10 ** (-23 / 20)));
});

test("mic accepts a short phrase and discards brief isolated sounds", () => {
  const { clips, feed } = microphone();
  feed(3, 0.8, -25);
  feed(13, 0.1, -50);
  assert.equal(clips.length, 0);
  feed(7, 0.8, -25);
  feed(13, 0.1, -50);
  assert.equal(clips.length, 1);
});

test("long mic speech prefers a pause and keeps both parts under one turn", () => {
  const { clips, feed } = microphone();
  feed(130, 0.9, -25);
  feed(5, 0.1, -50);
  feed(20, 0.8, -23);
  feed(13, 0.1, -50);
  assert.deepEqual(clips.map(({ turn, part }) => [turn, part]), [[1, 1], [1, 2]]);
  assert.equal(clips[0].samples.length, 135 * 96);
});

test("forced mic cuts carry half a second of original PCM without a gap", () => {
  const { clips, feed } = microphone();
  feed(221, 0.9, -25);
  feed(13, 0.1, -50);
  assert.deepEqual(clips.map(({ turn, part }) => [turn, part]), [[1, 1], [1, 2]]);
  assert.equal(clips[0].samples.length, 20000);
  assert.equal(clips[1].samples.length, (221 + 13) * 96 - 19500);
  assert.deepEqual(clips[0].samples.slice(-500), clips[1].samples.slice(0, 500));
});
