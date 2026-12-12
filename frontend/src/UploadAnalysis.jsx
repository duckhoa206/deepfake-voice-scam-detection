import { useEffect, useRef, useState } from "react";
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { extractFrames, getMediaType } from "./media";
import AnalysisDetails from "./AnalysisDetails";
import { encodeAudioWav, maxAudioSeconds } from "./audio";
import "./upload.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const riskMessages = {
  high: ["Mức nghi vấn cao", "Mô hình phát hiện dấu hiệu đáng ngờ trong tệp."],
  uncertain: ["Chưa thể kết luận", "Tệp có dấu hiệu cần xác minh thêm."],
  low: ["Mức nghi vấn thấp", "Mô hình phát hiện ít dấu hiệu bất thường. Bạn vẫn nên xác minh người gửi trước khi chuyển tiền."],
};

const resultMessages = {
  insufficient_quality: ["Chưa đủ chất lượng để đánh giá", "Hãy thử gửi ảnh hoặc clip gốc rõ hơn, có khuôn mặt nhìn thấy được."],
  model_unavailable: ["Mô hình phân tích chưa sẵn sàng", "Máy chủ đã nhận yêu cầu nhưng chưa trả được kết quả. Hãy thử kiểm tra lại sau."],
  invalid_media: ["Không đọc được tệp", "Hãy chọn ảnh, video hoặc tệp âm thanh khác mà trình duyệt có thể mở."],
  payload_too_large: ["Dữ liệu ảnh quá lớn", "Hãy thử chọn phiên bản tệp có dung lượng nhỏ hơn."],
  network_error: ["Không gửi được yêu cầu", "Hãy kiểm tra kết nối mạng và thử lại."],
  busy: ["Máy chủ đang bận", "Hãy thử kiểm tra lại sau vài giây."],
  audio_decode_error: ["Không đọc được âm thanh", "Dùng tệp âm thanh mà trình duyệt hỗ trợ hoặc tắt tùy chọn gửi tiếng nếu bạn chỉ muốn kiểm tra hình ảnh trong video."],
  clip_too_long: ["Tệp dài quá 30 giây", "Cắt đoạn cần kiểm tra xuống tối đa 30 giây rồi thử lại."],
};

function getResultMessage(result) {
  if (!result) return null;
  if (result.status === "analyzed") {
    if (!result.risk_level) return riskMessages[result.risk];
    return [riskMessages[result.risk][0], "Xem điểm và dấu hiệu ghi nhận bên dưới. Hãy xác minh qua số quen thuộc trước khi chuyển tiền."];
  }
  if (result.hasAudio) {
    if (result.status === "payload_too_large") return ["Dữ liệu gửi đi quá lớn", "Hãy thử một đoạn âm thanh hoặc video ngắn hơn."];
    if (result.status === "insufficient_quality") return ["Chưa đủ chất lượng để đánh giá", "Hãy thử đoạn có giọng nói rõ hơn và ít tiếng ồn."];
    if (result.status === "invalid_media") return ["Máy chủ chưa xử lý được tệp", "Hãy thử một tệp khác. Với video, bạn có thể gửi riêng khung hình."];
  }
  return resultMessages[result.status];
}

export default function UploadAnalysis({ standalone }) {
  const workspace = useRef(null);
  const intro = useRef(null);
  const pending = useRef(null);
  const [selection, setSelection] = useState(null);
  const [includeAudio, setIncludeAudio] = useState(false);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState("");

  useGSAP(() => {
    if (standalone) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const timeline = gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: {
          trigger: intro.current,
          start: "top 90%",
          end: "clamp(top center)",
          scrub: true,
        },
      });
      timeline.fromTo(".upload-scroll-line", { scaleX: 0 }, { scaleX: 1 }, 0)
        .fromTo(".workspace-intro > :is(h2, p)", { y: 12 }, { y: 0 }, 0);

      const observer = new ResizeObserver(() => timeline.scrollTrigger.refresh());
      observer.observe(workspace.current.parentElement);
      return () => observer.disconnect();
    });
    return () => media.revert();
  }, { scope: workspace, dependencies: [standalone], revertOnUpdate: true });

  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => () => {
    if (selection) URL.revokeObjectURL(selection.url);
  }, [selection]);

  function selectMedia(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setIncludeAudio(false);

    const type = getMediaType(file);
    if (!type || !file.size) {
      setSelection(null);
      setResult({ status: "invalid_media" });
      return;
    }
    setSelection({ file, type, url: URL.createObjectURL(file) });
    setResult(null);
  }

  async function analyze(event) {
    event.preventDefault();
    if (!selection || pending.current) return;

    const controller = new AbortController();
    pending.current = controller;
    setResult(null);
    setProgress("Đang đọc tệp…");
    const hasAudio = selection.type === "audio" || (selection.type === "video" && includeAudio);
    const payload = { media_type: selection.type };
    try {
      if (selection.type !== "audio") {
        payload.frames = await extractFrames(selection.url, selection.type, hasAudio ? maxAudioSeconds : Infinity);
      }
      if (hasAudio) payload.audio_wav = await encodeAudioWav(selection.file);
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error.message === "clip_too_long" ? "clip_too_long"
        : error.message === "audio_decode_error" ? "audio_decode_error" : "invalid_media";
      setResult({ status, hasAudio });
      setProgress("");
      pending.current = null;
      return;
    }

    if (controller.signal.aborted) return;
    setProgress("Đang kiểm tra…");
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (response.status === 413) {
        setResult({ status: "payload_too_large", hasAudio });
        return;
      }
      const data = await response.json();
      const risk = data.risk_level ?? data.risk;
      if (response.ok && data.status === "analyzed" && Object.hasOwn(riskMessages, risk)) {
        const faceResult = !hasAudio && !data.branches
          ? { face_fake_score: data.score, branches: { face: "ok", voice: "absent", context: "absent" } }
          : {};
        setResult({ ...faceResult, ...data, risk });
      } else if (Object.hasOwn(resultMessages, data.status)) {
        setResult({ ...data, hasAudio });
      } else {
        throw new Error("Unexpected analysis response");
      }
    } catch {
      if (!controller.signal.aborted) setResult({ status: "network_error" });
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setProgress("");
    }
  }

  const hasBreakdown = result?.status === "analyzed" && Boolean(result.risk_level);
  const message = getResultMessage(result);
  const showOutput = Boolean(progress || (selection && message));

  return (
    <section ref={workspace} id="tai-tep" className="workspace upload-workspace" data-output={showOutput} tabIndex={-1} aria-labelledby="upload-heading">
      <header ref={intro} className="workspace-intro">
        <span className="upload-scroll-line" aria-hidden="true" />
        <h2 id="upload-heading">Kiểm tra tệp</h2>
        <p>Kiểm tra ảnh, video hoặc tin nhắn thoại trước khi làm theo yêu cầu chuyển tiền.</p>
      </header>

      <section className="surface-panel upload-panel" aria-label="Tải ảnh, video hoặc âm thanh">
        <form onSubmit={analyze}>
          <h3>Chọn ảnh, video hoặc âm thanh</h3>
          <p id="supported-formats" className="field-help">Ảnh JPG, PNG, WebP · Video MP4, MOV, WebM · Âm thanh WAV, MP3, M4A và các định dạng trình duyệt hỗ trợ</p>
          <label className="file-picker" data-selected={Boolean(selection)}>
            <input
              id="media-file"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,.wav,.mp3,.m4a,.aac,.ogg,.opus,.flac,image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,audio/*"
              aria-describedby="supported-formats"
              disabled={Boolean(progress)}
              onChange={selectMedia}
            />
            <span>{selection ? "Đổi tệp" : "Chọn tệp"}</span>
          </label>
          {!selection && message && (
            <p className="field-help" role="alert">{message[0]}. {message[1]}</p>
          )}

          {selection && (
            <figure className="preview">
              {selection.type === "video" ? (
                <video src={selection.url} controls preload="metadata" playsInline aria-label="Video đã chọn" />
              ) : selection.type === "audio" ? (
                <audio src={selection.url} controls preload="metadata" aria-label="Âm thanh đã chọn" />
              ) : (
                <img src={selection.url} alt="Ảnh đã chọn để kiểm tra" />
              )}
              <figcaption>{selection.file.name}</figcaption>
            </figure>
          )}
          {selection?.type === "video" && (
            <label className="audio-option">
              <input type="checkbox" checked={includeAudio} disabled={Boolean(progress)}
                onChange={event => { setIncludeAudio(event.target.checked); setResult(null); }} />
              Gửi kèm tiếng trong video (tối đa 30 giây)
            </label>
          )}
          {selection?.type === "audio" && <p className="field-help">Đoạn âm thanh tối đa 30 giây.</p>}

          <button type="submit" disabled={!selection || Boolean(progress)}>Kiểm tra tệp</button>
        </form>
      </section>

      <div className="upload-output" role="status">
        {progress && <p className="surface-panel">{progress}</p>}
        {showOutput && message && (
          <div className="result" data-risk={result.risk}>
            <h3>{message[0]}</h3>
            <p>{message[1]}</p>
            {hasBreakdown && <AnalysisDetails result={result} />}
          </div>
        )}
      </div>
    </section>
  );
}
