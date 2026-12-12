export async function wavBase64(samples, rate, outputRate) {
  const context = new OfflineAudioContext(1, Math.round(samples.length * outputRate / rate), outputRate);
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, samples.length, rate);
  source.buffer.copyToChannel(samples, 0);
  source.connect(context.destination);
  source.start();
  const pcm = (await context.startRendering()).getChannelData(0);
  const wav = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(wav);
  const bytes = new Uint8Array(wav);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WAVEfmt "), 8);
  bytes.set(new TextEncoder().encode("data"), 36);
  view.setUint32(4, wav.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outputRate, true);
  view.setUint32(28, outputRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((sample, index) => {
    const amplitude = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, amplitude * (amplitude < 0 ? 32768 : 32767), true);
  });
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
