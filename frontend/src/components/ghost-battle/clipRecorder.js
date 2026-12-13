import { activeAt, elapsed } from "./replayDirection.js";
import { sampleAtTime } from "./replayMath.js";

const formats = [
  "video/mp4;codecs=avc1.42E028",
  "video/mp4",
  "video/webm;codecs=vp8",
  "video/webm",
];

export function recordingFormat() {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof HTMLCanvasElement === "undefined" ||
    typeof HTMLCanvasElement.prototype.captureStream !== "function"
  )
    return null;
  return (
    formats.find((format) => MediaRecorder.isTypeSupported?.(format)) || null
  );
}

function timer(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  return (
    Math.floor(ms / 60000) +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}

function dimensions(canvas) {
  // Keep the full viewport, even for a narrow phone. The bars occupy
  // dedicated pixels rather than covering the steering wheel or rear wing.
  const aspect = canvas.width / canvas.height;
  const width =
    aspect < 1
      ? 720
      : Math.min(1280, Math.max(960, 2 * Math.round(canvas.width / 2)));
  const sceneHeight = Math.max(
    240,
    Math.min(960, 2 * Math.round(width / aspect / 2)),
  );
  return { width, sceneHeight, height: sceneHeight + 136 };
}

function readout(ctx, motion, t, x, width, y) {
  if (!motion) return;
  const d = motion.driver;
  const time = elapsed(motion, t);
  const valid = activeAt(motion, time);
  const sample = sampleAtTime(
    d.car_samples?.length ? d.car_samples : d.telemetry,
    time,
  );
  ctx.fillStyle = d.team_color || "#9a9eae";
  ctx.fillRect(x, y - 3, width - 10, 4);
  ctx.fillStyle = "#f9f8f5";
  ctx.font = "italic 800 26px Arial, sans-serif";
  const code = d.label || d.code;
  ctx.fillText(code, x, y + 39, 102);
  const speed = Number.isFinite(sample?.s)
    ? Math.round(sample.s) + " km/h"
    : "";
  const gear = Number.isFinite(sample?.g) ? "G" + sample.g : "";
  const inputs = sample?.br
    ? "BRAKE"
    : Number.isFinite(sample?.th)
      ? Math.round(sample.th) + "% THR"
      : "";
  ctx.font = "bold 20px Arial, sans-serif";
  const reading = valid
    ? [speed, gear, inputs].filter(Boolean).join("   ") ||
      "Telemetry unavailable"
    : "Position unavailable";
  ctx.fillText(
    reading,
    x + Math.min(112, Math.ceil(ctx.measureText(code).width * 1.36) + 18),
    y + 38,
    width - 125,
  );
}

function compose(ctx, source, frame, title) {
  const { width, height } = ctx.canvas;
  const scale = Math.min(width / source.width, (height - 136) / source.height);
  const w = source.width * scale,
    h = source.height * scale;
  ctx.fillStyle = "#101219";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, (width - w) / 2, 64 + (height - 136 - h) / 2, w, h);
  ctx.fillStyle = "#ce201e";
  ctx.fillRect(0, 0, 159, 64);
  ctx.fillStyle = "#f9f8f5";
  ctx.font = "italic 900 27px Arial, sans-serif";
  ctx.fillText("FrontWing", 12, 41, 133);
  ctx.font = "bold 24px Arial, sans-serif";
  ctx.fillText(title, 180, 41, width - 370);
  ctx.font = "bold 22px monospace";
  ctx.textAlign = "right";
  ctx.fillText(timer(frame.time), width - 20, 41);
  ctx.textAlign = "left";
  const half = (width - 30) / 2;
  readout(ctx, frame.first, frame.time, 20, half, height - 69);
  readout(ctx, frame.second, frame.time, 20 + half, half, height - 69);
}

// Called directly after rendering the scene, before the browser discards
// its WebGL drawing buffer. Only the composited stream is encoded.
export function startClip({
  type,
  duration,
  title,
  initial,
  onComplete,
  onError,
  onStop,
}) {
  let stream,
    recorder,
    ctx,
    watchdog,
    stopping = false,
    disposed = false;
  let previous = initial,
    first,
    startedAt,
    frames = 0,
    lastDraw = -Infinity;
  let size = 0;
  const chunks = [];
  const cleanup = () => {
    clearTimeout(watchdog);
    if (recorder) {
      recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
    }
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    ctx = null;
  };
  function stop(reason, fallback) {
    if (stopping) return;
    stopping = true;
    clearTimeout(watchdog);
    if (!disposed) onStop();
    if (reason || disposed) {
      cleanup();
      if (!disposed) onError(reason, fallback);
      return;
    }
    if (recorder?.state === "recording") {
      watchdog = setTimeout(() => {
        cleanup();
        if (!disposed) onError("Encoding took too long. Try a shorter clip.");
      }, 7000);
      recorder.stop();
    } else {
      cleanup();
      if (!disposed) onError("Recording stopped before a clip was ready.");
    }
  }
  watchdog = setTimeout(
    () =>
      stop(
        "No 3D frames arrived. Choose a loaded replay camera and try again.",
      ),
    8000,
  );
  function startRecorder() {
    // Some devices advertise H.264 but cannot allocate that encoder at
    // this resolution. Try the next supported codec on the same stream.
    for (const mimeType of formats.slice(formats.indexOf(type))) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        const candidate = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 4000000,
        });
        candidate.start(1000);
        return candidate;
      } catch {
        continue;
      }
    }
    throw new Error("Video encoder unavailable");
  }
  function draw(frame) {
    if (stopping || disposed) return;
    const { canvas, time } = frame;
    if (!canvas.width || !canvas.height) return;
    const now = performance.now();
    if (
      time < previous - 0.002 ||
      (first != null && Math.abs(time - first - (now - startedAt) / 1000) > 1.8)
    ) {
      stop(
        "Playback jumped or stalled. Set a new start point and record again.",
      );
      return;
    }
    if (now - lastDraw < 1000 / 30 && time - initial < duration) return;
    if (frames && time === previous) return;
    previous = time;
    if (!frame.first || !activeAt(frame.first, elapsed(frame.first, time))) {
      stop(
        "No recorded position for the selected car here. Choose another driver or moment.",
      );
      return;
    }
    try {
      if (!ctx) {
        const surface = document.createElement("canvas");
        const { width, height } = dimensions(canvas);
        surface.width = width;
        surface.height = height;
        ctx = surface.getContext("2d", { alpha: false });
        stream = surface.captureStream(30);
        recorder = startRecorder();
        recorder.ondataavailable = (event) => {
          if (disposed || !event.data.size) return;
          size += event.data.size;
          if (size > 32 * 1024 * 1024) {
            stop(
              "The clip reached the file size limit. Select a shorter duration.",
            );
            return;
          }
          chunks.push(event.data);
        };
        recorder.onerror = () => {
          // A later hardware error cannot be retried mid-clip without
          // losing footage. Offer WebM on the next take instead.
          const fallback = recorder.mimeType.startsWith("video/mp4")
            ? formats.find(
                (f) => f.startsWith("video/webm") && MediaRecorder.isTypeSupported(f),
              )
            : null;
          stop(
            fallback
              ? "MP4 encoding failed. Record again to use WebM."
              : "Video encoding failed. Try a different browser.",
            fallback,
          );
        };
        recorder.onstop = () => {
          if (!stopping) {
            stop("Video encoding was interrupted. Please retry.");
            return;
          }
          cleanup();
          if (disposed) return;
          if (!chunks.length || frames < 2 || size > 32 * 1024 * 1024) {
            onError("No usable video was captured. Please retry.");
            return;
          }
          const mime = recorder.mimeType.split(";")[0];
          const file = new File(
            chunks,
            "FrontWing-" +
              Math.round(initial * 1000) +
              "ms." +
              (mime === "video/mp4" ? "mp4" : "webm"),
            { type: mime },
          );
          onComplete(file);
        };
        first = time;
        startedAt = now;
      }
      compose(ctx, canvas, frame, title);
      frames++;
      lastDraw = now;
      clearTimeout(watchdog);
      watchdog = setTimeout(
        () =>
          stop("Playback stopped. Resume a recorded segment and try again."),
        3500,
      );
      if (time - initial >= duration - 0.02) stop();
    } catch {
      stop(
        "This browser cannot record the current camera. Try a different browser or share the replay link.",
      );
    }
  }
  return {
    draw,
    stop,
    dispose() {
      disposed = true;
      if (!stopping) stop();
      else cleanup();
    },
  };
}
