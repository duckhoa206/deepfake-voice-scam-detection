// Match the Realtime microphone timing and signal thresholds in frontend/src/liveAudio.js.
const quietMs = 1400;
const maxSegmentMs = 10000;
const levelWindowMs = 40;
const startRms = 10 ** (-56 / 20);
const continueRms = 10 ** (-62 / 20);
const meterWindows = 6;

class MeetAudio extends AudioWorkletProcessor {
  window = new Float32Array(Math.round(sampleRate * maxSegmentMs / 1000));
  levelFrames = Math.round(sampleRate * levelWindowMs / 1000);
  quietLimit = Math.round(sampleRate * quietMs / 1000);
  frames = 0;
  length = 0;
  quiet = 0;
  measured = 0;
  energy = 0;
  heardSound = false;
  meterCount = 0;
  meterPeak = 0;
  meterAudible = false;

  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let index = 0; index < channels[0].length; index++) {
      let value = 0;
      for (const channel of channels) value += channel[index];
      const mono = value / channels.length;
      this.window[this.length++] = mono;
      this.frames++;
      this.energy += mono * mono;
      this.measured++;
      if (this.measured === this.levelFrames || this.length === this.window.length) this.checkLevel();
    }
    return true;
  }

  checkLevel() {
    const rms = Math.sqrt(this.energy / this.measured);
    const audible = rms >= (this.heardSound ? continueRms : startRms);
    this.meterPeak = Math.max(this.meterPeak, rms);
    this.meterAudible ||= audible;
    if (++this.meterCount >= meterWindows) {
      this.port.postMessage({ rms: this.meterPeak, audible: this.meterAudible });
      this.meterCount = this.meterPeak = 0;
      this.meterAudible = false;
    }

    if (audible) {
      this.heardSound = true;
      this.quiet = 0;
    } else if (this.heardSound) {
      this.quiet += this.measured;
    } else {
      this.length = 0;
    }

    if (this.heardSound && (this.quiet >= this.quietLimit || this.length === this.window.length)) {
      const samples = this.window.slice(0, this.length);
      this.port.postMessage({ samples, endMs: this.frames * 1000 / sampleRate }, [samples.buffer]);
      this.length = this.quiet = 0;
      this.heardSound = false;
    }
    this.measured = this.energy = 0;
  }
}

registerProcessor("meet-audio", MeetAudio);
