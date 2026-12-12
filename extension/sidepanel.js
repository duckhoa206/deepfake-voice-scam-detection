import { alerts, defaults, meetRoom, recent, voiceAlertThreshold } from "./policy.mjs";

const get = id => document.getElementById(id);
const phases = {
  off: "Đã tắt",
  ended: "Luồng thu đã ngắt. Dừng rồi bật lại bảo vệ để thu tiếp.",
  waiting: "Đang chờ tiếng từ tab Meet.",
  select: "Chưa chọn ô video hoặc cần chọn lại.",
  sending: "Đang chờ máy chủ phân tích.",
  analyzed: "Đã nhận kết quả từ máy chủ.",
  insufficient_quality: "Mẫu chưa đủ chất lượng.",
  model_unavailable: "Mô hình chưa sẵn sàng.",
  busy: "Máy chủ đang bận.",
  timeout: "Máy chủ phản hồi quá chậm.",
  network_error: "Mất kết nối với máy chủ phân tích.",
  error: "Không phân tích được mẫu.",
};
const date = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" });
const clock = new Intl.DateTimeFormat("vi-VN", { timeStyle: "medium" });
let tab;
let current;
let settings = { ...defaults };
let busy = false;
let segmentSession;

function setText(id, text) {
  const element = get(id);
  if (element.textContent !== text) element.textContent = text;
}

function setFeedback(text, id = "feedback") {
  setText(id, text);
  get(id).hidden = !text;
}

function elapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
}

function segmentOutcome(entry) {
  if (entry.phase !== "analyzed") return { text: phases[entry.phase] ?? "", warning: false };

  // Older sessions stored the score without the voice branch status.
  const voiceReady = (entry.voice ?? (Number.isFinite(entry.voiceScore) ? "ok" : undefined)) === "ok";
  const contextReady = entry.context === "ok";
  const syntheticVoice = voiceReady && entry.voiceScore >= voiceAlertThreshold;
  const scamIntent = contextReady && entry.scamIntent;
  const warning = Boolean(syntheticVoice || scamIntent);
  const parts = [];
  if (syntheticVoice) parts.push("Có dấu hiệu giọng tổng hợp.");
  if (scamIntent) parts.push("Có dấu hiệu lừa đảo trong lời nói.");
  if (voiceReady && contextReady && !warning) {
    parts.push("Đã phân tích giọng nói. Đoạn này chưa có cảnh báo.");
  } else if (voiceReady !== contextReady) {
    if (!warning) {
      parts.push(voiceReady ? "Đã kiểm tra giọng tổng hợp." : "Đã phân tích nội dung lời nói.");
    }
    const branch = voiceReady ? "nội dung lời nói" : "giọng tổng hợp";
    const status = voiceReady ? entry.context : entry.voice;
    if (status === "model_unavailable") parts.push(`Mô hình phân tích ${branch} chưa sẵn sàng.`);
    else if (status === "insufficient_quality") parts.push(`Mẫu chưa đủ chất lượng để phân tích ${branch}.`);
    else parts.push(`Chưa có kết quả phân tích ${branch}.`);
  }
  if (!parts.length) {
    if (entry.voice === "model_unavailable" || entry.context === "model_unavailable") {
      parts.push(phases.model_unavailable);
    } else if (entry.voice === "insufficient_quality" || entry.context === "insufficient_quality") {
      parts.push(phases.insufficient_quality);
    } else {
      parts.push("Chưa có kết quả phân tích giọng nói.");
    }
  }
  return { text: parts.join(" "), warning };
}

function renderSegments(sessionId, segments) {
  const list = get("segments");
  if (segmentSession !== sessionId) {
    list.replaceChildren();
    segmentSession = sessionId;
  }
  const existing = new Map(Array.from(list.children, row => [Number(row.dataset.segment), row]));
  const visible = segments.slice(0, 10);
  for (const entry of visible.toReversed()) {
    if (existing.delete(entry.segment)) continue;
    const row = get("segment-template").content.firstElementChild.cloneNode(true);
    row.dataset.segment = entry.segment;
    row.querySelector(".segment-number").textContent = `Đoạn ${entry.segment}`;
    row.querySelector(".range").textContent = Number.isFinite(entry.startMs) && Number.isFinite(entry.endMs)
      ? `${elapsed(entry.startMs)}–${elapsed(entry.endMs)}`
      : Number.isFinite(entry.sampledAt) ? clock.format(entry.sampledAt) : "";
    const result = row.querySelector(".result");
    const outcome = segmentOutcome(entry);
    result.textContent = outcome.text;
    result.classList.toggle("warning", outcome.warning);
    const format = score => Number.isFinite(score) ? score.toFixed(2) : "chưa có";
    const scores = [`Điểm nghi vấn giọng tổng hợp ${format(entry.voiceScore)}`, `Điểm nghi vấn nội dung lừa đảo ${format(entry.contextScore)}`];
    if (Number.isFinite(entry.processingMs)) scores.push(`Phản hồi ${entry.processingMs} ms`);
    if (entry.utterance) scores.push(`Lượt nói ${entry.utterance.turn}, phần ${entry.utterance.part}`);
    row.querySelector(".scores").textContent = scores.join(" · ");
    list.prepend(row);
  }
  for (const row of existing.values()) row.remove();
  get("segments-empty").hidden = visible.length > 0;
  const latest = visible[0];
  const outcome = latest ? segmentOutcome(latest) : { text: "", warning: false };
  const duplicated = outcome.text === get("audio-status").textContent && !get("audio-status").hidden;
  setText("audio-result", outcome.text && !duplicated ? `Đoạn ${latest.segment} · ${outcome.text}` : "");
  get("audio-result").classList.toggle("warning", outcome.warning);
}

function renderCall() {
  const thisCall = current && current.tabId === tab?.id;
  const onMeet = Boolean(meetRoom(tab?.url));
  get("start").hidden = Boolean(current) || !onMeet;
  get("stop").hidden = !current;
  get("pick").hidden = !thisCall || !current.video;
  get("consent").hidden = get("start").hidden;
  get("status").dataset.state = current?.badge === "!" ? "warning" : current ? "active" : "idle";
  setText("status", current
    ? thisCall ? current.badge === "!" ? "Nguồn phân tích bị gián đoạn." : "Đang bảo vệ"
      : "Đang bảo vệ một tab Meet khác."
    : onMeet ? "Tham gia cuộc gọi rồi bật bảo vệ."
      : "Mở CallGuard trên tab Google Meet.");
  const audio = current?.channels?.audio;
  const image = current?.channels?.image;
  get("image-status").hidden = !image || image.phase === "off";
  if (image) setText("image-status", `Hình ảnh · ${phases[image.phase] ?? ""}`);
  get("audio").hidden = !audio || audio.phase === "off";
  if (audio) {
    const inputActive = audio.phase !== "ended" && Date.now() - (audio.lastInput ?? 0) < 1500;
    get("audio-meter").value = inputActive ? Math.min(100, Math.max(0, ((audio.levelDb ?? 0) - 3) * 4)) : 0;
    const captureLabels = { listening: "Đang nghe", recording: "Đang thu giọng", pause: "Chờ người nói tiếp" };
    const capture = inputActive ? captureLabels[audio.capturePhase] : "";
    const duration = audio.capturePhase !== "listening" && audio.durationMs >= 1000
      ? ` · ${Math.floor(audio.durationMs / 1000)} giây` : "";
    setText("audio-capture", capture ? capture + duration : "");
    get("audio-capture").hidden = !capture;
    setText("audio-status", audio.phase === "sending" && audio.pendingSegment
      ? `Đang phân tích đoạn ${audio.pendingSegment}…`
      : phases[audio.phase] ?? "");
    get("audio-status").hidden = audio.phase === "analyzed" || (audio.phase === "waiting" && Boolean(capture));
    const counters = `Thu ${audio.captured ?? 0} · Gửi ${audio.sent ?? 0} · Phản hồi ${audio.received ?? 0} · Bỏ qua ${audio.dropped ?? 0}`;
    const filter = audio.enhanceContext && audio.contextAudio
      ? audio.contextAudio === "harmochrono" ? " · Đã lọc lời nói" : " · Máy chủ dùng tiếng gốc"
      : "";
    setText("audio-details", counters + filter + (audio.waiting ? " · Một đoạn đang chờ gửi" : ""));
  }
  renderSegments(current?.id, audio?.segments ?? []);
  get("settings-note").hidden = !current;
  renderControls();
}

function renderControls() {
  for (const id of ["start", "stop", "pick", "test", "clear", "sources"]) get(id).disabled = busy;
  get("enhance").disabled = busy || !settings.audio;
}

function renderSettings(saved) {
  settings = { ...defaults, ...saved };
  get("use-audio").checked = settings.audio;
  get("use-video").checked = settings.video;
  get("enhance").checked = settings.enhanceContext;
  renderControls();
}

function renderHistory(events = []) {
  const history = recent(events);
  get("history-empty").hidden = history.length > 0;
  get("clear").hidden = history.length === 0;
  get("history").replaceChildren(...history.map(event => {
    const row = get("event-template").content.firstElementChild.cloneNode(true);
    const warning = Object.hasOwn(alerts, event.type) ? alerts[event.type] : undefined;
    row.querySelector("strong").textContent = event.type === "test" ? "Thông báo thử" : warning?.title ?? "Cảnh báo Meet";
    const detail = row.querySelector("p");
    detail.textContent = warning?.message ?? "";
    detail.hidden = !detail.textContent;
    const time = row.querySelector("time");
    time.dateTime = new Date(event.at).toISOString();
    time.textContent = date.format(event.at);
    if (event.displayedAt && event.sampledAt) time.textContent += ` · ${((event.displayedAt - event.sampledAt) / 1000).toFixed(1)} giây`;
    return row;
  }));
}

async function perform(action, fields, success = "") {
  if (busy) return;
  busy = true;
  renderControls();
  const feedback = action === "settings" || action === "test" ? "settings-feedback" : "feedback";
  setFeedback("", feedback);
  try {
    const result = await chrome.runtime.sendMessage({ target: "worker", action, ...fields });
    if (!result?.ok) throw new Error(result?.error ?? "Tiện ích chưa phản hồi. Hãy mở lại thanh bên.");
    setFeedback(action === "test" && !result.notified
      ? "Đã lưu thông báo thử. Hãy kiểm tra quyền thông báo của Chrome."
      : success, feedback);
  } catch (error) {
    setFeedback(error.message, feedback);
    if (action === "settings") renderSettings(settings);
  } finally {
    busy = false;
    renderControls();
  }
}

const { id: windowId } = await chrome.windows.getCurrent();
let tabRead = 0;
async function refreshTab() {
  const request = ++tabRead;
  const [active] = await chrome.tabs.query({ active: true, windowId });
  if (request !== tabRead) return;
  if (tab?.id !== active?.id) setFeedback("");
  tab = active;
  renderCall();
}

get("start").onclick = () => perform("start", { tabId: tab?.id });
get("stop").onclick = () => perform("stop", { tabId: current?.tabId });
get("pick").onclick = () => perform("pick", { tabId: tab?.id });
get("test").onclick = () => perform("test", {}, "Đã thêm thông báo thử vào lịch sử.");
get("clear").onclick = () => {
  if (window.confirm("Xóa toàn bộ lịch sử cảnh báo trên trình duyệt này?")) void perform("clear", {});
};
for (const [id, key] of Object.entries({ "use-audio": "audio", "use-video": "video", enhance: "enhanceContext" })) {
  get(id).onchange = ({ target }) => perform("settings", {
    settings: { ...settings, [key]: target.checked },
  });
}

const [initial, stored] = await Promise.all([
  chrome.storage.local.get(["settings", "history"]),
  chrome.storage.session.get("session"),
]);
current = stored.session;
renderSettings(initial.settings);
renderHistory(initial.history);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.session) {
    current = changes.session.newValue;
    renderCall();
  } else if (area === "local") {
    if (changes.settings) renderSettings(changes.settings.newValue);
    if (changes.history) renderHistory(changes.history.newValue);
  }
});
chrome.tabs.onActivated.addListener(info => {
  if (info.windowId === windowId) void refreshTab();
});
chrome.tabs.onUpdated.addListener(tabId => {
  if (tabId === tab?.id) void refreshTab();
});
window.addEventListener("focus", refreshTab);
setInterval(() => {
  if (!document.hidden) void refreshTab();
}, 1000);
await refreshTab();
