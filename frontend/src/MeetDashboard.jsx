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

const segmentTime = new Intl.DateTimeFormat("vi-VN", { timeStyle: "medium" });
const segmentPhases = {
  analyzed: "Đã phân tích",
  insufficient_quality: "Tiếng chưa rõ",
  model_unavailable: "Mô hình chưa sẵn sàng",
  busy: "Máy chủ bận",
  error: "Lỗi phân tích",
};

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

function segmentResult(entry) {
  if (entry.context === "model_unavailable") return "Mô hình lời nói chưa sẵn sàng";
  if (entry.context === "insufficient_quality") return "Chưa đủ tiếng nói";
  if (entry.context === "ok") return entry.scamIntent ? "Có dấu hiệu lừa đảo" : "Chưa thấy dấu hiệu";
  return entry.phase === "analyzed" ? "Chưa có kết quả lời nói" : segmentPhases[entry.phase];
}

function elapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
}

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

function MeetCall({ call }) {
  const audio = call?.channels.audio;
  const image = call?.channels.image;
  const segments = audio?.segments ?? [];
  const rms = Date.now() - (audio?.lastInput ?? 0) < 3000 ? audio.rms : 0;
  const audioStatus = audio?.phase === "analyzed"
    ? "Đã nhận kết quả từ máy chủ"
    : phases[audio?.phase];

  return (
    <section className="meet-panel meet-call" aria-labelledby="meet-call-title">
      <div className="meet-panel-heading">
        <h2 id="meet-call-title">Cuộc gọi</h2>
        {call && <span className="meet-server">{call.localApi ? "Local" : "Vercel"}</span>}
      </div>
      {call ? (
        <>
          <dl className="meet-sources">
            <div><dt>Âm thanh</dt><dd>{audioStatus}{audio.phase === "error" && audio.httpStatus ? ` (HTTP ${audio.httpStatus})` : ""}</dd></div>
            <div><dt>Hình ảnh</dt><dd>{phases[image.phase]}</dd></div>
          </dl>
          {audio.phase !== "off" && (
            <>
              <div className="meet-audio-input">
                <span>Tiếng từ người bên kia · Tab Meet</span>
                {audio.phase !== "ended" && (
                  <meter min={0} max={0.05} value={Math.min(rms ?? 0, 0.05)} aria-label="Mức âm thanh tab Meet" />
                )}
                <small>{audio.lastAudible
                  ? `Có tiếng gần nhất lúc ${segmentTime.format(audio.lastAudible)}`
                  : "Chưa nhận được tiếng từ tab Meet"}</small>
              </div>
              <h3>Đoạn âm thanh</h3>
              {segments.length > 0 ? (
                <ol className="meet-segments" aria-label="Kết quả từng đoạn âm thanh, mới nhất trước">
                  {segments.map(entry => (
                    <li key={entry.segment}>
                      <details>
                        <summary className="meet-segment">
                          <strong>Đoạn {entry.segment}</strong>
                          <span className={entry.scamIntent ? "meet-segment-alert" : undefined}>{segmentResult(entry)}</span>
                          {Number.isFinite(entry.startMs) && Number.isFinite(entry.endMs) ? (
                            <span className="meet-segment-range" aria-label="Khoảng thời gian từ lúc bật thu">
                              {elapsed(entry.startMs)}–{elapsed(entry.endMs)}
                            </span>
                          ) : Number.isFinite(entry.sampledAt) && (
                            <time dateTime={new Date(entry.sampledAt).toISOString()}>{segmentTime.format(entry.sampledAt)}</time>
                          )}
                        </summary>
                        <dl className="meet-segment-details">
                          <div><dt>Điểm giọng giả</dt><dd>{Number.isFinite(entry.voiceScore) ? entry.voiceScore.toFixed(2) : "Chưa có"}</dd></div>
                          <div><dt>Điểm nội dung</dt><dd>{Number.isFinite(entry.contextScore) ? entry.contextScore.toFixed(2) : "Chưa có"}</dd></div>
                          {Number.isFinite(entry.processingMs) && <div><dt>Phản hồi</dt><dd>{entry.processingMs} ms</dd></div>}
                        </dl>
                      </details>
                    </li>
                  ))}
                </ol>
              ) : <p className="meet-empty">Chưa có kết quả đoạn âm thanh.</p>}
              {(audio.context === "model_unavailable" || audio.voice === "model_unavailable") && (
                <p className="meet-warning">
                  {audio.context === "model_unavailable" ? "Chưa sẵn sàng phân tích lời nói." : "Chưa sẵn sàng phát hiện giọng giả."}
                </p>
              )}
              <details className="meet-diagnostics">
                <summary>Chi tiết âm thanh</summary>
                {audio.captured == null && audio.analyzed > 0 ? (
                  <p>Tải lại tiện ích và bắt đầu phiên mới để xem số liệu.</p>
                ) : (
                  <p>Thu {audio.captured ?? 0} · Gửi {audio.sent ?? 0} · Phản hồi {audio.received ?? 0} · Bỏ qua {audio.dropped ?? 0}</p>
                )}
                <p>Nội dung · {branchLabels[audio.context] ?? "Chưa có kết quả"}</p>
                <p>Giọng giả · {branchLabels[audio.voice] ?? "Chưa có kết quả"}</p>
                {audio.enhanceContext && <p>Lọc nhiễu · {{
                  harmochrono: "Đã lọc cho nhánh lời nói", original: "Máy chủ dùng tiếng gốc",
                }[audio.contextAudio] ?? "Chưa có phản hồi"}</p>}
              </details>
            </>
          )}
        </>
      ) : <p className="meet-empty">Mở tiện ích trong cuộc gọi Meet để bật bảo vệ.</p>}
    </section>
  );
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
          <section className="meet-panel meet-settings">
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
          <MeetCall call={call} />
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
