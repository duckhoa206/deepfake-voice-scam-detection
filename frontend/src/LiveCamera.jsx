import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import AnalysisDetails, { describeReason } from "./AnalysisDetails";
import MicSignal from "./MicSignal";
import { createLiveAnalysisQueue } from "./liveAnalysis";
import {
  monitorMicrophone, openMicrophoneMeter,
  terminalMicResults,
} from "./liveAudio";
import { monitorCamera, terminalCameraResults } from "./liveVideo";
import { centerCameraRegion } from "./media";

const micMessages = {
  high: "Máy chủ phát hiện dấu hiệu rủi ro cao trong âm thanh.",
  low: "Đoạn âm thanh vừa phân tích có mức nghi vấn thấp.",
  uncertain: "Chưa thể kết luận về đoạn âm thanh vừa phân tích.",
  insufficient_quality: "Âm thanh chưa đủ rõ để đánh giá. Hãy nói gần mic hơn hoặc giảm tiếng ồn.",
  network_error: "Chưa kết nối được với máy chủ. Trang sẽ tự thử lại khi mic còn bật.",
  timeout: "Máy chủ phản hồi quá chậm. Trang sẽ thử lại với đoạn mới khi mic còn bật.",
  model_unavailable: "Mô hình âm thanh chưa sẵn sàng. Mic đã tắt và ngừng gửi âm thanh.",
  unsupported: "Tuyến phân tích âm thanh chưa khả dụng. Mic đã tắt.",
  invalid_media: "Máy chủ từ chối định dạng âm thanh. Mic đã tắt.",
  payload_too_large: "Đoạn âm thanh vượt giới hạn máy chủ. Mic đã tắt.",
  capture_error: "Chưa nhận diện được giọng nói. Hãy bật lại mic hoặc thử trình duyệt khác.",
  busy: "Máy chủ đang bận. Trang sẽ thử lại sau vài giây.",
};

const micPhases = { queued: "Đang chờ gửi đoạn", sending: "Đang phân tích đoạn" };
const cameraMessages = {
  analyzed: "Đã phân tích khung hình.",
  stalled: "Cửa sổ chia sẻ chưa cập nhật hình. Nếu Live Preview đang thu nhỏ, hãy mở lại. Trang sẽ tự phân tích khi hình thay đổi.",
  insufficient_quality: "Chưa đủ hình ảnh để đánh giá. Hãy giữ một khuôn mặt trong khung và thử tăng ánh sáng.",
  model_unavailable: "Mô hình hình ảnh chưa sẵn sàng. Có thể tiếp tục xem camera.",
  unsupported: "Tuyến phân tích hình ảnh chưa khả dụng.",
  invalid_media: "Máy chủ từ chối định dạng khung hình.",
  payload_too_large: "Khung hình vượt giới hạn máy chủ.",
  busy: "Máy chủ đang bận. Trang sẽ thử lại.",
  network_error: "Chưa kết nối được để phân tích hình ảnh. Trang sẽ thử lại.",
  timeout: "Máy chủ phản hồi quá chậm. Trang sẽ thử lại với khung hình mới.",
};
const noServerResult = new Set(["network_error", "timeout", "capture_error", "stalled"]);
const riskLabels = { low: "Nghi vấn thấp", uncertain: "Chưa thể kết luận", high: "Nghi vấn cao" };
const percent = new Intl.NumberFormat("vi-VN", { style: "percent", maximumFractionDigits: 1 });
const resultTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const historyLimit = 100;
const deepLiveCamWindowSource = "deep-live-cam-window";

function resultLabel(source, result) {
  if (result.status === "analyzed") {
    const label = riskLabels[result.risk];
    return Number.isFinite(result.score) ? `${label} (${percent.format(result.score)})` : label;
  }
  return (source === "mic" ? micMessages : cameraMessages)[result.status];
}


function release(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function connect(stream, onDisconnect) {
  const [track] = stream.getTracks();
  if (!track || track.readyState === "ended") throw new Error("Missing active media track");
  track.addEventListener("ended", onDisconnect, { once: true });
}

export default function LiveCamera({ statusTarget, navigation, liveLink }) {
  const studio = useRef(null);
  const stopButton = useRef(null);
  const video = useRef(null);
  const cameraButton = useRef(null);
  const micButton = useRef(null);
  const cameraSession = useRef(null);
  const cameraMonitor = useRef(null);
  const micSession = useRef(null);
  const historySequence = useRef(0);
  const frameSequence = useRef(0);
  const lastMicTurn = useRef(0);

  const [camera, setCamera] = useState("off");
  const [mic, setMic] = useState("off");
  const [cameraError, setCameraError] = useState("");
  const [cameraResult, setCameraResult] = useState(null);
  const [centerOnly, setCenterOnly] = useState(false);
  const [cameraGuide, setCameraGuide] = useState(null);
  const [micStatus, setMicStatus] = useState("");
  const [micProgress, setMicProgress] = useState("");
  const [micQueue, setMicQueue] = useState({ waiting: false, skipped: 0 });
  const [micCapture, setMicCapture] = useState({ phase: "unavailable" });
  const [audioResult, setAudioResult] = useState(null);
  const [analyze] = useState(createLiveAnalysisQueue);
  const [history, setHistory] = useState([]);
  const rememberResult = useCallback((source, number, result) => {
    const entry = { id: ++historySequence.current, time: new Date(), source, number, result };
    setHistory(previous => [entry, ...previous].slice(0, historyLimit));
  }, []);
  const [devices, setDevices] = useState([]);
  const [source, setSource] = useState("");
  const shareWindow = source === deepLiveCamWindowSource;
  const [cameraToast, setCameraToast] = useState(null);
  const [micToast, setMicToast] = useState(null);
  const toast = micToast ?? cameraToast;
  const [toastHovered, setToastHovered] = useState(false);
  const [toastFocused, setToastFocused] = useState(false);

  const active = camera !== "off" || mic !== "off";
  const [controlsVisible, setControlsVisible] = useState(true);

  useEffect(() => {
    if (!active || !statusTarget) return;
    let frame = 0;

    function measure() {
      frame = 0;
      const box = stopButton.current.getBoundingClientRect();
      const navBottom = navigation.current.getBoundingClientRect().bottom;
      setControlsVisible(box.top >= navBottom && box.bottom <= window.innerHeight);
    }

    function queueMeasure() {
      if (!frame) frame = requestAnimationFrame(measure);
    }

    measure();
    const observer = new ResizeObserver(queueMeasure);
    observer.observe(studio.current.parentElement);
    observer.observe(studio.current);
    observer.observe(navigation.current);
    window.addEventListener("scroll", queueMeasure, { passive: true });
    window.addEventListener("resize", queueMeasure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queueMeasure);
      window.removeEventListener("resize", queueMeasure);
    };
  }, [active, navigation, statusTarget]);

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
        setSource(current => {
          if (current === deepLiveCamWindowSource) return current;
          return cameras.some(item => item.deviceId === current) ? current : "";
        });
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
    if (!toast) {
      setToastHovered(false);
      setToastFocused(false);
      return;
    }
    if (toast.ongoing || toastHovered || toastFocused) return;
    const clearToast = toast.source === "camera" ? setCameraToast : setMicToast;
    const timer = setTimeout(() => clearToast(current => current === toast ? null : current), 8000);
    return () => clearTimeout(timer);
  }, [toast, toastHovered, toastFocused]);

  useEffect(() => {
    if (camera !== "on") return;
    const controller = new AbortController();
    cameraMonitor.current = controller;
    let highSamples = 0;
    void monitorCamera(video.current, controller.signal, analyze, result => {
      if (controller.signal.aborted) return;
      setCameraResult(result);
      rememberResult("camera", ++frameSequence.current, result);
      const high = result.status === "analyzed" && result.risk === "high";
      highSamples = high ? highSamples + 1 : 0;
      if (highSamples === 2) {
        setCameraToast({
          result: "high",
          title: "Nhiều khung hình liên tiếp có mức nghi vấn cao",
          source: "camera",
          ongoing: true,
        });
      } else if (!high) {
        setCameraToast(current => current?.ongoing ? { ...current, ongoing: false } : current);
      }
    }, { centerOnly, shareWindow });
    return () => {
      controller.abort();
      cameraMonitor.current = null;
    };
  }, [analyze, camera, centerOnly, rememberResult, shareWindow]);

  useEffect(() => {
    if (camera !== "on" || !centerOnly) return;
    const preview = video.current;
    function updateGuide() {
      const { videoWidth, videoHeight, clientWidth, clientHeight } = preview;
      if (!videoWidth || !videoHeight) return;
      const region = centerCameraRegion(videoWidth, videoHeight);
      const scale = Math.min(clientWidth / videoWidth, clientHeight / videoHeight);
      setCameraGuide({
        width: region.width * scale,
        height: region.height * scale,
        left: (clientWidth - videoWidth * scale) / 2 + region.x * scale,
        top: (clientHeight - videoHeight * scale) / 2,
      });
    }
    const observer = new ResizeObserver(updateGuide);
    observer.observe(preview);
    preview.addEventListener("resize", updateGuide);
    updateGuide();
    return () => {
      observer.disconnect();
      preview.removeEventListener("resize", updateGuide);
    };
  }, [camera, centerOnly]);

  function changeCameraRegion(event) {
    cameraMonitor.current?.abort();
    setCameraResult(null);
    setCameraGuide(null);
    setCameraToast(null);
    setCenterOnly(event.target.value === "center");
  }

  function stopCamera(message = "") {
    const current = cameraSession.current;
    cameraSession.current = null;
    cameraMonitor.current?.abort();
    release(current?.stream);
    if (video.current) video.current.srcObject = null;
    setCameraToast(null);
    setCameraResult(null);
    setCameraGuide(null);
    setCamera("off");
    setCameraError(message);
  }

  function stopMic(message = "") {
    const current = micSession.current;
    micSession.current = null;
    current?.controller.abort();
    release(current?.stream);
    setMic("off");
    setAudioResult(null);
    setMicCapture({ phase: "unavailable" });
    setMicProgress("");
    setMicQueue({ waiting: false, skipped: 0 });
    setMicStatus(message);
    setMicToast(null);
  }

  function stopAll() {
    stopCamera();
    stopMic();
  }

  function stopFromHeader() {
    const upload = document.getElementById("tai-tep");
    const uploadTop = upload.getBoundingClientRect().top;
    const keepUploadPosition = uploadTop <= statusTarget.getBoundingClientRect().bottom + 32;
    const previousScroll = window.scrollY;
    flushSync(stopAll);
    liveLink.current?.focus({ preventScroll: true });
    // Stopping can shrink the live workspace above the upload section.
    const nextScroll = keepUploadPosition
      ? window.scrollY + upload.getBoundingClientRect().top - uploadTop
      : previousScroll;
    window.scrollTo({ top: nextScroll, behavior: "instant" });
  }

  async function startCamera() {
    if (cameraSession.current) return;
    const media = navigator.mediaDevices;
    if (shareWindow && !media?.getDisplayMedia) {
      setCameraError("Không thể chia sẻ cửa sổ ở trang này. Hãy mở trang qua HTTPS hoặc localhost bằng Chrome hoặc Edge.");
      return;
    }
    if (!shareWindow && !media?.getUserMedia) {
      setCameraError("Hãy mở trang qua HTTPS hoặc localhost để sử dụng camera.");
      return;
    }
    const current = {};
    cameraSession.current = current;
    setCameraError("");
    setCameraResult(null);
    setCamera("opening");
    try {
      current.stream = shareWindow
        ? await media.getDisplayMedia({ audio: false, video: { displaySurface: "window" } })
        : await media.getUserMedia({
          audio: false,
          video: source ? { deviceId: { exact: source } } : { facingMode: "user" },
        });
      if (cameraSession.current !== current) {
        release(current.stream);
        return;
      }
      if (shareWindow) {
        const surface = current.stream.getVideoTracks()[0]?.getSettings().displaySurface;
        if (surface && surface !== "window") {
          stopCamera("Hãy chọn Cửa sổ → Live Preview trong hộp chia sẻ.");
          return;
        }
      }
      connect(current.stream, () => {
        if (cameraSession.current !== current) return;
        stopCamera(shareWindow
          ? "Đã dừng chia sẻ cửa sổ. Hãy chọn lại Live Preview để tiếp tục."
          : "Camera đã ngắt kết nối. Kiểm tra nguồn rồi bật lại.");
      });
      video.current.srcObject = current.stream;
      const playback = video.current.play();
      // A shared window can pause before the first frame arrives.
      if (shareWindow) setCamera("on");
      await playback;
      if (!shareWindow && cameraSession.current === current) setCamera("on");
    } catch (error) {
      if (cameraSession.current !== current) return;
      if (shareWindow) {
        stopCamera(error.name === "NotAllowedError"
          ? "Chưa chia sẻ cửa sổ. Hãy thử lại và chọn Live Preview."
          : "Không mở được cửa sổ chia sẻ. Hãy bật Live trong Deep-Live-Cam rồi thử lại.");
        return;
      }
      if (error.name === "NotAllowedError") {
        stopCamera("Bạn chưa cấp quyền camera. Hãy cho phép dùng camera trong cài đặt của trang rồi thử lại.");
        return;
      }
      stopCamera("Không mở được camera. Nếu Deep-Live-Cam đang dùng webcam, hãy chọn Chia sẻ cửa sổ Deep-Live-Cam.");
    }
  }

  async function startMic() {
    if (micSession.current) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setMicStatus("Hãy mở trang qua HTTPS hoặc localhost để sử dụng mic.");
      return;
    }
    if (typeof OfflineAudioContext !== "function") {
      setMicStatus("Trình duyệt này chưa hỗ trợ ghi và xử lý âm thanh trực tiếp. Hãy thử trình duyệt khác.");
      return;
    }
    const current = { controller: new AbortController(), high: false };
    current.audioContext = openMicrophoneMeter(current.controller.signal);
    const turnOffset = lastMicTurn.current;
    micSession.current = current;
    setMic("opening");
    setAudioResult(null);
    setMicCapture({ phase: "unavailable" });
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
      audioContext: current.audioContext,
      onCapture(state) {
        if (micSession.current === current) setMicCapture(state);
      },
      onQueue({ waiting, replaced }) {
        if (micSession.current !== current) return;
        setMicQueue(previous => ({ waiting, skipped: previous.skipped + Number(Boolean(replaced)) }));
      },
      onPhase(phase, segment) {
        if (micSession.current !== current) return;
        setMicProgress(`${micPhases[phase]} ${segment}…`);
      },
      onResult(result, segment, utterance) {
        if (micSession.current !== current) return;
        const turn = utterance && { ...utterance, turn: turnOffset + utterance.turn };
        if (turn) lastMicTurn.current = turn.turn;
        setMicProgress("");
        if (!noServerResult.has(result.status)) {
          rememberResult("mic", segment, { ...result, utterance: turn });
        }
        setAudioResult({ ...result, segment, utterance: turn });
        if (terminalMicResults.has(result.status)) {
          stopMic(micMessages[result.status]);
          return;
        }
        setMicStatus(micMessages[result.risk ?? result.status]);
        if (result.status !== "analyzed") return;
        if (result.risk === "high" && !current.high) {
          const reason = result.reason_codes?.[0];
          setMicToast({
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
  const cameraChecking = cameraOn && !terminalCameraResults.has(cameraResult?.status);
  const micOn = mic === "on";
  const cameraLabels = shareWindow
    ? { off: "Chia sẻ cửa sổ để phân tích", opening: "Hủy chia sẻ", on: "Dừng chia sẻ cửa sổ" }
    : { off: "Bật camera", opening: "Hủy mở camera", on: "Tắt camera" };
  const micLabel = micOn ? "Tắt mic" : mic === "opening" ? "Hủy mở mic" : "Bật mic";

  return (
    <section ref={studio} id="kiem-tra" className="workspace studio" tabIndex={-1} aria-labelledby="live-heading">
      {active && !controlsVisible && statusTarget && createPortal(
        <div className="header-session" role="group" aria-label="Phiên kiểm tra trực tiếp">
          <div className="source-states" role="status">
            {camera !== "off" && <span className="source-state" data-active={cameraOn}>
              {cameraOn ? "Camera bật" : "Đang mở camera"}
            </span>}
            {mic !== "off" && <span className="source-state" data-active={micOn}>
              {micOn ? "Mic bật" : "Đang mở mic"}
            </span>}
          </div>
          <button type="button" onClick={stopFromHeader}>Dừng kiểm tra</button>
        </div>,
        statusTarget,
      )}
      <header className="workspace-intro">
        <h2 id="live-heading">Kiểm tra trong cuộc gọi</h2>
        <p>Nếu ai đó nhờ chuyển tiền hoặc yêu cầu mã OTP, hãy xác minh qua số quen thuộc.</p>
      </header>
      <div className="camera-card" role="group" aria-labelledby="camera-heading">
        <div className="camera-heading">
          <h3 id="camera-heading">Xem trước cuộc gọi</h3>
          <div className="source-states">
            <span className="source-state" data-active={cameraOn}>
              Camera {cameraOn ? "bật" : camera === "opening" ? "đang mở" : "tắt"}
            </span>
            <span className="source-state" data-active={micOn}>
              Mic {micOn ? "bật" : mic === "opening" ? "đang mở" : "tắt"}
            </span>
          </div>
        </div>
        <div className="viewfinder" data-camera={cameraOn}>
          <video ref={video} muted playsInline aria-label="Hình ảnh camera trực tiếp" />
          {cameraOn && centerOnly && cameraGuide &&
            <div aria-hidden="true" className="camera-region-guide" style={cameraGuide} />}
          {!cameraOn && micOn && <div className="viewfinder-content">
            <MicSignal capture={micCapture} />
          </div>}
          {!cameraOn && !micOn && <div className="viewfinder-content">
            <p>Camera và mic đang tắt</p>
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
                const target = toast.source === "camera" ? cameraButton : micButton;
                target.current?.focus({ preventScroll: true });
                setToastHovered(false);
                setToastFocused(false);
                if (toast.source === "camera") setCameraToast(null);
                else setMicToast(null);
              }}>×</button>
          </div>}
        </div>
        <div className="call-controls" role="group" aria-label="Điều khiển cuộc gọi">
          <button ref={cameraButton} type="button" className="call-control camera-control" data-on={cameraOn}
            onClick={() => camera === "off" ? startCamera() : stopCamera()}>
            <span className="camera-icon" aria-hidden="true" />{cameraLabels[camera]}
          </button>
          <button ref={micButton} type="button" className="call-control" data-on={micOn}
            onClick={() => mic === "off" ? startMic() : stopMic()}>
            <span className="mic-icon" aria-hidden="true" />{micLabel}
          </button>
          <button ref={stopButton} type="button" className="call-stop" disabled={!active} onClick={() => {
            stopAll();
            cameraButton.current?.focus();
          }}>
            <span className="stop-icon" aria-hidden="true" />Dừng kiểm tra
          </button>
        </div>
        {micOn && cameraOn && <MicSignal capture={micCapture} />}
        <div className="call-status">
          <div role="status" aria-atomic="true">
            {camera === "opening" && <p>{shareWindow ? "Đang chờ chọn cửa sổ…" : "Đang chờ quyền sử dụng camera…"}</p>}
            {cameraError && <p className="camera-error">{cameraError}</p>}
          </div>
          <div role="status" aria-atomic="true">
            {micStatus && <p className="mic-status">{micStatus}</p>}
          </div>
        </div>
      </div>
      <aside className="studio-sidebar" aria-label="Tùy chọn và thông tin kiểm tra">
        <section className="surface-panel live-results" aria-labelledby="live-results-heading">
          <h3 id="live-results-heading">Kết quả</h3>
          {!cameraOn && !(micOn && (audioResult || micProgress)) && <p className="studio-empty">Chưa có kết quả</p>}
          {micOn && micProgress && <p role="status">{micProgress}</p>}
          {micOn && (micQueue.waiting || micQueue.skipped > 0) && <p role="status">
            {micQueue.waiting && "Một đoạn đang chờ gửi. "}
            {micQueue.skipped > 0 && `Đã bỏ qua ${micQueue.skipped} đoạn chờ.`}
          </p>}
          {micOn && audioResult && <div>
            <h4>Mic · Đoạn {audioResult.segment}</h4>
            {audioResult.utterance && <p>Lượt nói {audioResult.utterance.turn} · Phần {audioResult.utterance.part}</p>}
            <p>{riskLabels[audioResult.risk] ?? micMessages[audioResult.status]}</p>
            {(audioResult.status === "analyzed" || audioResult.branches) && <AnalysisDetails result={audioResult} />}
          </div>}
          {cameraOn && <div>
            <h4>Camera</h4>
            <p role="status">{centerOnly && cameraResult?.status === "insufficient_quality"
              ? "Chưa đủ hình ảnh để đánh giá. Hãy giữ trọn khuôn mặt trong khung hướng dẫn."
              : cameraResult ? cameraMessages[cameraResult.status] : cameraChecking ? "Đang kiểm tra khung hình…" : "Đang lấy khung hình…"}</p>
            {cameraResult?.status === "analyzed" && <p><strong>{resultLabel("camera", cameraResult)}</strong></p>}
          </div>}
        </section>
        <section className="live-history" aria-labelledby="live-history-heading">
          <h3 id="live-history-heading">Lịch sử kiểm tra</h3>
          <div className="history-divider" aria-hidden="true" />
          {history.length === 0 ? <p className="studio-empty">Chưa có phản hồi từ máy chủ</p> : (
            <ol aria-label="Kết quả mới nhất trước">
              {history.map(({ id, time, source, number, result }) => {
                const row = <>
                  <strong>{source === "mic" ? "Mic" : "Camera"} · {number}</strong>
                  <time dateTime={time.toISOString()}>{resultTime.format(time)}</time>
                  <span>{resultLabel(source, result)}
                    {result.utterance && ` · Lượt nói ${result.utterance.turn}, phần ${result.utterance.part}`}
                  </span>
                </>;
                return <li key={id}>
                  {source === "mic" && (result.status === "analyzed" || result.branches) ? (
                    <details>
                      <summary className="live-history-entry">{row}</summary>
                      <AnalysisDetails result={result} />
                    </details>
                  ) : <div className="live-history-entry">{row}</div>}
                </li>;
              })}
            </ol>
          )}
        </section>
        <div className="camera-options">
          <div className="options-fields">
            <label>Nguồn camera<select value={source} onChange={event => {
              stopCamera();
              setSource(event.target.value);
            }}>
              <option value="">Camera mặc định</option>
              <option value={deepLiveCamWindowSource}>Chia sẻ cửa sổ Deep-Live-Cam</option>
              {devices.map((item, index) => <option key={item.deviceId} value={item.deviceId}>{item.label || `Camera ${index + 1}`}</option>)}
            </select></label>
            <label>Vùng phân tích camera<select id="camera-analysis-region"
              value={centerOnly ? "center" : "full"} onChange={changeCameraRegion}
              aria-describedby={centerOnly ? "camera-region-help" : undefined}>
              <option value="full">Toàn khung</option>
              <option value="center">Chỉ vùng giữa</option>
            </select></label>
            {centerOnly && <p id="camera-region-help">Đặt trọn khuôn mặt trong khung hướng dẫn trên hình xem trước.</p>}
          </div>
        </div>
      </aside>
    </section>
  );
}
