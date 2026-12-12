export async function startSpeechCapture({ base, context, stream, closeMic, signal, onData, onError }) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("speech-worker.js", base));
  let source, node;
  let ready, failed;
  const initialized = new Promise((resolve, reject) => { ready = resolve; failed = reject; });
  function stop() {
    worker.terminate();
    source?.disconnect();
    node?.disconnect();
    node?.port.close();
    failed(signal.reason ?? new Error("Speech capture stopped"));
    signal.removeEventListener("abort", stop);
  }
  function fail(error) {
    failed(error);
    stop();
    onError(error);
  }
  signal.addEventListener("abort", stop, { once: true });
  worker.onerror = event => fail(new Error(event.message));
  worker.onmessage = ({ data }) => {
    if (signal.aborted) return;
    if (data.error) fail(new Error(data.error));
    else if (data.ready) ready();
    else onData(data);
  };
  try {
    worker.postMessage({ rate: context.sampleRate, closeMic });
    await Promise.all([initialized, context.audioWorklet.addModule(new URL("frame-worklet.js", base))]);
    signal.throwIfAborted();
    node = new AudioWorkletNode(context, "speech-frames", {numberOfOutputs: 0});
    node.port.onmessage = ({ data }) => worker.postMessage(data, [data.buffer]);
    source = context.createMediaStreamSource(stream);
    source.connect(node);
  } catch (error) {
    stop();
    throw error;
  }
}
