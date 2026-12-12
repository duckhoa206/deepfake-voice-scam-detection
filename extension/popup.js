import { dashboardOrigin, local, meetRoom } from "./policy.mjs";

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const status = document.querySelector("#status");
const start = document.querySelector("#start");
const pick = document.querySelector("#pick");
const dashboard = document.querySelector("#dashboard");
const { settings } = await chrome.storage.local.get("settings");

function renderDashboard(localApi) {
  const origin = dashboardOrigin(tab.url, localApi);
  dashboard.href = new URL("/#quan-ly", origin).href;
  dashboard.textContent = origin === local ? "Quản lý trên web local" : "Quản lý trên Vercel";
}

renderDashboard(settings?.localApi);

async function send(action) {
  const result = await chrome.runtime.sendMessage({ target: "worker", action, tabId: tab.id, url: tab.url });
  if (!result?.ok) throw new Error(result?.error || "Tiện ích chưa phản hồi.");
  return result;
}

function renderAudio(channel) {
  document.querySelector("#audio").hidden = !channel || channel.phase === "off";
  if (!channel || channel.phase === "off") return;
  const ended = channel.phase === "ended";
  const stale = Date.now() - (channel.lastInput ?? 0) > 1500;
  const rms = ended || stale ? 0 : channel.rms;
  document.querySelector("#audio-meter").value = Math.min(1, rms * 8);
  document.querySelector("#audio-status").textContent = ended
    ? "Luồng thu đã ngắt. Bật lại bảo vệ để thu tiếp."
    : stale ? "Chưa nhận tín hiệu từ luồng thu."
      : rms >= 0.003 ? "Đang nhận tín hiệu âm thanh." : "Đang chờ người bên kia nói.";
}

async function refresh() {
  const { session } = await send("status");
  const thisCall = session?.tabId === tab.id;
  renderDashboard(thisCall ? session.localApi : settings?.localApi);
  renderAudio(thisCall ? session.channels?.audio : null);
  start.hidden = !thisCall && (!meetRoom(tab.url) || Boolean(session));
  start.textContent = thisCall ? "Dừng bảo vệ" : "Bảo vệ cuộc gọi này";
  document.querySelector("#consent").hidden = start.hidden || thisCall;
  pick.hidden = !thisCall || !session.video;
  const imageStatus = document.querySelector("#image-status");
  imageStatus.hidden = pick.hidden;
  if (!imageStatus.hidden) {
    imageStatus.textContent = session.imageReady
      ? "Đang lấy mẫu từ ô video đã chọn." : "Hãy chọn ô video đang phát của người đối diện.";
  }
  status.textContent = thisCall
    ? session.badge === "!" ? "Một nguồn phân tích đang gián đoạn." : "Bảo vệ đang bật."
    : session ? "Tiện ích đang bảo vệ một tab khác." : "Mở một cuộc gọi Google Meet để bật bảo vệ.";
  start.onclick = async () => {
    start.disabled = true;
    try {
      const result = await send(thisCall ? "stop" : "start");
      if (result.picking) window.close();
      else await refresh();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      start.disabled = false;
    }
  };
  pick.onclick = async () => {
    try {
      await send("pick");
      window.close();
    } catch (error) {
      status.textContent = error.message;
    }
  };
}

try {
  await refresh();
  setInterval(() => {
    if (!start.disabled) void refresh().catch(error => { status.textContent = error.message; });
  }, 250);
} catch (error) {
  status.textContent = error.message;
}
