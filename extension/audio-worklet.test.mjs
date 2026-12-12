import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("Meet capture emits an early sample and preserves chronological rolling windows", async () => {
  const sampleRate = 1000;
  let Processor;
  const messages = [];
  vm.runInNewContext(await readFile(new URL("./audio-worklet.js", import.meta.url), "utf8"), {
    sampleRate,
    AudioWorkletProcessor: class {
      port = { postMessage: message => messages.push(message) };
    },
    registerProcessor: (_name, processor) => { Processor = processor; },
  });
  const processor = new Processor();
  processor.process([[new Float32Array(4250)]]);
  assert.equal(messages.some(({ audible }) => audible), false);
  const track = Float32Array.from({ length: 7000 }, (_, index) => (index + 100) / 8000);
  const emitted = () => messages.filter(message => message.samples);

  processor.process([[track.subarray(0, 2499)]]);
  assert.equal(emitted().length, 0);
  processor.process([[track.subarray(2499, 2500)]]);
  assert.deepEqual(Array.from(emitted()[0].samples), Array.from(track.subarray(0, 2500)));
  assert.equal(emitted()[0].endMs, 6750);
  processor.process([[track.subarray(2500)]]);
  assert.equal(emitted().length, 4);
  assert.deepEqual(Array.from(emitted()[1].samples), Array.from(track.subarray(0, 4000)));
  assert.deepEqual(Array.from(emitted()[2].samples), Array.from(track.subarray(0, 5500)));
  assert.deepEqual(Array.from(emitted()[3].samples), Array.from(track.subarray(1000)));
  assert.equal(emitted()[3].endMs, 11250);
});
