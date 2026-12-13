import assert from "node:assert/strict";
import test from "node:test";
import { createSharedFrameObserver } from "../src/liveVideo.js";

test("shared video reports a stall once and resumes on different pixels", () => {
  const observe = createSharedFrameObserver(0);

  assert.equal(observe("frame-a", 100).changed, true);
  assert.deepEqual(observe("frame-a", 3099), {
    changed: false, stalled: false, entered: false, resumed: false,
  });
  assert.deepEqual(observe("frame-a", 3100), {
    changed: false, stalled: true, entered: true, resumed: false,
  });
  assert.equal(observe(null, 3200).entered, false);
  assert.equal(observe("frame-a", 3300).stalled, true);
  assert.deepEqual(observe("frame-b", 3400), {
    changed: true, stalled: false, entered: false, resumed: true,
  });
});

test("a shared track that supplies no first frame eventually reports a stall", () => {
  const observe = createSharedFrameObserver(0);

  assert.equal(observe(null, 2999).stalled, false);
  assert.equal(observe(null, 3000).entered, true);
  assert.equal(observe("first-frame", 3500).resumed, true);
});
