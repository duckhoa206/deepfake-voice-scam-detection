import { useEffect, useState } from "react";
import { extractFrames, getMediaType } from "./media";

const riskMessages = {
  high: ["Mức nghi vấn cao", "Mô hình phát hiện dấu hiệu hình ảnh có thể đã bị giả mạo."],
  uncertain: ["Chưa thể kết luận", "Dấu hiệu hình ảnh chưa đủ rõ để mô hình đưa ra đánh giá chắc chắn."],
  low: ["Mức nghi vấn thấp", "Mô hình phát hiện ít dấu hiệu bất thường. Bạn vẫn nên xác minh người gửi trước khi chuyển tiền."],
};

const resultMessages = {
  insufficient_quality: ["Chưa đủ chất lượng để đánh giá", "Hãy thử gửi ảnh hoặc clip gốc rõ hơn, có khuôn mặt nhìn thấy được."],
  model_unavailable: ["Chưa thể đánh giá deepfake", "Bản thử nghiệm đang chờ kết nối mô hình. Tệp này chưa có kết quả phân tích."],
  invalid_media: ["Không đọc được tệp", "Hãy chọn lại ảnh JPG, PNG, WebP hoặc video MP4, MOV, WebM mà trình duyệt có thể mở."],
  payload_too_large: ["Dữ liệu ảnh quá lớn", "Hãy thử chọn phiên bản tệp có dung lượng nhỏ hơn."],
  network_error: ["Không gửi được yêu cầu", "Hãy kiểm tra kết nối mạng và thử lại."],
};

export default function App() {
  const [selection, setSelection] = useState(null);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState("");

  useEffect(() => () => {
    if (selection) URL.revokeObjectURL(selection.url);
  }, [selection]);

  function selectMedia(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;

    const type = getMediaType(file);
    if (!type || !file.size) {
      setSelection(null);
      setResult({ status: "invalid_media" });
      return;
    }
    setSelection({ name: file.name, type, url: URL.createObjectURL(file) });
    setResult(null);
  }

  async function analyze(event) {
    event.preventDefault();
    if (!selection || progress) return;

    setResult(null);
    setProgress("Đang đọc tệp…");
    let frames;
    try {
      frames = await extractFrames(selection.url, selection.type);
    } catch {
      setResult({ status: "invalid_media" });
      setProgress("");
      return;
    }

    setProgress("Đang kiểm tra…");
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_type: selection.type, frames }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 413) {
        setResult({ status: "payload_too_large" });
        return;
      }
      const data = await response.json();
      if (response.ok && data.status === "analyzed" && Object.hasOwn(riskMessages, data.risk)) {
        setResult(data);
      } else if (Object.hasOwn(resultMessages, data.status)) {
        setResult(data);
      } else {
        throw new Error("Unexpected analysis response");
      }
    } catch {
      setResult({ status: "network_error" });
    } finally {
      setProgress("");
    }
  }

  const message = result?.status === "analyzed"
    ? riskMessages[result.risk]
    : resultMessages[result?.status];

  return (
    <main>
      <header className="page-header">
        <a href="/" className="brand">AI-Scam</a>
      </header>

      <div className="page-content">
        <header className="intro">
          <h1>Kiểm tra ảnh và video nghi giả mạo</h1>
          <p>Ai đó nhờ chuyển tiền qua ảnh hoặc video? Kiểm tra nội dung trước khi phản hồi.</p>
        </header>

        <div className="layout">
          <section className="panel" aria-label="Tải ảnh hoặc video">
            <form onSubmit={analyze}>
              <h2>Chọn ảnh hoặc video</h2>
              <p id="supported-formats" className="field-help">JPG, PNG, WebP · MP4, MOV, WebM</p>
              <label className="file-picker">
                <input
                  id="media-file"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
                  aria-describedby="supported-formats"
                  disabled={Boolean(progress)}
                  onChange={selectMedia}
                />
                <span>{selection ? "Đổi tệp" : "Chọn tệp"}</span>
              </label>

              {selection && (
                <figure className="preview">
                  {selection.type === "video" ? (
                    <video src={selection.url} controls preload="metadata" playsInline aria-label="Video đã chọn" />
                  ) : (
                    <img src={selection.url} alt="Ảnh đã chọn để kiểm tra" />
                  )}
                  <figcaption>{selection.name}</figcaption>
                </figure>
              )}

              <button type="submit" disabled={!selection || Boolean(progress)}>Kiểm tra tệp</button>
            </form>

            <div role="status" aria-live="polite" aria-atomic="true">
              {progress && <p className="progress">{progress}</p>}
              {message && (
                <div className="result" data-risk={result.risk}>
                  <h2>{message[0]}</h2>
                  <p>{message[1]}</p>
                </div>
              )}
            </div>
          </section>

          <aside className="verification" aria-labelledby="verify-title">
            <h2 id="verify-title">Xác minh trước khi chuyển tiền</h2>
            <p>Gọi lại cho người thân theo số quen thuộc mà bạn đã lưu. Chờ họ xác nhận yêu cầu chuyển tiền trước khi thực hiện giao dịch.</p>
            <p className="field-help">Với video, web chỉ gửi một số khung hình tới API để kiểm tra.</p>
          </aside>
        </div>
      </div>
    </main>
  );
}
