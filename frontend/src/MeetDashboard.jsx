import { useEffect, useState } from "react";
import "./meet-dashboard.css";

const explanations = {
  request_otp: ["Có yêu cầu đọc mã OTP", "Giữ kín mã và gọi lại theo số đã lưu."],
  combined_media: ["Hình ảnh và giọng nói có dấu hiệu bất thường", "Xác minh trước khi chuyển tiền."],
};
const date = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" });

function extensionId() {
  const value = new URLSearchParams(location.search).get("extension");
  if (/^[a-p]{32}$/.test(value ?? "")) {
    sessionStorage.setItem("ai-scam-extension", value);
    return value;
  }
  return sessionStorage.getItem("ai-scam-extension");
}

export default function MeetDashboard() {
  const [id] = useState(extensionId);
  const [settings, setSettings] = useState();
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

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
    const read = () => refresh().catch(() => {
      setSettings(undefined);
      setStatus("Hãy mở trang quản lý từ tiện ích AI-Scam.");
    });
    void read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [id]);

  async function perform(action, fields, success) {
    setBusy(true);
    try {
      await request(action, fields);
      await refresh();
      setStatus(success);
    } catch {
      setStatus("Không thực hiện được thao tác. Hãy mở lại trang từ tiện ích.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="meet-dashboard" aria-labelledby="meet-title">
      <header>
        <h1 id="meet-title">Bảo vệ cuộc gọi Meet</h1>
        <p role="status">{status || (settings ? "Đã kết nối tiện ích Chrome." : "Đang tìm tiện ích…")}</p>
      </header>
      {settings ? (
        <div className="meet-grid">
          <section className="meet-panel">
            <h2>Cài đặt</h2>
            <p>Cài đặt có hiệu lực từ lần bật bảo vệ tiếp theo.</p>
            <fieldset disabled={busy}>
              <legend>Nguồn phân tích</legend>
              {[
                ["audio", "Phân tích tiếng từ tab Meet"],
                ["video", "Phân tích ô video đã chọn"],
                ["localApi", "Dùng API qua Vite local (127.0.0.1:5173)"],
              ].map(([key, label]) => (
                <label key={key}>
                  <input type="checkbox" checked={settings[key]} onChange={event => perform(
                    "settings", { settings: { ...settings, [key]: event.target.checked } }, "Đã lưu cài đặt."
                  )} /> {label}
                </label>
              ))}
            </fieldset>
            <button type="button" disabled={busy} onClick={() => perform("test", {}, "Đã gửi thông báo thử.")}>
              Thử thông báo
            </button>
          </section>
          <section className="meet-panel">
            <h2>Lịch sử cảnh báo</h2>
            <div className="meet-actions">
              <button type="button" disabled={busy} onClick={() => perform("read", {}, "Đã cập nhật lịch sử.")}>Làm mới</button>
              <button type="button" disabled={busy || !history.length} onClick={() => {
                if (window.confirm("Xóa toàn bộ lịch sử cảnh báo trên trình duyệt này?")) {
                  void perform("clear", {}, "Đã xóa lịch sử.");
                }
              }}>Xóa lịch sử</button>
            </div>
            {history.length ? (
              <ul>
                {history.map((event, index) => {
                  const [title, detail] = explanations[event.type] ?? [event.type, ""];
                  return (
                    <li key={`${event.at}-${index}`}>
                      <strong>{title}</strong>
                      <p>{detail}</p>
                      <time dateTime={new Date(event.at).toISOString()}>{date.format(event.at)}</time>
                      {" · "}{event.platform}
                    </li>
                  );
                })}
              </ul>
            ) : <p>Chưa có cảnh báo. Lịch sử được lưu trên trình duyệt này.</p>}
          </section>
        </div>
      ) : (
        <section className="meet-panel">
          <h2>Kết nối tiện ích</h2>
          <ol>
            <li>Mở <code>chrome://extensions</code> và bật chế độ nhà phát triển.</li>
            <li>Chọn <strong>Tải tiện ích đã giải nén</strong> và mở thư mục <code>extension/</code> của dự án.</li>
            <li>Bấm biểu tượng AI-Scam và mở <strong>Quản lý trên web local</strong>.</li>
          </ol>
        </section>
      )}
    </section>
  );
}
