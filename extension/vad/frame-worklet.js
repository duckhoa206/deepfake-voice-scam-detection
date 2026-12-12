class SpeechFrames extends AudioWorkletProcessor {
  frame = new Float32Array(Math.round(sampleRate * 0.096));
  used = 0;
  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i];
      this.frame[this.used++] = mono / channels.length;
      if (this.used === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(this.used);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("speech-frames", SpeechFrames);
