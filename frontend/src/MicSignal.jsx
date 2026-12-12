import { useEffect, useState } from "react";

const captureLabels = {
  unavailable: "Chưa nhận được tín hiệu mic",
  listening: "Đang nghe",
  recording: "Đang thu giọng",
  pause: "Chờ bạn nói tiếp…",
};

export default function MicSignal({ readLevel, capture }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!readLevel) return;
    const interval = window.setInterval(() => {
      const decibels = readLevel() ?? -100;
      setLevel(Math.round(Math.min(100, Math.max(0, (decibels + 65) * 2))));
    }, 120);
    return () => window.clearInterval(interval);
  }, [readLevel]);

  const seconds = Math.floor((capture.durationMs ?? 0) / 1000);
  return (
    <div className="mic-signal">
      <div className="mic-signal-heading">
        <strong role="status">{captureLabels[capture.phase]}</strong>
        {capture.phase === "recording" && <span aria-label="Thời lượng đoạn thu">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>}
      </div>
      <meter min={0} max={100} value={level} aria-label="Mức tín hiệu mic" />
    </div>
  );
}
