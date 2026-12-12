(() => {
  if (globalThis.aiScamMeetReady) return;
  globalThis.aiScamMeetReady = true;

  const leaveCall = /leave (the )?call|hang up|rời (khỏi )?cuộc gọi|kết thúc cuộc gọi/i;
  const sharing = /stop (presenting|sharing)|dừng (trình bày|chia sẻ)/i;
  let session;
  let picker;
  let selection;
  let frameTimer;
  let missingSince;
  let alertHost;
  let alertStack;

  const overlayStyle = `
    :host { color: #f1ede6; font: 14px/1.5 "Be Vietnam Pro", system-ui, sans-serif; }
    section { box-sizing: border-box; background: #1e1e1e; border: 1px solid #77736c; border-radius: 8px; padding: 16px; }
    strong { font-weight: 600; }
    p { margin: 4px 0 12px; color: #b8b3ac; }
    button { min-height: 40px; padding: 4px 12px; border: 1px solid #77736c; border-radius: 8px;
      background: #1e1e1e; color: #f1ede6; font: inherit; cursor: pointer; }
    button:hover { background: #302820; }
    button:focus-visible { outline: 2px solid #efbb85; outline-offset: 2px; }
  `;

  function buttons() {
    return document.querySelectorAll('button, [role="button"]');
  }

  function labels(button) {
    return ["aria-label", "title", "data-tooltip", "data-tooltip-text"]
      .map(name => button.getAttribute(name) || "").join(" ");
  }

  function inCall() {
    return Array.from(buttons()).some(button => button.getClientRects().length
      && (leaveCall.test(labels(button)) || button.textContent.trim() === "call_end"
        || button.querySelector('[data-icon="call_end"]')));
  }

  function room() {
    return location.pathname.replace(/\/$/, "");
  }

  function send(action, fields = {}) {
    if (!session) return Promise.resolve();
    return chrome.runtime.sendMessage({ target: "worker", action, id: session.id, ...fields }).catch(() => {});
  }

  function stop() {
    clearInterval(frameTimer);
    picker?.remove();
    alertHost?.remove();
    alertHost = alertStack = undefined;
    picker = selection = session = undefined;
    missingSince = undefined;
  }

  function visible(video) {
    const box = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    return video.isConnected && video.readyState >= 2 && video.videoWidth > 0 && !video.paused
      && box.width >= 80 && box.height >= 60 && box.bottom > 0 && box.right > 0
      && box.top < innerHeight && box.left < innerWidth && style.visibility === "visible";
  }

  function rect(video) {
    const { x, y, width, height } = video.getBoundingClientRect();
    return { x, y, width, height };
  }

  function geometryChanged(before, after) {
    return Object.keys(before).some(key => Math.abs(before[key] - after[key]) > 12);
  }

  function sharingNow() {
    return Array.from(buttons()).some(button => button.getClientRects().length && sharing.test(labels(button)));
  }

  function makePicker() {
    picker?.remove();
    selection = undefined;
    void send("imagePaused");
    const videos = Array.from(document.querySelectorAll("video")).filter(visible);
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = overlayStyle + `
      :host { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
      section { position: fixed; inset: auto 16px 16px auto; width: min(330px, calc(100vw - 32px)); pointer-events: auto; }
      section button + button { margin-inline-start: 8px; }
      .tile { position: fixed; pointer-events: auto; background: #f1ede6; color: #151515; font-weight: 600; }
      .tile:hover { background: #dcd8d1; }
    `;
    const panel = document.createElement("section");
    panel.setAttribute("aria-label", "Chọn ô video của người đối diện");
    const title = document.createElement("strong");
    title.textContent = "Chọn ô video";
    const instructions = document.createElement("p");
    instructions.textContent = videos.length
      ? "Bấm Chọn trên ô camera của người đối diện."
      : "Chưa có ô camera đang phát.";
    const refresh = document.createElement("button");
    refresh.textContent = "Tìm lại";
    refresh.onclick = makePicker;
    const dismiss = document.createElement("button");
    dismiss.textContent = "Đóng";
    dismiss.onclick = () => { host.remove(); picker = undefined; };
    panel.append(title, instructions, refresh, dismiss);
    shadow.append(style, panel);
    videos.forEach((video, index) => {
      const button = document.createElement("button");
      button.className = "tile";
      button.textContent = `Chọn ô ${index + 1}`;
      const box = rect(video);
      button.style.left = `${Math.max(8, box.x + 12)}px`;
      button.style.top = `${Math.max(8, box.y + 12)}px`;
      button.onclick = () => {
        if (!visible(video) || sharingNow()) {
          instructions.textContent = "Hãy dừng chia sẻ màn hình và chọn một ô camera đang phát.";
          return;
        }
        selection = { video, stream: video.srcObject, sourceUrl: video.currentSrc, track: video.srcObject?.getVideoTracks?.()[0], box: rect(video) };
        host.remove();
        picker = undefined;
      };
      shadow.append(button);
    });
    document.body.append(host);
    picker = host;
    (shadow.querySelector(".tile") || refresh).focus();
    shadow.addEventListener("keydown", event => {
      if (event.key === "Escape") dismiss.click();
    });
  }

  function showAlert(type, { title, message }) {
    if (!alertHost) {
      alertHost = document.createElement("div");
      const shadow = alertHost.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = overlayStyle + `
        :host { position: fixed; top: 60px; right: 16px; z-index: 2147483647;
          width: min(360px, calc(100vw - 32px)); }
        section { margin-bottom: 8px; border-inline-start: 4px solid #a95c61; background: #352127; }
        strong { color: #ffbeb5; }
      `;
      shadow.append(style, document.createElement("div"));
      document.body.append(alertHost);
      alertStack = shadow.lastElementChild;
    }
    const panel = document.createElement("section");
    panel.dataset.type = type;
    const content = document.createElement("div");
    content.setAttribute("role", "alert");
    const heading = document.createElement("strong");
    const detail = document.createElement("p");
    const dismiss = document.createElement("button");
    dismiss.textContent = "Đóng cảnh báo";
    dismiss.onclick = () => {
      panel.remove();
      if (!alertStack.childElementCount) {
        alertHost.remove();
        alertHost = alertStack = undefined;
      }
    };
    panel.append(content, dismiss);
    alertStack.querySelector(`[data-type="${type}"]`)?.remove();
    alertStack.prepend(panel);
    heading.textContent = title;
    detail.textContent = message;
    content.append(heading, detail);
    return Date.now();
  }

  function sample() {
    if (!session) return;
    if (room() !== session.room || !inCall()) {
      missingSince ??= Date.now();
      if (room() !== session.room || Date.now() - missingSince > 2500) {
        void send("ended");
        stop();
      }
      return;
    }
    missingSince = undefined;
    if (!selection) return;

    const { video, stream, sourceUrl, track, box } = selection;
    try {
      if (!visible(video) || video.srcObject !== stream || video.currentSrc !== sourceUrl || video.srcObject?.getVideoTracks?.()[0] !== track
          || track?.muted || track?.readyState === "ended" || geometryChanged(box, rect(video)) || sharingNow()) {
        throw new Error("Video selection changed");
      }
      const scale = Math.min(1, 768 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
      if (jpeg) void send("image", { jpeg, sampledAt: Date.now() });
    } catch {
      selection = undefined;
      void send("imagePaused");
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.action === "inspect") {
      reply({ inCall: inCall() });
    } else if (message.action === "arm") {
      stop();
      session = { id: message.id, room: message.room };
      frameTimer = setInterval(sample, 2000);
      if (message.video) makePicker();
      reply({ ok: true });
    } else if (session?.id === message.id) {
      if (message.action === "pick") makePicker();
      if (message.action === "disarm") stop();
      if (message.action === "alert") {
        reply({ displayedAt: showAlert(message.type, message.alert) });
        return;
      }
      reply({ ok: true });
    }
  });
  addEventListener("pagehide", () => {
    void send("ended");
    stop();
  });
})();
