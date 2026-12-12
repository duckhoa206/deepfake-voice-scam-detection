const captureLabels = {
  unavailable: "Chưa nhận được tín hiệu mic",
  listening: "Đang nghe",
  recording: "Đang thu giọng",
  pause: "Chờ bạn nói tiếp",
};

export default function MicSignal({ capture }) {
  const level = Math.min(100, Math.max(0, ((capture.levelDb ?? 0) - 3) * 4));
  const seconds = Math.floor((capture.durationMs ?? 0) / 1000);
  return (
    <div className="mic-signal">
      <div className="mic-signal-heading">
        <strong role="status">{captureLabels[capture.phase]}</strong>
        {(capture.phase === "recording" || capture.phase === "pause") &&
          <span aria-label="Thời lượng lượt nói">{seconds} giây</span>}
      </div>
      <meter min={0} max={100} value={level} aria-label="Mức tín hiệu trên nền ồn" />
    </div>
  );
}
