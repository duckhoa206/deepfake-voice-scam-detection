import { useEffect, useState } from "react";

export default function MicSignal({ stream, audioContext, progress, receipt }) {
  const [signal, setSignal] = useState(null);

  useEffect(() => {
    if (!stream || !audioContext) return;
    let input;
    let interval;
    let hasSignal = false;
    let quietSince = null;
    try {
      const analyser = audioContext.createAnalyser();
      input = audioContext.createMediaStreamSource(stream);
      input.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      interval = window.setInterval(() => {
        if (audioContext.state !== "running") {
          setSignal(null);
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        const decibels = 20 * Math.log10(Math.max(rms, 1e-6));
        const now = performance.now();
        if (decibels >= (hasSignal ? -62 : -56)) {
          quietSince = null;
          hasSignal = true;
        } else {
          quietSince ??= now;
          if (now - quietSince >= 720) hasSignal = false;
        }
        const level = Math.round(Math.min(100, Math.max(0, (decibels + 65) * 2)));
        setSignal({ level, hasSignal });
      }, 120);
    } catch {
      // Signal monitoring is optional. Recording and server receipts still work.
    }
    return () => {
      window.clearInterval(interval);
      input?.disconnect();
    };
  }, [stream, audioContext]);

  const signalLabel = signal === null ? "Đang chờ tín hiệu mic"
    : signal.hasSignal ? "Mic đang nhận âm thanh" : "Chưa thấy tín hiệu rõ";

  return (
    <div className="mic-signal">
      <div className="mic-signal-heading">
        <strong>Tín hiệu mic</strong><span>{signalLabel}</span>
      </div>
      <meter min={0} max={100} value={signal?.level ?? 0} aria-label="Mức tín hiệu mic" />
      <p role="status">{progress}</p>
      {receipt && <p role="status" className="mic-receipt">{receipt}</p>}
    </div>
  );
}
