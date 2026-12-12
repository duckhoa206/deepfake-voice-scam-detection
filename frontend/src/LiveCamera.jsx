import { useEffect, useRef, useState } from "react";
import { monitorMicrophone } from "./liveAudio";

const demoOutcomes = {
  high: "Nghi vấn cao",
  clear: "Nghi vấn thấp",
  quality: "Chưa đủ chất lượng để đánh giá",
  offline: "Mất kết nối",
};

const micMessages = {
  listening: "Mic đang bật. Đang thu đoạn âm thanh đầu tiên…",
  high: "Máy chủ phát hiện dấu hiệu rủi ro cao trong âm thanh.",
  low: "Đoạn âm thanh vừa phân tích có mức nghi vấn thấp.",
  uncertain: "Chưa thể kết luận về đoạn âm thanh vừa phân tích.",
  insufficient_quality: "Âm thanh chưa đủ rõ để đánh giá. Hãy nói gần mic hơn hoặc giảm tiếng ồn.",
  network_error: "Chưa kết nối được với máy chủ. Trang sẽ tự thử lại khi mic còn bật.",
  model_unavailable: "Mô hình âm thanh chưa sẵn sàng. Mic đã tắt và ngừng gửi âm thanh.",
  audio_unsupported: "Máy chủ hiện tại chưa hỗ trợ phân tích âm thanh. Mic đã tắt và ngừng gửi âm thanh.",
  capture_error: "Trình duyệt không xử lý được bản ghi từ mic. Hãy thử trình duyệt khác hoặc dùng demo.",
};

const terminalMicResults = new Set(["model_unavailable", "audio_unsupported", "capture_error"]);

function release(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function connect(stream, onDisconnect) {
  const [track] = stream.getTracks();
  if (!track || track.readyState === "ended") throw new Error("Missing active media track");
  track.addEventListener("ended", onDisconnect, { once: true });
}

export default function LiveCamera() {
  const video = useRef(null);
  const cameraButton = useRef(null);
  const micButton = useRef(null);
  const optionsSummary = useRef(null);
  const cameraSession = useRef(null);
  const micSession = useRef(null);

  const [camera, setCamera] = useState("off");
  const [mic, setMic] = useState("off");
  const [cameraError, setCameraError] = useState("");
  const [micStatus, setMicStatus] = useState("");
  const [devices, setDevices] = useState([]);
  const [source, setSource] = useState("");
  const [demo, setDemo] = useState(false);
  const [demoMedia, setDemoMedia] = useState("audio");
  const [scenario, setScenario] = useState("high");
  const [toast, setToast] = useState(null);
  const [toastHovered, setToastHovered] = useState(false);
  const [toastFocused, setToastFocused] = useState(false);

  useEffect(() => () => {
    release(cameraSession.current?.stream);
    cameraSession.current = null;
    micSession.current?.controller.abort();
    release(micSession.current?.stream);
    micSession.current = null;
  }, []);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let mounted = true;
    async function refresh() {
      try {
        const list = await media.enumerateDevices();
        if (!mounted) return;
        const cameras = list.filter(item => item.kind === "videoinput" && item.deviceId);
        setDevices(cameras);
        setSource(current => cameras.some(item => item.deviceId === current) ? current : "");
      } catch {
        // The browser can withhold device IDs until the user grants permission.
      }
    }
    refresh();
    media.addEventListener("devicechange", refresh);
    return () => {
      mounted = false;
      media.removeEventListener("devicechange", refresh);
    };
  }, [camera]);

  useEffect(() => {
    if (!demo) return;
    const timer = setTimeout(() => {
      const outcome = scenario === "quality"
        ? (demoMedia === "audio" ? "Âm thanh chưa đủ rõ" : "Hình ảnh chưa đủ rõ")
        : demoOutcomes[scenario];
      setToast({ result: scenario, title: `Mô phỏng ${demoMedia === "audio" ? "âm thanh" : "video"} · ${outcome}`, demo: true });
    }, 850);
    return () => clearTimeout(timer);
  }, [demo, demoMedia, scenario]);

  useEffect(() => {
    if (!toast || toastHovered || toastFocused) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast, toastHovered, toastFocused]);

  function clearToast() {
    setToastHovered(false);
    setToastFocused(false);
    setToast(null);
  }

  function stopCamera(message = "") {
    const current = cameraSession.current;
    cameraSession.current = null;
    release(current?.stream);
    if (video.current) video.current.srcObject = null;
    setCamera("off");
    setCameraError(message);
  }

  function stopMic(message = "") {
    const current = micSession.current;
    micSession.current = null;
    current?.controller.abort();
    release(current?.stream);
    setMic("off");
    setMicStatus(message);
    clearToast();
  }

  function stopAll() {
    stopCamera();
    stopMic();
    setDemo(false);
  }

  async function startCamera() {
    if (cameraSession.current) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setCameraError("Hãy mở trang qua HTTPS hoặc localhost để sử dụng camera.");
      return;
    }
    const current = {};
    cameraSession.current = current;
    setCameraError("");
    setCamera("opening");
    try {
      current.stream = await media.getUserMedia({
        audio: false,
        video: source ? { deviceId: { exact: source } } : { facingMode: "user" },
      });
      if (cameraSession.current !== current) {
        release(current.stream);
        return;
      }
      connect(current.stream, () => {
        if (cameraSession.current === current) stopCamera("Camera đã ngắt kết nối. Kiểm tra nguồn rồi bật lại.");
      });
      video.current.srcObject = current.stream;
      await video.current.play();
      if (cameraSession.current === current) setCamera("on");
    } catch (error) {
      if (cameraSession.current !== current) return;
      stopCamera(error.name === "NotAllowedError"
        ? "Bạn chưa cấp quyền camera. Hãy cho phép dùng camera trong cài đặt của trang rồi thử lại."
        : "Không mở được camera. Hãy kiểm tra thiết bị hoặc chọn nguồn khác.");
    }
  }

  async function startMic() {
    if (micSession.current) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setMicStatus("Hãy mở trang qua HTTPS hoặc localhost để sử dụng mic.");
      return;
    }
    if (typeof MediaRecorder !== "function" || typeof OfflineAudioContext !== "function") {
      setMicStatus("Trình duyệt này chưa hỗ trợ ghi và xử lý âm thanh trực tiếp. Hãy thử trình duyệt khác hoặc dùng demo.");
      return;
    }
    const current = { controller: new AbortController(), high: false };
    micSession.current = current;
    setMic("opening");
    setMicStatus("Đang chờ quyền sử dụng mic…");
    try {
      current.stream = await media.getUserMedia({ audio: true, video: false });
      if (micSession.current !== current) {
        release(current.stream);
        return;
      }
      connect(current.stream, () => {
        if (micSession.current === current) stopMic("Mic đã ngắt kết nối. Kiểm tra thiết bị rồi bật lại.");
      });
    } catch (error) {
      if (micSession.current !== current) return;
      stopMic(error.name === "NotAllowedError"
        ? "Bạn chưa cấp quyền mic. Hãy cho phép dùng mic trong cài đặt của trang rồi thử lại."
        : "Không mở được mic. Hãy kiểm tra thiết bị đầu vào rồi thử lại.");
      return;
    }

    setMic("on");
    setMicStatus(micMessages.listening);
    await monitorMicrophone(current.stream, current.controller.signal, result => {
      if (micSession.current !== current) return;
      if (terminalMicResults.has(result.status)) {
        stopMic(micMessages[result.status]);
        return;
      }
      setMicStatus(micMessages[result.risk ?? result.status]);
      if (result.status !== "analyzed") return;
      if (result.risk === "high" && !current.high) {
        setToast({
          result: "high",
          title: "Cảnh báo âm thanh · Nghi vấn cao",
          detail: Array.isArray(result.reason_codes) && result.reason_codes.includes("request_otp")
            ? "Yêu cầu cung cấp mã OTP."
            : "",
        });
      }
      // Quality and connection issues leave the last analyzed risk in place.
      current.high = result.risk === "high";
    });
  }

  const cameraOn = camera === "on";
  const micOn = mic === "on";
  const active = camera !== "off" || mic !== "off" || demo;
  const cameraLabel = cameraOn ? "Tắt camera" : camera === "opening" ? "Hủy mở camera" : "Bật camera";
  const micLabel = micOn ? "Tắt mic" : mic === "opening" ? "Hủy mở mic" : "Bật mic";

  return (
    <section id="kiem-tra" className="studio" aria-labelledby="live-heading">
      <header className="studio-intro">
        <h1 id="live-heading">Kiểm tra trong cuộc gọi</h1>
        <p>Nếu ai đó nhờ chuyển tiền hoặc yêu cầu mã OTP, hãy xác minh qua số quen thuộc.</p>
      </header>
      <div className="studio-card camera-card" role="group" aria-labelledby="camera-heading">
        <div className="camera-heading">
          <h2 id="camera-heading">Xem trước cuộc gọi</h2>
          {demo && <span className="demo-tag">Bản demo</span>}
        </div>
        <div className="viewfinder" data-camera={cameraOn}>
          <video ref={video} muted playsInline aria-label="Hình ảnh camera trực tiếp" />
          {!cameraOn && <div className="viewfinder-content">
            <span className="preview-symbol" aria-hidden="true"><span className="camera-icon" /></span>
            <strong>{demo ? "Đang chạy demo" : "Camera đang tắt"}</strong>
          </div>}
          <div className="camera-status-text" role="alert" aria-atomic="true">
            {toast && [toast.title, toast.detail].filter(Boolean).join(". ")}
          </div>
          {toast && <div className="camera-toast" data-result={toast.result}
            onMouseEnter={() => setToastHovered(true)} onMouseLeave={() => setToastHovered(false)}>
            <p aria-hidden="true"><strong>{toast.title}</strong>{toast.detail && <span>{toast.detail}</span>}</p>
            <button type="button" aria-label="Đóng thông báo"
              onFocus={() => setToastFocused(true)} onBlur={() => setToastFocused(false)}
              onClick={() => {
                (toast.demo ? optionsSummary : micButton).current?.focus({ preventScroll: true });
                clearToast();
              }}>×</button>
          </div>}
        </div>
        <div className="call-controls" role="group" aria-label="Điều khiển cuộc gọi">
          <button ref={micButton} type="button" className="call-control" data-on={micOn}
            disabled={demo} aria-describedby="mic-privacy"
            onClick={() => mic === "off" ? startMic() : stopMic()}>
            <span className="mic-icon" aria-hidden="true" />{micLabel}
          </button>
          <button ref={cameraButton} type="button" className="call-control" data-on={cameraOn}
            disabled={demo} aria-describedby="camera-privacy"
            onClick={() => camera === "off" ? startCamera() : stopCamera()}>
            <span className="camera-icon" aria-hidden="true" />{cameraLabel}
          </button>
          <button type="button" className="call-stop" disabled={!active} onClick={() => {
            stopAll();
            if (demo) optionsSummary.current?.focus();
            else cameraButton.current?.focus();
          }}>
            <span className="stop-icon" aria-hidden="true" />Dừng kiểm tra
          </button>
        </div>
        <div className="call-status">
          <div role="status" aria-atomic="true">
            {camera === "opening" && <p>Đang chờ quyền sử dụng camera…</p>}
            {cameraError && <p className="camera-error">{cameraError}</p>}
          </div>
          <div role="status" aria-atomic="true">
            {micStatus && <p className="mic-status">{micStatus}</p>}
          </div>
        </div>
      </div>
      <aside className="studio-sidebar" aria-label="Tùy chọn và thông tin kiểm tra">
        <details className="studio-card camera-options" open>
          <summary ref={optionsSummary}>Tùy chọn kiểm tra</summary>
          <div className="options-fields">
            <label>Nguồn camera<select value={source} disabled={demo} onChange={event => {
              if (cameraSession.current) stopCamera();
              setSource(event.target.value);
            }}>
              <option value="">Camera mặc định</option>
              {devices.map((item, index) => <option key={item.deviceId} value={item.deviceId}>{item.label || `Camera ${index + 1}`}</option>)}
            </select></label>
            <label>Loại mô phỏng<select value={demoMedia} onChange={event => {
              if (demo) clearToast();
              setDemoMedia(event.target.value);
            }}>
              <option value="audio">Âm thanh</option>
              <option value="video">Video</option>
            </select></label>
            <label>Kịch bản demo<select value={scenario} onChange={event => {
              if (demo) clearToast();
              setScenario(event.target.value);
            }}>
              {Object.entries(demoOutcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          </div>
          <button className="secondary" type="button" onClick={() => {
            stopAll();
            if (!demo) setDemo(true);
          }}>{demo ? "Dừng demo" : "Chạy demo không cần thiết bị"}</button>
        </details>
        <div className="call-information">
          <h2>Cách phiên kiểm tra hoạt động</h2>
          <p id="mic-privacy">Khi bật mic, trang gửi từng đoạn khoảng 5 giây từ mic của thiết bị lên máy chủ để phân tích. Trang không lưu bản ghi, phát lại hoặc thu trực tiếp tiếng từ ứng dụng gọi.</p>
          <p id="camera-privacy">Hình camera chỉ hiển thị trên thiết bị này. Phiên bản này chưa phân tích video trực tiếp.</p>
        </div>
      </aside>
    </section>
  );
}
