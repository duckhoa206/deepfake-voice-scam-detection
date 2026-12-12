export const micQualificationSeconds = 5;
const micStartDb = -38;
const micHoldDb = -48;

// Keep original-rate PCM for the backend. Only the Silero input is resampled.
export class Segmenter {
  constructor(rate, closeMic) {
    this.rate = rate;
    this.closeMic = closeMic;
    this.buffer = new Float32Array(rate * 10);
    this.preRoll = new Float32Array(Math.round(rate / 4));
    this.voiced = 0;
    this.used = this.history = this.quiet = this.elapsed = 0;
  }

  remember(frame) {
    const keep = Math.min(frame.length, this.preRoll.length);
    this.preRoll.copyWithin(0, keep);
    this.preRoll.set(frame.subarray(frame.length - keep), this.preRoll.length - keep);
    this.history = Math.min(this.preRoll.length, this.history + keep);
  }

  get qualified() {
    return this.closeMic && this.voiced >= this.rate * micQualificationSeconds;
  }

  push(frame, probability, rms, emit) {
    const meetThreshold = this.used ? 0.35 : 0.50;
    let offset = 0;
    while (offset < frame.length) {
      const holding = this.closeMic ? this.qualified : this.used > 0;
      const level = holding ? micHoldDb : micStartDb;
      const threshold = this.closeMic ? (holding ? 0.35 : 0.65) : meetThreshold;
      const speech = probability >= threshold && (!this.closeMic || rms >= 10 ** (level / 20));
      if (!holding && !speech) {
        this.used = this.voiced = 0;
        this.remember(frame.subarray(offset));
        this.elapsed += frame.length - offset;
        return;
      }
      if (!this.used && this.history) {
        this.buffer.set(this.preRoll.subarray(this.preRoll.length - this.history));
        this.used = this.history;
        this.history = 0;
      }
      const length = Math.min(frame.length - offset, this.buffer.length - this.used,
        speech ? Infinity : this.rate - this.quiet);
      this.buffer.set(frame.subarray(offset, offset + length), this.used);
      this.used += length;
      this.elapsed += length;
      offset += length;
      if (this.closeMic && speech && !holding) this.voiced += length;
      this.quiet = speech ? 0 : this.quiet + length;
      if (this.used === this.buffer.length || this.quiet === this.rate) {
        if (!this.closeMic || this.qualified) emit(this.buffer.slice(0, this.used), this.elapsed * 1000 / this.rate);
        this.used = this.quiet = this.voiced = 0;
        if (!speech) {
          this.elapsed += frame.length - offset;
          break;
        }
      }
    }
  }
}
