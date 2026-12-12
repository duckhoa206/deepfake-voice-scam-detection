import { useEffect, useState } from "react";
import { hasMicrophoneSignal, micSilenceMs } from "./liveAudio";

export default function MicSignal({ readLevel, progress, receipt }) {
  const [signal, setSignal] = useState(null);

  useEffect(() => {
    if (!readLevel) return;
    let hasSignal = false;
    let quietSince = null;
    const interval = window.setInterval(() => {
      const decibels = readLevel();
      if (decibels === null) {
        quietSince = null;
        hasSignal = false;
        setSignal(null);
        return;
      }
      const now = performance.now();
      if (hasMicrophoneSignal(decibels, hasSignal)) {
        quietSince = null;
        hasSignal = true;
      } else {
        quietSince ??= now;
        if (now - quietSince >= micSilenceMs) hasSignal = false;
      }
      const level = Math.round(Math.min(100, Math.max(0, (decibels + 65) * 2)));
      setSignal({ level, hasSignal });
    }, 120);
    return () => window.clearInterval(interval);
  }, [readLevel]);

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
