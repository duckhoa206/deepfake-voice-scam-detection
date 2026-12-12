import { useEffect, useRef } from "react";

const rainLayers = [
  { length: 8, speed: 42, opacity: .13, width: .6 },
  { length: 17, speed: 77, opacity: .19, width: .8 },
  { length: 28, speed: 120, opacity: .25, width: 1 },
];

function makeRidge(width, horizon, height, phase) {
  const path = new Path2D();
  path.moveTo(0, horizon);
  for (let x = 0; x <= width + 8; x += 8) {
    const slope = .54 + .18 * Math.sin(x / 93 + phase) + .16 * Math.sin(x / 39 - phase);
    path.lineTo(x, horizon - height * slope);
  }
  path.lineTo(width, horizon);
  path.closePath();
  return path;
}

export default function RibbonBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");
    if (!context) return;

    const theme = getComputedStyle(canvas);
    const color = name => theme.getPropertyValue(name).trim();
    const rainColor = color("--ribbon-rain");
    const windowColor = color("--ribbon-window");
    const farColor = color("--ribbon-ridge-far");
    const nearColor = color("--ribbon-ridge-near");
    const canvasColor = color("--canvas");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let width, height, horizon, ridges, ground, rain;
    let elapsed = 0;
    let previousFrame = 0;
    let frameId = 0;
    let visible = false;

    function paint(time) {
      if (!width || !height) return;
      context.clearRect(0, 0, width, height);
      context.fillStyle = farColor;
      context.fill(ridges[0]);
      context.fillStyle = nearColor;
      context.fill(ridges[1]);
      context.fillStyle = ground;
      context.fillRect(0, horizon, width, height - horizon);

      const trainLength = Math.min(154, width * .32);
      const trainX = ((time / 48 + .38) % 1) * (width + trainLength) - trainLength;
      context.fillStyle = windowColor;
      context.shadowColor = windowColor;
      context.shadowBlur = 5;
      for (let offset = 0; offset < trainLength; offset += 5) {
        if (offset % 30 !== 25) context.fillRect(trainX + offset, horizon - 2, 3, 1.5);
      }
      context.shadowBlur = 0;

      for (let index = 0; index < 4; index++) {
        const length = width * .57;
        const start = ((time * (11 + index * 2) + index * width * .37) % (width + length)) - length;
        const y = height * (.19 + index * .14);
        const haze = context.createLinearGradient(start, 0, start + length, 0);
        haze.addColorStop(0, "transparent");
        haze.addColorStop(.5, rainColor);
        haze.addColorStop(1, "transparent");
        context.beginPath();
        context.moveTo(start, y);
        context.bezierCurveTo(start + length * .32, y - 20, start + length * .65, y + 11, start + length, y - 9);
        context.strokeStyle = haze;
        context.globalAlpha = .17;
        context.lineWidth = 1;
        context.stroke();
      }

      context.strokeStyle = rainColor;
      rainLayers.forEach((layer, index) => {
        context.beginPath();
        for (const drop of rain[index]) {
          const travel = time * layer.speed;
          const x = ((drop.x + travel * .18) % (width + 32)) - 16;
          const y = ((drop.y + travel) % (height + 30)) - 15;
          context.moveTo(x, y);
          context.lineTo(x - layer.length * .18, y - layer.length);
        }
        context.globalAlpha = layer.opacity;
        context.lineWidth = layer.width;
        context.stroke();
      });
      context.globalAlpha = 1;
    }

    function resize() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;

      const scale = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      horizon = height * .79;
      ridges = [makeRidge(width, horizon, 61, 0), makeRidge(width, horizon, 34, 2.4)];
      ground = context.createLinearGradient(0, horizon, 0, height);
      ground.addColorStop(0, nearColor);
      ground.addColorStop(1, canvasColor);
      const count = Math.min(76, Math.max(15, Math.round(width * height / 14500)));
      rain = rainLayers.map((_, index) => Array.from({ length: count - index * 5 }, () => ({
        x: Math.random() * (width + 32),
        y: Math.random() * (height + 30),
      })));
      paint(elapsed);
    }

    function animate(now) {
      if (now - previousFrame >= 31) {
        elapsed += previousFrame ? Math.min((now - previousFrame) / 1000, .05) : 0;
        previousFrame = now;
        paint(elapsed);
      }
      frameId = requestAnimationFrame(animate);
    }

    function updateMotion() {
      if (!visible || document.hidden || motion.matches) {
        cancelAnimationFrame(frameId);
        frameId = 0;
        previousFrame = 0;
      } else if (!frameId) {
        frameId = requestAnimationFrame(animate);
      }
    }

    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateMotion();
    });
    visibilityObserver.observe(canvas);
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateMotion);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateMotion);
    };
  }, []);

  return <div className="ribbon-background" aria-hidden="true"><canvas ref={canvasRef} /></div>;
}
