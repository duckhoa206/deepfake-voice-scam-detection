class MicCaptureProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    const { preRollMs, silenceMs, maxSegmentMs, onsetDb, activeDb } = processorOptions;
    this.preRoll = new Float32Array(Math.round(sampleRate * preRollMs / 1000));
    this.segment = new Float32Array(Math.round(sampleRate * maxSegmentMs / 1000));
    this.silenceLimit = Math.round(sampleRate * silenceMs / 1000);
    this.onsetPower = 10 ** (onsetDb / 10);
    this.activePower = 10 ** (activeDb / 10);
    this.ringOffset = 0;
    this.ringLength = 0;
    this.segmentLength = 0;
    this.quietSamples = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples?.length) return true;
    let power = 0;
    for (const sample of samples) power += sample * sample;
    const speaking = power / samples.length >= (this.segmentLength ? this.activePower : this.onsetPower);
    if (!this.segmentLength) {
      if (!speaking) {
        for (const sample of samples) {
          this.preRoll[this.ringOffset] = sample;
          this.ringOffset = (this.ringOffset + 1) % this.preRoll.length;
        }
        this.ringLength = Math.min(this.preRoll.length, this.ringLength + samples.length);
        return true;
      }
      const start = (this.ringOffset - this.ringLength + this.preRoll.length) % this.preRoll.length;
      const tail = this.preRoll.subarray(start, start + this.ringLength);
      this.segment.set(tail);
      this.segment.set(this.preRoll.subarray(0, this.ringLength - tail.length), tail.length);
      this.segmentLength = this.ringLength;
      this.ringLength = this.ringOffset = 0;
    }

    this.quietSamples = speaking ? 0 : this.quietSamples + samples.length;
    const count = Math.min(samples.length, this.segment.length - this.segmentLength);
    this.segment.set(samples.subarray(0, count), this.segmentLength);
    this.segmentLength += count;
    if (this.quietSamples >= this.silenceLimit || this.segmentLength === this.segment.length) {
      const segment = this.segment.slice(0, this.segmentLength);
      this.port.postMessage(segment, [segment.buffer]);
      this.segmentLength = this.quietSamples = 0;
      // A duration cut can fall inside a render block. Carry the remainder forward.
      if (count < samples.length) {
        const remainder = samples.subarray(count);
        this.preRoll.set(remainder);
        this.ringLength = this.ringOffset = remainder.length;
      }
    }
    return true;
  }
}

registerProcessor("mic-capture", MicCaptureProcessor);
