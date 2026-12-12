(() => {
  const origins = ["http://127.0.0.1:5173", "https://deepfake-voice-scam-detection.vercel.app"];
  if (!origins.includes(location.origin)) return;
  document.documentElement.dataset.aiScamExtension = chrome.runtime.id;
  window.dispatchEvent(new Event("ai-scam-extension-ready"));
})();
