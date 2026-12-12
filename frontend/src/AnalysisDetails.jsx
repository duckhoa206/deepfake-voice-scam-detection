import "./analysis-details.css";

const percent = new Intl.NumberFormat("vi-VN", { style: "percent", maximumFractionDigits: 1 });
const seconds = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const reasonLabels = {
  request_otp: "Yêu cầu cung cấp mã OTP",
  request_transfer: "Yêu cầu chuyển tiền",
};
const branchLabels = {
  ok: "Đã phân tích",
  absent: "Không có dữ liệu",
  insufficient_quality: "Dữ liệu chưa đủ rõ",
  unavailable: "Chưa sẵn sàng",
  model_unavailable: "Chưa sẵn sàng",
  error: "Lỗi phân tích",
};

export function describeReason(code) {
  return Object.hasOwn(reasonLabels, code) ? reasonLabels[code] : code;
}

export default function AnalysisDetails({ result }) {
  const scores = [
    ["Rủi ro tổng hợp", result.score],
    ["Nghi vấn giả mạo khuôn mặt", result.face_fake_score, result.branches?.face],
    ["Nghi vấn giả mạo giọng nói", result.voice_fake_score, result.branches?.voice],
    ["Dấu hiệu lừa đảo trong nội dung", result.scam_intent_score, result.branches?.context],
  ];
  const reasons = Array.isArray(result.reason_codes)
    ? [...new Set(result.reason_codes.filter(code => typeof code === "string" && code))]
    : [];
  const evidence = Array.isArray(result.evidence)
    ? result.evidence.filter(item => typeof item?.rule === "string" &&
      Number.isFinite(item.start_s) && Number.isFinite(item.end_s) && item.start_s >= 0 && item.end_s >= item.start_s)
    : [];

  return (
    <div className="analysis-details">
      <dl>
        {scores.map(([label, score, branch]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {Number.isFinite(score) && score >= 0 && score <= 1 ? percent.format(score) : "Chưa có điểm"}
              {Object.hasOwn(branchLabels, branch) && <span>{branchLabels[branch]}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {reasons.length > 0 && <>
        <h3>Dấu hiệu ghi nhận</h3>
        <ul>{reasons.map(code => <li key={code}>{describeReason(code)}</li>)}</ul>
      </>}
      {evidence.length > 0 && <>
        <h3>Bằng chứng theo thời gian</h3>
        <ul>
          {evidence.map(({ rule, start_s, end_s }, index) => (
            <li key={`${rule}-${start_s}-${end_s}-${index}`}>
              {describeReason(rule)} ({seconds.format(start_s)}–{seconds.format(end_s)} giây)
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}
