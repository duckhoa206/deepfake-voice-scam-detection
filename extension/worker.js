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

async function checkBackend(api) {
  try {
    const response = await fetch(api + "/api/health", {
      signal: AbortSignal.timeout(api === local ? 4000 : 20000),
    });
    if (response.ok && (await response.json()).status === "ok") return;
  } catch {
    // A missing listener, timeout or unexpected response all prevent capture.
  }
  throw new Error(api === local
    ? "Không kết nối được máy chủ Local. Hãy chạy backend ở cổng 8000 hoặc chọn Vercel."
    : "Không kết nối được Vercel. Hãy thử lại hoặc chọn Local.");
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
  const { title, message } = alerts[type];
  await chrome.notifications.create({
    type: "basic", iconUrl: chrome.runtime.getURL("icons/callguard-128.png"), title, message,
  });
}

async function dispatch(message, sender) {
  const current = await session();
  const fromOffscreen = sender.url === chrome.runtime.getURL("offscreen.html");
  const fromPanel = sender.url === chrome.runtime.getURL("sidepanel.html");
  const fromMeet = sender.tab?.id === current?.tabId
    && meetRoom(sender.url) === current?.room && Boolean(current);
  if (message.action === "start" && fromPanel) {
    const tab = await chrome.tabs.get(message.tabId);
    const room = meetRoom(tab.url);
    if (!tab.url) throw new Error("Bấm biểu tượng CallGuard ngay trên tab Meet này để cấp quyền.");
    if (!tab.active || !room || current) throw new Error("Hãy mở đúng tab Meet và dừng phiên bảo vệ trước đó.");
    const settings = { ...defaults, ...(await chrome.storage.local.get("settings")).settings };
    if (!settings.audio && !settings.video) throw new Error("Hãy bật ít nhất một loại phân tích trong phần quản lý.");
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["meet.js"] });
    } catch {
      throw new Error("Bấm biểu tượng CallGuard ngay trên tab Meet này để cấp quyền.");
    }
    const tabStatus = await chrome.tabs.sendMessage(tab.id, { action: "inspect" });
    if (!tabStatus?.inCall) throw new Error("Hãy tham gia cuộc gọi Meet trước khi bật bảo vệ.");

    const api = settings.localApi ? local : production;
    await checkBackend(api);

    const record = {
      id: crypto.randomUUID(), tabId: tab.id, room, video: settings.video,
      imageReady: false, badge: "ON", localApi: settings.localApi,
      channels: {
        audio: { phase: settings.audio ? "waiting" : "off", analyzed: 0, enhanceContext: settings.enhanceContext },
        image: { phase: settings.video ? "select" : "off", analyzed: 0 },
      },
    };
    await chrome.storage.session.set({ session: record });
    try {
      await ensureOffscreen();
      const streamId = settings.audio ? await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }) : null;
      const ready = await offscreen({
        action: "start", id: record.id, streamId, api,
        enhanceContext: settings.enhanceContext,
      });
      if (!ready?.ok) throw new Error("Không mở được âm thanh từ tab Meet.");
      await chrome.action.setBadgeText({ tabId: tab.id, text: "ON" });
      await chrome.tabs.sendMessage(tab.id, { action: "arm", id: record.id, room, video: settings.video });
      return {};
    } catch (error) {
      await closeSession(record);
      throw error;
    }
  }
  if (message.action === "pick" && fromPanel && current?.tabId === message.tabId && current.video) {
    await chrome.tabs.sendMessage(current.tabId, { action: "pick", id: current.id });
    return {};
  }
  if (current && ((fromPanel && message.action === "stop" && message.tabId === current.tabId)
      || ((fromMeet || fromOffscreen) && message.action === "ended" && message.id === current.id))) {
    await closeSession(current);
    return {};
  }
  if (!current || current.id !== message.id) return {};
  if (fromMeet && current.video && ["image", "imagePaused"].includes(message.action)) {
    const imageReady = message.action === "image";
    if (current.imageReady !== imageReady) {
      current.imageReady = imageReady;
      if (current.channels && !imageReady) current.channels.image.phase = "select";
      await chrome.storage.session.set({ session: current });
    }
    await offscreen({ action: message.action, id: current.id, jpeg: message.jpeg, sampledAt: message.sampledAt });
  }
  if (fromOffscreen && ["audioLevel", "audioSample", "audioEnded"].includes(message.action)) {
    const audio = current.channels.audio;
    if (message.action === "audioLevel") {
      audio.levelDb = message.levelDb;
      audio.capturePhase = message.capturePhase;
      audio.durationMs = message.durationMs;
      audio.waiting = message.waiting;
      audio.lastInput = Date.now();
    } else if (message.action === "audioSample") {
      audio.captured = (audio.captured ?? 0) + 1;
      audio.dropped = (audio.dropped ?? 0) + Number(message.dropped);
    } else {
      audio.phase = "ended";
      audio.levelDb = 0;
      audio.waiting = false;
    }
    await chrome.storage.session.set({ session: current });
  }
  if (fromOffscreen && message.action === "analysis"
      && current.channels && Object.hasOwn(current.channels, message.kind)) {
    const channel = current.channels[message.kind];
    if (message.kind === "image" && !current.imageReady) return {};
    const phase = message.phase;
    channel.phase = phase;
    if (phase === "sending") {
      channel.sent = (channel.sent ?? 0) + 1;
    } else {
      channel.httpStatus = message.httpStatus;
      if (message.receivedAt) {
        channel.received = (channel.received ?? 0) + 1;
        channel.lastResponse = message.receivedAt;
      }
      if (message.kind === "audio") {
        if (phase !== "busy") {
          channel.context = message.context;
          channel.voice = message.voice;
          channel.contextAudio = message.contextAudio;
        }
        if (message.segment) {
          const { segment, sampledAt, sentAt, receivedAt, voiceScore, contextScore, startMs, endMs, utterance } = message;
          channel.segments = [{
            segment, sampledAt, processingMs: receivedAt && sentAt ? receivedAt - sentAt : null,
            phase, voiceScore, contextScore, startMs, endMs, utterance,
            context: message.context, scamIntent: message.scamIntent,
          }, ...(channel.segments ?? [])].slice(0, 10);
        }
      }
    }
    if (phase === "analyzed") {
      channel.analyzed += 1;
      channel.lastAnalyzed = Date.now();
    }
    const badge = Object.values(current.channels).some(item => ["error", "network_error", "timeout", "model_unavailable", "busy", "ended"].includes(item.phase)) ? "!" : "ON";
    const badgeChanged = current.badge !== badge;
    current.badge = badge;
    await chrome.storage.session.set({ session: current });
    if (badgeChanged) await chrome.action.setBadgeText({ tabId: current.tabId, text: badge });
  }
  if (fromOffscreen && message.action === "alert" && Object.hasOwn(alerts, message.type)) {
    await queueHistory(async () => {
      if ((await session())?.id !== message.id) return;
      const { history = [] } = await chrome.storage.local.get("history");
      const at = Date.now();
      const { type, sampledAt, sentAt, receivedAt } = message;
      const alert = alerts[type];
      const deliveries = await Promise.allSettled([
        chrome.tabs.sendMessage(current.tabId, { action: "alert", id: current.id, type, alert }),
        notify(type),
      ]);
      const displayedAt = deliveries[0].status === "fulfilled" && deliveries[0].value?.displayedAt;
      await chrome.storage.local.set({
        history: recent([{
          at, platform: "Google Meet", type, sampledAt, sentAt, receivedAt, displayedAt: displayedAt || null,
        }, ...history]),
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
  if (sender.url === chrome.runtime.getURL("sidepanel.html")
      && ["settings", "clear", "test"].includes(message.action)) {
    return respond(managePanel(message), reply);
  }
  return respond(queueControl(() => dispatch(message, sender)), reply);
});

function managePanel(message) {
  return queueHistory(async () => {
    switch (message.action) {
      case "settings": {
        const { audio, video, localApi, enhanceContext = defaults.enhanceContext } = message.settings ?? {};
        if (![audio, video, localApi, enhanceContext].every(value => typeof value === "boolean")) throw new Error("Cài đặt không hợp lệ.");
        await chrome.storage.local.set({ settings: { audio, video, localApi, enhanceContext } });
        return {};
      }
      case "clear":
        await chrome.storage.local.remove("history");
        return {};
      case "test": {
        const { history = [] } = await chrome.storage.local.get("history");
        await chrome.storage.local.set({
          history: recent([{ at: Date.now(), platform: "Google Meet", type: "test" }, ...history]),
        });
        const notified = await chrome.notifications.create({
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/callguard-128.png"),
          title: "Thông báo thử CallGuard",
          message: "Bạn có thể xem lại thông báo thử trong lịch sử.",
        }).then(() => true, () => false);
        return { recorded: true, notified };
      }
      default:
        throw new Error("Thao tác không được hỗ trợ.");
    }
  });
}

chrome.action.onClicked.addListener(tab => {
  void chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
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
