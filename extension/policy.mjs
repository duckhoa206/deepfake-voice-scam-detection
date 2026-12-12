export const production = "https://deepfake-voice-scam-detection.vercel.app";
export const local = "http://127.0.0.1:5173";
export const defaults = { audio: true, video: true, localApi: false };

export const alerts = {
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

export function evaluate(kind, data, sampledAt, scores) {
  const score = data.status === "analyzed"
    ? kind === "image" ? data.score : data.branches?.voice === "ok" ? data.voice_fake_score : null
    : null;
  scores[kind] = { score, sampledAt };
  if (kind === "audio" && data.status === "analyzed" && data.branches?.context === "ok"
    && data.reason_codes?.includes("request_otp")
    && data.evidence?.some(item => item.rule === "request_otp")) {
    return "request_otp";
  }
  if (scores.audio?.score >= 0.7 && scores.image?.score >= 0.7
    && Math.abs(scores.audio.sampledAt - scores.image.sampledAt) <= 8000) return "combined_media";
  return null;
}

export function recent(history, now = Date.now()) {
  return history.filter(event => event.at >= now - 30 * 86400000).slice(0, 100);
}
