// Silero legacy uses 1536 samples at 16 kHz and recurrent h/c state per stream.
importScripts("ort.wasm.min.js");
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = false;
ort.env.wasm.wasmPaths = new URL("./", self.location.href).href;
let session, segments, h, c, sr;
let queue = Promise.resolve();

async function handle(data) {
  if (data.rate) {
    const { MicSegmenter } = await import("./mic-segmenter.mjs");
    segments = new MicSegmenter(data.rate);
    session = await ort.InferenceSession.create(new URL("silero_vad_legacy.onnx", self.location.href).href,
      { executionProviders: ["wasm"] });
    h = new ort.Tensor("float32", new Float32Array(128), [2, 1, 64]);
    c = new ort.Tensor("float32", new Float32Array(128), [2, 1, 64]);
    sr = new ort.Tensor("int64", BigInt64Array.of(16000n), [1]);
    postMessage({ ready: true });
    return;
  }
  const pcm = new Float32Array(1536);
  let energy = 0;
  for (const value of data) energy += value * value;
  for (let i = 0; i < pcm.length; i++) {
    const start = Math.floor(i * data.length / pcm.length);
    const end = Math.max(start + 1, Math.floor((i + 1) * data.length / pcm.length));
    let sum = 0;
    for (let j = start; j < end; j++) sum += data[j];
    pcm[i] = sum / (end - start);
  }
  const result = await session.run({ input: new ort.Tensor("float32", pcm, [1, pcm.length]), h, c, sr });
  h = result.hn;
  c = result.cn;
  const rms = Math.sqrt(energy / data.length);
  const probability = result.output.data[0];
  segments.push(data, probability, rms, (samples, endMs, utterance) =>
    postMessage({ samples, endMs, utterance }, [samples.buffer]));
  const phase = !segments.active ? "listening" : segments.quiet ? "pause" : "recording";
  const levelDb = 20 * Math.log10(Math.max(rms, 1e-6)) - segments.noiseDb;
  const durationMs = segments.active ? (segments.elapsed - segments.turnStart) * 1000 / segments.rate : 0;
  postMessage({ phase, levelDb, durationMs });
}

onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch(error => {
    postMessage({ error: String(error) });
    self.close();
  });
};
