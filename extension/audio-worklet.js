class MeetAudio extends AudioWorkletProcessor {
  window = new Float32Array(sampleRate * 4);
  offset = 0;
  buffered = 0;
  sinceSample = 0;
  measured = 0;
  energy = 0;
  hasSignal = false;

  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let index = 0; index < channels[0].length; index++) {
      let value = 0;
      for (const channel of channels) value += channel[index];
      const mono = value / channels.length;
      this.window[this.offset] = mono;
      this.offset = (this.offset + 1) % this.window.length;
      this.buffered = Math.min(this.buffered + 1, this.window.length);
      this.sinceSample += 1;
      this.energy += mono * mono;
      if (++this.measured >= sampleRate / 4) {
        const rms = Math.sqrt(this.energy / this.measured);
        this.port.postMessage({ rms });
        if (!this.hasSignal && rms >= 0.003) {
          // Keep the first audible block and leave preceding tab silence out of the window.
          const first = (this.offset - this.measured + this.window.length) % this.window.length;
          const firstBlock = new Float32Array(this.measured);
          const tail = this.window.subarray(first, first + this.measured);
          firstBlock.set(tail);
          firstBlock.set(this.window.subarray(0, this.measured - tail.length), tail.length);
          this.window.set(firstBlock);
          this.offset = this.measured;
          this.hasSignal = true;
          this.buffered = this.measured;
          this.sinceSample = this.measured;
        }
        this.energy = this.measured = 0;
      }
      if (this.hasSignal && this.buffered >= sampleRate * 2.5 && this.sinceSample >= sampleRate * 1.5) {
        const samples = new Float32Array(this.buffered);
        if (this.buffered === this.window.length) {
          samples.set(this.window.subarray(this.offset));
          samples.set(this.window.subarray(0, this.offset), this.window.length - this.offset);
        } else {
          samples.set(this.window.subarray(0, this.buffered));
        }
        this.port.postMessage({ samples }, [samples.buffer]);
        this.sinceSample = 0;
      }
    }
    return true;
  }
}

registerProcessor("meet-audio", MeetAudio);
