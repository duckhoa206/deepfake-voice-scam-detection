import assert from "node:assert/strict";
import { test } from "node:test";
import { monitorMicrophone, openMicrophoneMeter } from "../src/liveAudio.js";

for (const audioContext of [{ state: "suspended" }, { state: "running" }]) {
  test(`mic fails closed with ${audioContext.state} context and no speech worklet`, async t => {
    const analyze = t.mock.fn();
    const results = [];
    await monitorMicrophone({ getAudioTracks: () => [] }, new AbortController().signal, {
      audioContext, analyze, onResult: result => results.push(result.status),
    });
    assert.equal(analyze.mock.callCount(), 0);
    assert.deepEqual(results, ["capture_error"]);
  });
}

test("stopping closes the microphone context", async t => {
  const controller = new AbortController();
  const close = t.mock.fn(async () => {});
  globalThis.window = { AudioContext: class {
    close = close;
    async resume() {}
  } };
  t.after(() => delete globalThis.window);
  openMicrophoneMeter(controller.signal);
  controller.abort();
  assert.equal(close.mock.callCount(), 1);
});
