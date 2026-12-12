import { alerts, defaults, local, meetRoom, production, recent } from "./policy.mjs";

let controls = Promise.resolve();
let historyWrites = Promise.resolve();

async function session() {
  return (await chrome.storage.session.get("session")).session;
}

async function offscreen(message) {
  return chrome.runtime.sendMessage({ target: "offscreen", ...message });
}

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "Analyze the approved Meet tab and keep its audio audible.",
    });
  }
}

async function closeSession(current) {
  if (!current) return;
  await chrome.storage.session.remove("session");
  await Promise.allSettled([
    chrome.tabs.sendMessage(current.tabId, { action: "disarm", id: current.id }),
    chrome.action.setBadgeText({ tabId: current.tabId, text: "" }),
    historyWrites,
  ]);
  try {
    await offscreen({ action: "stop", id: current.id });
  } catch {
    // The offscreen document may already have closed.
  } finally {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (contexts.length) await chrome.offscreen.closeDocument();
  }
}

async function notify(type) {
  const { title, message } = alerts[type] ?? {
    title: "Thông báo thử AI-Scam",
    message: "Cảnh báo trong cuộc gọi sẽ xuất hiện ở đây.",
  };
  await chrome.notifications.create({
    type: "basic", iconUrl: chrome.runtime.getURL("shield.png"), title, message,
  });
}

async function dispatch(message, sender) {
  const current = await session();
  const fromOffscreen = sender.url === chrome.runtime.getURL("offscreen.html");
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const fromMeet = sender.tab?.id === current?.tabId
    && meetRoom(sender.url) === current?.room && Boolean(current);
  if (message.action === "status" && fromPopup) return { session: current };
  if (message.action === "start" && fromPopup) {
    const tab = await chrome.tabs.get(message.tabId);
    const room = meetRoom(tab.url);
    if (!tab.active || !room || current) throw new Error("Hãy mở đúng tab Meet và dừng phiên bảo vệ trước đó.");
    const settings = { ...defaults, ...(await chrome.storage.local.get("settings")).settings };
    if (!settings.audio && !settings.video) throw new Error("Hãy bật ít nhất một loại phân tích trong phần quản lý.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["meet.js"] });
    const tabStatus = await chrome.tabs.sendMessage(tab.id, { action: "inspect" });
    if (!tabStatus?.inCall) throw new Error("Hãy tham gia cuộc gọi Meet trước khi bật bảo vệ.");

    const record = { id: crypto.randomUUID(), tabId: tab.id, room, video: settings.video, imageReady: false, badge: "ON" };
    await chrome.storage.session.set({ session: record });
    try {
      await ensureOffscreen();
      const streamId = settings.audio ? await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }) : null;
      const ready = await offscreen({ action: "start", id: record.id, streamId, api: settings.localApi ? local : production });
      if (!ready?.ok) throw new Error("Không mở được âm thanh từ tab Meet.");
      await chrome.action.setBadgeText({ tabId: tab.id, text: "ON" });
      await chrome.tabs.sendMessage(tab.id, { action: "arm", id: record.id, room, video: settings.video });
      return { picking: settings.video };
    } catch (error) {
      await closeSession(record);
      throw error;
    }
  }
  if (message.action === "pick" && fromPopup && current?.tabId === message.tabId && current.video) {
    await chrome.tabs.sendMessage(current.tabId, { action: "pick", id: current.id });
    return {};
  }
  if (current && ((fromPopup && message.action === "stop" && message.tabId === current.tabId)
      || ((fromMeet || fromOffscreen) && message.action === "ended" && message.id === current.id))) {
    await closeSession(current);
    return {};
  }
  if (!current || current.id !== message.id) return {};
  if (fromMeet && current.video && ["image", "imagePaused"].includes(message.action)) {
    await offscreen({ action: message.action, id: current.id, jpeg: message.jpeg, sampledAt: message.sampledAt });
    const imageReady = message.action === "image";
    if (current.imageReady !== imageReady) {
      current.imageReady = imageReady;
      await chrome.storage.session.set({ session: current });
    }
  }
  if (fromOffscreen && message.action === "badge" && ["ON", "!"].includes(message.badge)) {
    if (current.badge !== message.badge) {
      current.badge = message.badge;
      await chrome.storage.session.set({ session: current });
      await chrome.action.setBadgeText({ tabId: current.tabId, text: current.badge });
    }
  }
  if (fromOffscreen && message.action === "alert" && Object.hasOwn(alerts, message.type)) {
    await queueHistory(async () => {
      if ((await session())?.id !== message.id) return;
      await notify(message.type);
      const { history = [] } = await chrome.storage.local.get("history");
      await chrome.storage.local.set({
        history: recent([{ at: Date.now(), platform: "Google Meet", type: message.type }, ...history]),
      });
    });
  }
  return {};
}

function queueHistory(work) {
  const result = historyWrites.then(work);
  historyWrites = result.catch(() => {});
  return result;
}

function queueControl(work) {
  const result = controls.then(work);
  controls = result.catch(() => {});
  return result;
}

function respond(work, reply) {
  work.then(result => reply({ ok: true, ...result }), error => reply({ ok: false, error: error.message }));
  return true;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== "worker") return;
  return respond(queueControl(() => dispatch(message, sender)), reply);
});

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  if (![local, production].includes(sender.origin) || message?.app !== "ai-scam") return;
  return respond(queueHistory(async () => {
    switch (message.action) {
      case "read": {
        const { settings, history = [] } = await chrome.storage.local.get(["settings", "history"]);
        const liveHistory = recent(history);
        if (liveHistory.length !== history.length) await chrome.storage.local.set({ history: liveHistory });
        return { settings: { ...defaults, ...settings }, history: liveHistory };
      }
      case "settings": {
        const { audio, video, localApi } = message.settings ?? {};
        if (![audio, video, localApi].every(value => typeof value === "boolean")) throw new Error("Cài đặt không hợp lệ.");
        await chrome.storage.local.set({ settings: { audio, video, localApi } });
        return {};
      }
      case "clear":
        await chrome.storage.local.remove("history");
        return {};
      case "test":
        await notify("test");
        return {};
      default:
        throw new Error("Thao tác không được hỗ trợ.");
    }
  }), reply);
});

function stopTab(tabId, url) {
  void queueControl(async () => {
    const current = await session();
    if (current?.tabId === tabId && (!url || meetRoom(url) !== current.room)) await closeSession(current);
  }).catch(console.error);
}

chrome.tabs.onRemoved.addListener(tabId => stopTab(tabId));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url || change.status === "loading") stopTab(tabId, change.status === "loading" ? undefined : change.url);
});
