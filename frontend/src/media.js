const acceptedTypes = new Set([
  "image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm",
]);
const acceptedExtensions = /\.(?:jpe?g|png|webp|mp4|mov|webm)$/i;
const audioExtensions = /\.(?:wav|mp3|m4a|aac|ogg|opus|flac)$/i;
const maxFrameEdge = 768;
const minFrameEdge = 160;
const centerWidthFraction = 0.44;
const videoFrameCount = 6;

export function getMediaType(file) {
  if (!acceptedTypes.has(file.type) && !acceptedExtensions.test(file.name)) {
    return file.type.startsWith("audio/") || audioExtensions.test(file.name) ? "audio" : null;
  }
  return file.type.startsWith("video/") || /\.(?:mp4|mov|webm)$/i.test(file.name)
    ? "video"
    : "image";
}

function readMedia(element, eventName, start) {
  return new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timeout);
      element.removeEventListener(eventName, onReady);
      element.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    }

    const onReady = () => finish();
    const onError = () => finish(new Error("Unable to decode media"));
    const timeout = setTimeout(onError, 8000);
    element.addEventListener(eventName, onReady);
    element.addEventListener("error", onError);
    try {
      start();
    } catch (error) {
      finish(error);
    }
  });
}

export function centerCameraRegion(width, height) {
  // Keep the JPEG wide enough for the API after the long edge is resized.
  const minWidth = Math.ceil(minFrameEdge / Math.min(1, maxFrameEdge / height));
  const cropWidth = Math.min(width, Math.max(Math.round(width * centerWidthFraction), minWidth));
  return { x: Math.floor((width - cropWidth) / 2), width: cropWidth, height };
}

function encodeFrame(source, width, height, canvas, region = { x: 0, width, height }) {
  if (!width || !height) throw new Error("Invalid frame dimensions");
  const scale = Math.min(1, maxFrameEdge / Math.max(region.width, region.height));
  canvas.width = Math.max(1, Math.round(region.width * scale));
  canvas.height = Math.max(1, Math.round(region.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, region.x, 0, region.width, region.height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9).split(",", 2)[1];
}

export function captureLiveFrame(video, canvas, centerOnly = false) {
  if (!video || video.paused || video.readyState < 2) return null;
  const { videoWidth, videoHeight } = video;
  const region = centerOnly ? centerCameraRegion(videoWidth, videoHeight) : undefined;
  return encodeFrame(video, videoWidth, videoHeight, canvas, region);
}

export async function extractFrames(url, type, maxDuration = Infinity) {
  const canvas = document.createElement("canvas");
  if (type === "image") {
    const image = new Image();
    await readMedia(image, "load", () => { image.src = url; });
    return [encodeFrame(image, image.naturalWidth, image.naturalHeight, canvas)];
  }

  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    await readMedia(video, "loadeddata", () => { video.src = url; });
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error("Invalid video duration");
    }
    if (video.duration > maxDuration) throw new Error("clip_too_long");

    const frames = [];
    for (let index = 0; index < videoFrameCount; index += 1) {
      const timestamp = video.duration * (index + 0.5) / videoFrameCount;
      await readMedia(video, "seeked", () => { video.currentTime = timestamp; });
      frames.push(encodeFrame(video, video.videoWidth, video.videoHeight, canvas));
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}
