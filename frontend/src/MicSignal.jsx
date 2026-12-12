import { useEffect, useState } from "react";

export default function MicSignal({ stream, progress, receipt }) {
  const [level, setLevel] = useState(null);

  useEffect(() => {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!stream || !Context) return;
    let context;
    let input;
    let interval;
    try {
      context = new Context();
      const analyser = context.createAnalyser();
      input = context.createMediaStreamSource(stream);
      input.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      context.resume().catch(() => {});
      interval = window.setInterval(() => {
        if (context.state !== "running") return;
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        const decibels = 20 * Math.log10(Math.max(rms, 1e-6));
        setLevel(Math.round(Math.min(100, Math.max(0, (decibels + 55) * 2.5))));
      }, 120);
    } catch {
      // Signal monitoring is optional. Recording and server receipts still work.
    }
    return () => {
      window.clearInterval(interval);
      input?.disconnect();
      context?.close().catch(() => {});
    };
  }, [stream]);

  const signalLabel = level === null ? "Đang chờ tín hiệu mic"
    : level > 10 ? "Mic đang nhận âm thanh" : "Chưa thấy tín hiệu rõ";

  return (
    <div className="mic-signal">
      <div className="mic-signal-heading">
        <strong>Tín hiệu mic</strong><span>{signalLabel}</span>
      </div>
      <meter min={0} max={100} value={level ?? 0} aria-label="Mức tín hiệu mic" />
      <p role="status">{progress}</p>
      {receipt && <p role="status" className="mic-receipt">{receipt}</p>}
    </div>
  );
}
