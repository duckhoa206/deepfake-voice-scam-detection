class MeetAudio extends AudioWorkletProcessor {
  window = new Float32Array(sampleRate * 4);
  offset = 0;

  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let index = 0; index < channels[0].length; index++) {
      let value = 0;
      for (const channel of channels) value += channel[index];
      this.window[this.offset++] = value / channels.length;
      if (this.offset === this.window.length) {
        this.port.postMessage(this.window);
        this.window.copyWithin(0, sampleRate * 3);
        this.offset = sampleRate;
      }
    }
    return true;
  }
}

registerProcessor("meet-audio", MeetAudio);
