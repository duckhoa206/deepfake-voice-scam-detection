import { useEffect, useState } from "react";
import "./meet-dashboard.css";

const explanations = {
  test: ["Thông báo thử", ""],
  scam_intent: ["Lời nói có dấu hiệu lừa đảo", "Tạm dừng giao dịch và xác minh qua số điện thoại đã lưu."],
  synthetic_voice: ["Giọng nói có dấu hiệu tổng hợp", "Gọi lại qua số đã lưu để xác minh người đang nói."],
  request_otp: ["Có yêu cầu đọc mã OTP", "Giữ kín mã và gọi lại theo số đã lưu."],
  combined_media: ["Hình ảnh và giọng nói có dấu hiệu bất thường", "Xác minh trước khi chuyển tiền."],
};
const date = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" });

const phases = {
  off: "Đã tắt",
  ended: "Luồng thu đã ngắt. Bật lại bảo vệ để thu tiếp",
  waiting: "Đang thu tiếng từ tab Meet",
  select: "Chưa chọn ô video hoặc cần chọn lại",
  sending: "Đang gửi mẫu, chờ máy chủ",
  analyzed: "Máy chủ đã phân tích",
  insufficient_quality: "Mẫu chưa đủ chất lượng",
  model_unavailable: "Mô hình trên máy chủ chưa sẵn sàng",
  busy: "Máy chủ đang bận",
  error: "Không phân tích được mẫu",
};

const branchLabels = {
  ok: "Đã xử lý",
  insufficient_quality: "Chưa đủ tiếng nói rõ",
  model_unavailable: "Mô hình chưa sẵn sàng",
};

const extensionKey = "ai-scam-extension";

function extensionId() {
  const candidates = [
    document.documentElement.dataset.aiScamExtension,
    new URLSearchParams(location.search).get("extension"),
    localStorage.getItem(extensionKey),
    sessionStorage.getItem(extensionKey),
  ];
  return candidates.find(value => /^[a-p]{32}$/.test(value ?? ""));
}

export default function MeetDashboard() {
  const [id, setId] = useState(extensionId);
  const [settings, setSettings] = useState();
  const [history, setHistory] = useState([]);
  const [call, setCall] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const connected = Boolean(settings);

  async function request(action, fields) {
    if (!id || !globalThis.chrome?.runtime?.sendMessage) throw new Error("Hãy mở trang quản lý từ tiện ích trong Chrome.");
    const result = await chrome.runtime.sendMessage(id, { app: "ai-scam", action, ...fields });
    if (!result?.ok) throw new Error(result?.error || "Không kết nối được với tiện ích.");
    return result;
  }

  async function refresh() {
    const result = await request("read");
    setSettings(result.settings);
    setHistory(result.history);
  }

  useEffect(() => {
    function discover() {
      setId(extensionId());
    }
    window.addEventListener("ai-scam-extension-ready", discover);
    window.addEventListener("storage", discover);
    discover();
    return () => {
      window.removeEventListener("ai-scam-extension-ready", discover);
      window.removeEventListener("storage", discover);
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = await request("read");
        if (!active) return;
        localStorage.setItem(extensionKey, id);
        setSettings(result.settings);
        setHistory(result.history);
        setStatus("");
      } catch {
        if (!active) return;
        setSettings(undefined);
        setStatus("Hãy cài hoặc tải lại tiện ích AI-Scam trong Chrome.");
      }
    }
    void read();
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.removeEventListener("focus", read);
    };
  }, [id]);

  useEffect(() => {
    if (!id || !connected) return;
    let active = true;
    let timer;
    async function poll() {
      try {
        if (document.visibilityState === "hidden") return;
        const result = await request("callStatus");
        if (active) {
          setCall(result.call);
          if (result.history) setHistory(result.history);
        }
      } catch {
        if (active) setCall(null);
      } finally {
        if (active) timer = setTimeout(poll, 2000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, connected]);

  async function perform(action, fields, success) {
    setBusy(true);
    try {
      const result = await request(action, fields);
      await refresh();
      setStatus(action === "test" && !result.recorded ? "Tải lại tiện ích để ghi thông báo thử vào lịch sử." : success);
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="meet-dashboard" aria-labelledby="meet-title">
      <header>
        <h1 id="meet-title">Bảo vệ cuộc gọi Meet</h1>
        <p className="meet-feedback" role="status">{status}</p>
      </header>
      {settings ? (
        <div className="meet-grid">
          <section className="meet-panel">
            <h2>Cài đặt</h2>
            {call && <p className="meet-muted">Áp dụng từ phiên tiếp theo.</p>}
            <fieldset disabled={busy}>
              <legend>Nguồn phân tích</legend>
              {[
                ["audio", "Tiếng từ tab Meet"],
                ["video", "Ô video đã chọn"],
              ].map(([key, label]) => (
                <label key={key}>
                  <input type="checkbox" checked={settings[key]} onChange={event => perform(
                    "settings", { settings: { ...settings, [key]: event.target.checked } }, "Đã lưu cài đặt."
                  )} /> {label}
                </label>
              ))}
            </fieldset>
            <label>
              <input type="checkbox" checked={Boolean(settings.enhanceContext)} disabled={busy || !settings.audio}
                onChange={event => perform(
                  "settings", { settings: { ...settings, enhanceContext: event.target.checked } }, "Đã lưu cài đặt."
                )} />
              Lọc nhiễu lời nói (HarmoChrono)
            </label>
            <label>
              Máy chủ
              <select value={settings.localApi ? "local" : "production"} disabled={busy} onChange={event => {
                void perform("settings", { settings: { ...settings, localApi: event.target.value === "local" } }, "Đã lưu cài đặt.");
              }}>
                <option value="local">Local</option>
                <option value="production">Vercel</option>
              </select>
            </label>
          </section>
          <section className="meet-panel">
            <h2>Cuộc gọi</h2>
            {call ? (
              <>
                <p className="meet-muted">Đang bảo vệ · {call.localApi ? "Local" : "Vercel"}</p>
                <ul className="meet-channels">
                  {[["audio", "Âm thanh"], ["image", "Hình ảnh"]].map(([kind, label]) => {
                    const channel = call.channels[kind];
                    const showError = channel.phase === "error" && channel.httpStatus;
                    return (
                      <li key={kind}>
                        <strong>{label}</strong>
                        <span>
                          {channel.phase === "analyzed" ? `Đã phân tích ${channel.analyzed} mẫu` : phases[channel.phase]}
                          {showError ? ` (HTTP ${channel.httpStatus})` : ""}
                        </span>
                        {kind === "audio" && channel.context === "model_unavailable" &&
                          <p className="meet-warning">Chưa sẵn sàng phân tích lời nói.</p>}
                        {kind === "audio" && channel.voice === "model_unavailable" &&
                          <p className="meet-warning">Chưa sẵn sàng phát hiện giọng giả.</p>}
                        {kind === "audio" && channel.phase !== "off" && (
                          <details className="meet-diagnostics">
                            <summary>Chi tiết âm thanh</summary>
                            {channel.captured == null && channel.analyzed > 0 ? (
                              <p>Tải lại tiện ích trong Chrome và bắt đầu phiên mới để xem số liệu thu tiếng.</p>
                            ) : (
                              <p>Thu {channel.captured ?? 0} · Gửi {channel.sent ?? 0} · Phản hồi {channel.received ?? 0} · Bỏ qua {channel.dropped ?? 0}</p>
                            )}
                            <p>Nội dung · {branchLabels[channel.context] ?? "Chưa có kết quả"}</p>
                            <p>Giọng giả · {branchLabels[channel.voice] ?? "Chưa có kết quả"}</p>
                            {channel.enhanceContext && <p>Lọc nhiễu · {{
                              harmochrono: "Đã lọc cho nhánh lời nói", original: "Máy chủ dùng tiếng gốc",
                            }[channel.contextAudio] ?? "Chưa có phản hồi"}</p>}
                            {channel.segments?.length > 0 && (
                              <ol className="meet-events" aria-label="Kết quả từng đoạn âm thanh">
                                {channel.segments.map(entry => (
                                  <li key={entry.segment}>
                                    <strong>Đoạn {entry.segment} · {phases[entry.phase]}</strong>
                                    {Number.isFinite(entry.voiceScore) && <p>Điểm giọng giả {entry.voiceScore.toFixed(2)}</p>}
                                    {Number.isFinite(entry.contextScore) && <p>Điểm nội dung {entry.contextScore.toFixed(2)}</p>}
                                    {Number.isFinite(entry.processingMs) && <small>Phản hồi {entry.processingMs} ms</small>}
                                  </li>
                                ))}
                              </ol>
                            )}
                          </details>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : <p className="meet-muted">Chưa bật bảo vệ.</p>}
          </section>
          <section className="meet-panel meet-history">
            <div className="meet-history-heading">
              <h2>Lịch sử cảnh báo</h2>
              <div className="meet-actions">
                <button type="button" disabled={busy} onClick={() => perform("test", {}, "Đã thêm thông báo thử vào lịch sử.")}>Thử thông báo</button>
                {history.length > 0 && <button type="button" disabled={busy} onClick={() => {
                  if (window.confirm("Xóa toàn bộ lịch sử cảnh báo trên trình duyệt này?")) {
                    void perform("clear", {}, "Đã xóa lịch sử.");
                  }
                }}>Xóa lịch sử</button>}
              </div>
            </div>
            {history.length ? (
              <ul className="meet-events">
                {history.map((event, index) => {
                  const [title, detail] = explanations[event.type] ?? [event.type, ""];
                  return (
                    <li key={`${event.at}-${index}`}>
                      <strong>{title}</strong>
                      {detail && <p>{detail}</p>}
                      <time dateTime={new Date(event.at).toISOString()}>{date.format(event.at)}</time>

                      {event.displayedAt && event.sampledAt && (
                        <small title="Từ lúc thu xong đoạn đến lúc hiện cảnh báo"> · {((event.displayedAt - event.sampledAt) / 1000).toFixed(1)} giây</small>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="meet-muted">Chưa có cảnh báo.</p>}
          </section>
        </div>
      ) : (
        <section className="meet-panel">
          <h2>Kết nối tiện ích</h2>
          <ol>
            <li>Mở <code>chrome://extensions</code> và bật chế độ nhà phát triển.</li>
            <li>Chọn <strong>Tải tiện ích đã giải nén</strong> và mở thư mục <code>extension/</code> của dự án.</li>
            <li>Tải lại trang này trong cùng hồ sơ Chrome sau khi cài tiện ích.</li>
          </ol>
        </section>
      )}
    </section>
  );
}
