import { local, meetRoom } from "./policy.mjs";

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const status = document.querySelector("#status");
const start = document.querySelector("#start");
const pick = document.querySelector("#pick");
const localLink = new URL("/#quan-ly", local);
localLink.searchParams.set("extension", chrome.runtime.id);
document.querySelector("#local").href = localLink.href;

async function send(action) {
  const result = await chrome.runtime.sendMessage({ target: "worker", action, tabId: tab.id, url: tab.url });
  if (!result?.ok) throw new Error(result?.error || "Tiện ích chưa phản hồi.");
  return result;
}

async function refresh() {
  const { session } = await send("status");
  const thisCall = session?.tabId === tab.id;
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
    ? session.badge === "!" ? "Tạm gián đoạn kết nối máy chủ." : "Bảo vệ đang bật."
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
} catch (error) {
  status.textContent = error.message;
}
