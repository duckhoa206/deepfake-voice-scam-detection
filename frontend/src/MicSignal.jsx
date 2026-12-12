import { useEffect, useState } from "react";

import { micQualificationSeconds } from "../../extension/vad/segmenter.mjs";

const captureLabels = {
  unavailable: "Chưa nhận được tín hiệu mic",
  listening: "Đang nghe",
  recording: "Đang thu giọng",
  qualified: `Đã đủ ${micQualificationSeconds} giây`,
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

  const seconds = (Math.floor((capture.durationMs ?? 0) / 100) / 10).toLocaleString("vi-VN");
  return (
    <div className="mic-signal">
      <div className="mic-signal-heading">
        <strong role="status">{captureLabels[capture.phase]}</strong>
        {capture.phase === "recording" && <span aria-label="Thời lượng đoạn thu">
          {seconds}/{micQualificationSeconds} giây
        </span>}
      </div>
      <meter min={0} max={100} value={level} aria-label="Mức tín hiệu mic" />
    </div>
  );
}
