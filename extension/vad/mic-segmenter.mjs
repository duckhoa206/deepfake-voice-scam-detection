// Thresholds apply to capture decisions. The submitted PCM keeps its original samples.
export class MicSegmenter {
  constructor(rate) {
    this.rate = rate;
    this.frameSize = Math.round(rate * 0.096);
    this.buffer = new Float32Array(rate * 20 + this.frameSize);
    this.preRoll = Math.round(rate * 0.25);
    this.noise = [];
    this.recent = [];
    this.history = [];
    this.noiseDb = -50;
    this.active = false;
    this.used = this.quiet = this.elapsed = this.voiced = this.turn = this.part = 0;
  }

  push(frame, probability, rms, emit) {
    const db = 20 * Math.log10(Math.max(rms, 1e-6));
    const start = this.elapsed;
    this.elapsed += frame.length;
    if (!this.active) {
      this.noise = this.noise.filter(sample => sample.at > this.elapsed - this.rate * 5);
      if (probability < 0.35) this.noise.push({ at: this.elapsed, db });
      const levels = this.noise.map(sample => sample.db).sort((a, b) => a - b);
      this.noiseDb = levels[Math.floor(levels.length / 2)] ?? -50;

      const strong = probability >= 0.65 && db >= this.noiseDb + 8;
      this.recent.push({ start, length: frame.length, strong });
      if (this.recent.length > 3) this.recent.shift();
      this.history.push({ start, frame });
      while (this.history[0].start + this.history[0].frame.length <= start - 2 * this.frameSize - this.preRoll) {
        this.history.shift();
      }
      const candidates = this.recent.filter(sample => sample.strong);
      if (candidates.length < 2) return;

      this.active = true;
      this.turn++;
      this.turnStart = candidates[0].start;
      this.part = 1;
      this.voiced = candidates.reduce((total, sample) => total + sample.length, 0);
      const from = candidates[0].start - this.preRoll;
      for (const previous of this.history) {
        const samples = previous.frame.subarray(Math.max(0, from - previous.start));
        this.buffer.set(samples, this.used);
        this.used += samples.length;
      }
      this.quiet = strong ? 0 : frame.length;
      this.history = [];
      this.recent = [];
      return;
    }

    const speech = probability >= 0.35 && db >= this.noiseDb + 3;
    this.buffer.set(frame, this.used);
    this.used += frame.length;
    this.voiced += speech ? frame.length : 0;
    this.quiet = speech ? 0 : this.quiet + frame.length;

    const ended = this.quiet >= this.rate * 1.2;
    const atLimit = this.used >= this.rate * 20;
    const atPause = this.used >= this.rate * 12 && this.quiet >= this.rate * 0.4;
    if (!ended && !atLimit && !atPause) return;
    const limit = Math.min(this.used, this.rate * 20);
    const overflow = this.used - limit;
    const voicedOverflow = speech ? overflow : 0;
    if (this.voiced - voicedOverflow >= this.rate * 0.6 || (this.part > 1 && this.voiced > voicedOverflow)) {
      emit(this.buffer.slice(0, limit), (this.elapsed - overflow) * 1000 / this.rate,
        { turn: this.turn, part: this.part });
      this.part++;
    }
    if (ended) {
      this.active = false;
      this.used = this.quiet = this.voiced = 0;
      return;
    }

    // Preserve samples across a forced cut. A cut at a pause needs no overlap.
    const carryFrom = atLimit ? limit - Math.round(this.rate * 0.5) : limit;
    this.buffer.copyWithin(0, carryFrom, this.used);
    this.used -= carryFrom;
    this.voiced = voicedOverflow;
  }
}
