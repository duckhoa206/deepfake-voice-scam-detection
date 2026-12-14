export const audioSampleRate = 16000;
export const maxAudioSeconds = 30;

export async function encodeAudioWav(file, sampleRate = audioSampleRate, normalize = false) {
  let decoded;
  try {
    const decoder = new OfflineAudioContext(1, 1, sampleRate);
    decoded = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("audio_decode_error");
  }
  if (decoded.length > maxAudioSeconds * sampleRate) throw new Error("clip_too_long");
  if (!decoded.length) throw new Error("audio_decode_error");

  let samples;
  if (decoded.numberOfChannels === 1) {
    samples = decoded.getChannelData(0);
  } else {
    const mixer = new OfflineAudioContext(1, decoded.length, sampleRate);
    const source = mixer.createBufferSource();
    source.buffer = decoded;
    source.connect(mixer.destination);
    source.start();
    samples = (await mixer.startRendering()).getChannelData(0);
  }

  return encodePcmWav(samples, sampleRate, normalize);
}

export async function encodeMicrophoneWav(samples, sourceRate, sampleRate = audioSampleRate) {
  if (sourceRate !== sampleRate) {
    const mixer = new OfflineAudioContext(1, Math.ceil(samples.length * sampleRate / sourceRate), sampleRate);
    const input = mixer.createBuffer(1, samples.length, sourceRate);
    input.copyToChannel(samples, 0);
    const source = mixer.createBufferSource();
    source.buffer = input;
    source.connect(mixer.destination);
    source.start();
    samples = (await mixer.startRendering()).getChannelData(0);
  }
  return encodePcmWav(samples, sampleRate, true);
}

function microphoneGain(samples, sampleRate) {
  const window = Math.round(sampleRate * 0.02);
  let peak = 0;
  let speechEnergy = 0;
  let speechSamples = 0;
  for (let start = 0; start < samples.length; start += window) {
    const end = Math.min(start + window, samples.length);
    let energy = 0;
    for (let i = start; i < end; i++) {
      peak = Math.max(peak, Math.abs(samples[i]));
      energy += samples[i] ** 2;
    }
    // Leave background noise and pre-roll silence out of the RMS estimate.
    if (energy / (end - start) >= 0.003 ** 2) {
      speechEnergy += energy;
      speechSamples += end - start;
    }
  }
  if (!speechSamples) return 1;
  const rms = Math.sqrt(speechEnergy / speechSamples);
  return Math.max(1, Math.min(2.5, 0.1 / rms, 0.98 / peak));
}

function encodePcmWav(samples, sampleRate, normalize) {
  const gain = normalize ? microphoneGain(samples, sampleRate) : 1;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const header = new DataView(buffer);
  const text = new TextEncoder();
  const bytes = new Uint8Array(buffer);
  bytes.set(text.encode("RIFF"), 0);
  header.setUint32(4, 36 + dataSize, true);
  bytes.set(text.encode("WAVEfmt "), 8);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  bytes.set(text.encode("data"), 36);
  header.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i] * gain));
    header.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }

  // Batch conversion so clips near the limit stay below the JS argument limit.
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(""));
}
