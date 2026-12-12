export const micStartDb = -38;
export const micHoldDb = -48;

// Keep original-rate PCM for the backend. Only the Silero input is resampled.
export class Segmenter {
  constructor(rate, closeMic) {
    this.rate = rate;
    this.closeMic = closeMic;
    this.buffer = new Float32Array(rate * 10);
    this.preRoll = new Float32Array(Math.round(rate / 4));
    this.used = this.history = this.quiet = this.elapsed = 0;
  }

  remember(frame) {
    const keep = Math.min(frame.length, this.preRoll.length);
    this.preRoll.copyWithin(0, keep);
    this.preRoll.set(frame.subarray(frame.length - keep), this.preRoll.length - keep);
    this.history = Math.min(this.preRoll.length, this.history + keep);
  }

  push(frame, probability, rms, emit) {
    const active = this.used > 0;
    const level = active ? micHoldDb : micStartDb;
    const threshold = active ? 0.35 : this.closeMic ? 0.65 : 0.50;
    const speech = probability >= threshold && (!this.closeMic || rms >= 10 ** (level / 20));
    if (!active && !speech) {
      if (this.candidate) this.remember(this.candidate);
      this.candidate = null;
      this.remember(frame);
      this.elapsed += frame.length;
      return;
    }
    if (!active && this.closeMic && !this.candidate) {
      this.candidate = frame;
      this.elapsed += frame.length;
      return;
    }
    if (!active && this.history) {
      this.buffer.set(this.preRoll.subarray(this.preRoll.length - this.history));
      this.used = this.history;
      this.history = 0;
    }
    if (this.candidate) {
      this.buffer.set(this.candidate, this.used);
      this.used += this.candidate.length;
      this.candidate = null;
    }
    let offset = 0;
    while (offset < frame.length) {
      const length = Math.min(frame.length - offset, this.buffer.length - this.used,
        speech ? Infinity : this.rate - this.quiet);
      this.buffer.set(frame.subarray(offset, offset + length), this.used);
      this.used += length;
      this.elapsed += length;
      offset += length;
      this.quiet = speech ? 0 : this.quiet + length;
      if (this.used === this.buffer.length || this.quiet === this.rate) {
        emit(this.buffer.slice(0, this.used), this.elapsed * 1000 / this.rate);
        this.used = this.quiet = 0;
        if (!speech) {
          this.elapsed += frame.length - offset;
          break;
        }
      }
    }
  }
}
