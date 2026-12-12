import { useEffect, useRef, useState } from "react";
import AnalysisDetails, { describeReason } from "./AnalysisDetails";
import MicSignal from "./MicSignal";
import { createLiveAnalysisQueue } from "./liveAnalysis";
import { monitorMicrophone } from "./liveAudio";
import { monitorCamera } from "./liveVideo";

const demoOutcomes = {
  high: "Nghi vấn cao",
  clear: "Nghi vấn thấp",
  quality: "Chưa đủ chất lượng để đánh giá",
  offline: "Mất kết nối",
};

const micMessages = {
  high: "Máy chủ phát hiện dấu hiệu rủi ro cao trong âm thanh.",
  low: "Đoạn âm thanh vừa phân tích có mức nghi vấn thấp.",
  uncertain: "Chưa thể kết luận về đoạn âm thanh vừa phân tích.",
  insufficient_quality: "Âm thanh chưa đủ rõ để đánh giá. Hãy nói gần mic hơn hoặc giảm tiếng ồn.",
  network_error: "Chưa kết nối được với máy chủ. Trang sẽ tự thử lại khi mic còn bật.",
  model_unavailable: "Mô hình âm thanh chưa sẵn sàng. Mic đã tắt và ngừng gửi âm thanh.",
  unsupported: "Máy chủ không xử lý được âm thanh. Mic đã tắt.",
  capture_error: "Trình duyệt không xử lý được bản ghi từ mic. Hãy thử trình duyệt khác hoặc dùng demo.",
  busy: "Máy chủ đang bận. Trang sẽ thử lại sau vài giây.",
};

const terminalMicResults = new Set(["model_unavailable", "unsupported", "capture_error"]);
const micPhases = { recording: "Đang thu đoạn", queued: "Đang chờ gửi đoạn", sending: "Đang gửi đoạn" };
const cameraMessages = {
  analyzed: "Đã phân tích lô khung hình.",
  insufficient_quality: "Khung hình chưa đủ rõ để phân tích.",
  model_unavailable: "Mô hình hình ảnh chưa sẵn sàng. Có thể tiếp tục xem camera.",
  unsupported: "Máy chủ không xử lý được khung hình.",
  busy: "Máy chủ đang bận. Trang sẽ thử lại.",
  network_error: "Chưa kết nối được để phân tích hình ảnh. Trang sẽ thử lại.",
};
const riskLabels = { low: "Nghi vấn thấp", uncertain: "Chưa thể kết luận", high: "Nghi vấn cao" };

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
  const cameraMonitor = useRef(null);
  const micSession = useRef(null);

  const [camera, setCamera] = useState("off");
  const [mic, setMic] = useState("off");
  const [cameraError, setCameraError] = useState("");
  const [cameraAnalysis, setCameraAnalysis] = useState(false);
  const [cameraResult, setCameraResult] = useState(null);
  const [micStatus, setMicStatus] = useState("");
  const [micProgress, setMicProgress] = useState("");
  const [micReceipt, setMicReceipt] = useState("");
  const [audioResult, setAudioResult] = useState(null);
  const [analyze] = useState(createLiveAnalysisQueue);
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
      setToast({ result: scenario, title: `Mô phỏng ${demoMedia === "audio" ? "âm thanh" : "video"}: ${outcome}`, demo: true });
    }, 850);
    return () => clearTimeout(timer);
  }, [demo, demoMedia, scenario]);

  useEffect(() => {
    if (!toast || toastHovered || toastFocused) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast, toastHovered, toastFocused]);

  useEffect(() => {
    if (camera !== "on" || !cameraAnalysis) return;
    const controller = new AbortController();
    cameraMonitor.current = controller;
    let wasHigh = false;
    void monitorCamera(video.current, controller.signal, analyze, result => {
      setCameraResult(result);
      if (result.status !== "analyzed") return;
      if (result.risk === "high" && !wasHigh) {
        setToast({ result: "high", title: "Hình ảnh có mức nghi vấn cao", source: "camera" });
      }
      wasHigh = result.risk === "high";
    });
    return () => {
      controller.abort();
      cameraMonitor.current = null;
    };
  }, [analyze, camera, cameraAnalysis]);

  function clearToast() {
    setToastHovered(false);
    setToastFocused(false);
    setToast(null);
  }

  function stopCamera(message = "") {
    const current = cameraSession.current;
    cameraSession.current = null;
    cameraMonitor.current?.abort();
    release(current?.stream);
    if (video.current) video.current.srcObject = null;
    setCamera("off");
    setCameraAnalysis(false);
    setCameraError(message);
  }

  function stopMic(message = "") {
    const current = micSession.current;
    micSession.current = null;
    current?.controller.abort();
    release(current?.stream);
    setMic("off");
    setMicProgress("");
    setMicStatus(message);
  }

  function stopAll() {
    stopCamera();
    stopMic();
    setDemo(false);
    clearToast();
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
    setCameraResult(null);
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
    setAudioResult(null);
    setMicReceipt("");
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
    setMicStatus("");
    await monitorMicrophone(current.stream, current.controller.signal, {
      analyze,
      onPhase(phase, segment) {
        if (micSession.current !== current) return;
        setMicProgress(`${micPhases[phase]} ${segment}…`);
      },
      onResult(result, segment) {
        if (micSession.current !== current) return;
        setMicProgress("");
        if (result.status !== "network_error" && result.status !== "capture_error") {
          setMicReceipt(`Máy chủ đã phản hồi đoạn ${segment}`);
        }
        if (result.status === "analyzed" || result.branches) setAudioResult({ ...result, segment });
        if (terminalMicResults.has(result.status)) {
          stopMic(micMessages[result.status]);
          return;
        }
        setMicStatus(micMessages[result.risk ?? result.status]);
        if (result.status !== "analyzed") return;
        if (result.risk === "high" && !current.high) {
          const reason = result.reason_codes?.[0];
          setToast({
            result: "high",
            title: "Âm thanh có mức nghi vấn cao",
            detail: typeof reason === "string" ? describeReason(reason) : "",
            source: "mic",
          });
        }
        current.high = result.risk === "high";
      },
    });
  }

  const cameraOn = camera === "on";
  const cameraChecking = cameraAnalysis && cameraResult?.status !== "model_unavailable" &&
    cameraResult?.status !== "unsupported";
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
          {cameraOn && <span className="camera-state" data-active={cameraChecking}>
            {cameraChecking ? "Đang kiểm tra khung hình" : "Camera đang bật"}
          </span>}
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
                const target = toast.demo ? optionsSummary : toast.source === "camera" ? cameraButton : micButton;
                target.current?.focus({ preventScroll: true });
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
        {micOn && <MicSignal stream={micSession.current?.stream} progress={micProgress} receipt={micReceipt} />}
        {!micOn && !demo && micReceipt && <p className="mic-receipt" role="status">{micReceipt}</p>}
        {cameraOn && <label className="camera-analysis-toggle">
          <input type="checkbox" checked={cameraAnalysis} aria-describedby="camera-privacy"
            onChange={event => {
              if (!event.target.checked) cameraMonitor.current?.abort();
              setCameraResult(null);
              setCameraAnalysis(event.target.checked);
            }} />
          Phân tích khung hình camera
        </label>}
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
        {!demo && (audioResult || cameraAnalysis || cameraResult) && <section className="studio-card live-results" aria-labelledby="live-results-heading">
          <h2 id="live-results-heading">Kết quả từ máy chủ</h2>
          {audioResult && <div>
            <h3>Đoạn âm thanh {audioResult.segment}</h3>
            <p>{riskLabels[audioResult.risk] ?? micMessages[audioResult.status]}</p>
            <AnalysisDetails result={audioResult} />
          </div>}
          {(cameraAnalysis || cameraResult) && <div>
            <h3>Lô khung hình camera</h3>
            <p role="status">{cameraResult ? cameraMessages[cameraResult.status] : "Đang lấy khung hình…"}</p>
            {cameraResult?.status === "analyzed" && <p><strong>{riskLabels[cameraResult.risk]}</strong>
              {Number.isFinite(cameraResult.score) && ` (${new Intl.NumberFormat("vi-VN", { style: "percent", maximumFractionDigits: 1 }).format(cameraResult.score)})`}
            </p>}
          </div>}
        </section>}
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
          <button className="secondary" type="button" aria-describedby="demo-device-help" onClick={() => {
            stopAll();
            if (!demo) setDemo(true);
          }}>{demo ? "Dừng demo" : "Chạy demo"}</button>
          <p className="demo-device-help" id="demo-device-help">Không cần bật mic hoặc camera.</p>
        </details>
        <div className="call-information">
          <h2>Cách phiên kiểm tra hoạt động</h2>
          <p id="mic-privacy">Khi bật mic, trang gửi từng đoạn khoảng 5 giây từ mic của thiết bị lên máy chủ để phân tích. Trang không lưu bản ghi, phát lại hoặc thu trực tiếp tiếng từ ứng dụng gọi.</p>
          <p id="camera-privacy">Khi chọn phân tích camera, trang gửi từng lô hai khung hình đến máy chủ. Bật camera riêng chỉ mở bản xem trước.</p>
        </div>
      </aside>
    </section>
  );
}
