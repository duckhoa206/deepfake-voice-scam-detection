export const production = "https://deepfake-voice-scam-detection.vercel.app";
export const local = "http://127.0.0.1:5173";
export const defaults = { audio: true, video: true, localApi: true, enhanceContext: false };

export const voiceAlertThreshold = 0.7;
const contextRules = new Set([
  "request_otp", "request_transfer", "impersonate_authority", "pressure_account",
  "request_fee", "emergency_pressure", "demand_secrecy",
]);

export const alerts = {
  scam_intent: {
    title: "Lời nói có dấu hiệu lừa đảo",
    message: "Tạm dừng giao dịch và xác minh qua số điện thoại đã lưu.",
  },
  synthetic_voice: {
    title: "Giọng nói có dấu hiệu tổng hợp",
    message: "Gọi lại qua số đã lưu để xác minh người đang nói.",
  },
  request_otp: {
    title: "Có yêu cầu đọc mã OTP",
    message: "Hãy giữ kín mã và gọi lại theo số đã lưu.",
  },
  combined_media: {
    title: "Hình ảnh và giọng nói có dấu hiệu bất thường",
    message: "Hãy xác minh trước khi chuyển tiền.",
  },
};

export function meetRoom(url) {
  try {
    const { origin, pathname } = new URL(url);
    return origin === "https://meet.google.com" && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(pathname)
      ? pathname.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

export function dashboardOrigin(tabUrl, localApi = defaults.localApi) {
  if (tabUrl === local || tabUrl?.startsWith(`${local}/`)) return local;
  return localApi && meetRoom(tabUrl) ? local : production;
}

export function hasScamIntent(data) {
  const rules = data.reason_codes ?? [];
  return data.status === "analyzed" && data.branches?.context === "ok"
    && data.scam_intent_score >= 0.75
    && Boolean(data.evidence?.some(item => contextRules.has(item.rule) && rules.includes(item.rule)));
}

export function evaluate(kind, data, sampledAt, scores) {
  const score = data.status === "analyzed"
    ? kind === "image" ? data.score : data.branches?.voice === "ok" ? (data.voice_signal_score ?? data.voice_fake_score) : null
    : null;
  scores[kind] = { score, sampledAt };
  const detected = [];
  if (kind === "audio" && data.status === "analyzed") {
    if (hasScamIntent(data)) detected.push("scam_intent");
    if (score >= voiceAlertThreshold) detected.push("synthetic_voice");
  }
  if (!detected.includes("synthetic_voice") && scores.audio?.score >= 0.7 && scores.image?.score >= 0.7
      && Math.abs(scores.audio.sampledAt - scores.image.sampledAt) <= 8000) {
    detected.push("combined_media");
  }
  return detected;
}

export function recent(history, now = Date.now()) {
  return history.filter(event => event.at >= now - 30 * 86400000).slice(0, 100);
}
