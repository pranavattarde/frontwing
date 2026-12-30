import { activeAt, elapsed } from "./replayDirection.js";
import { sampleAtTime } from "./replayMath.js";

const formats = [
  "video/mp4;codecs=avc1.42E028",
  "video/mp4",
  "video/webm;codecs=vp8",
  "video/webm",
];

const audioFormats = [
  "video/mp4;codecs=avc1.42E028,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

// A half-speed interval adds one second of video per second of race time.
// The source clock, telemetry and all clip boundaries stay in race seconds.
export function clipElapsed(seconds, slowMo) {
  if (
    !Number.isFinite(slowMo?.start) ||
    !Number.isFinite(slowMo.end) ||
    slowMo.start < 0 ||
    slowMo.end <= slowMo.start
  )
    return seconds;
  return seconds + Math.max(0, Math.min(seconds, slowMo.end) - slowMo.start);
}

export function recordingFormat(preferWebM = false) {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof HTMLCanvasElement === "undefined" ||
    typeof HTMLCanvasElement.prototype.captureStream !== "function"
  )
    return null;
  const supported = formats.filter((format) =>
    MediaRecorder.isTypeSupported?.(format),
  );
  return (
    (preferWebM && supported.find((f) => f.startsWith("video/webm"))) ||
    supported[0] ||
    null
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

function dimensions(canvas, portrait) {
  if (portrait) return { width: 720, height: 1280 };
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

function readout(ctx, motion, t, x, width, y, panel = 0) {
  if (!motion) return;
  const d = motion.driver;
  const time = elapsed(motion, t);
  const valid = activeAt(motion, time);
  const sample = sampleAtTime(
    d.car_samples?.length ? d.car_samples : d.telemetry,
    time,
  );
  const colour = d.team_color || "#9a9eae";
  const code = d.label || d.code;
  const speed = Number.isFinite(sample?.s)
    ? Math.round(sample.s) + " km/h"
    : "";
  const gear = Number.isFinite(sample?.g) ? "G" + sample.g : "";
  const inputs = sample?.br
    ? "BRAKE"
    : Number.isFinite(sample?.th)
      ? Math.round(sample.th) + "% THR"
      : "";
  const reading = valid
    ? [speed, gear, inputs].filter(Boolean).join("   ") ||
      "Telemetry unavailable"
    : "Position unavailable";
  if (panel >= 178) {
    const middle = y + panel / 2;
    const font = Math.min(96, Math.floor(panel / 3.6));
    ctx.fillStyle = colour;
    ctx.font = "italic 900 " + font + "px Arial, sans-serif";
    ctx.fillText(code, x, middle + 0.18 * font, width * 0.44);
    ctx.fillStyle = "#f9f8f5";
    ctx.textAlign = "right";
    ctx.font = "italic 800 " + Math.round(font * 0.76) + "px Arial, sans-serif";
    ctx.fillText(
      valid ? speed : "",
      x + width,
      middle + 0.18 * font,
      width * 0.51,
    );
    ctx.font = "bold 26px monospace";
    const rpm =
      Number.isFinite(sample?.rpm) && sample.rpm > 0
        ? Math.round(sample.rpm) + " RPM"
        : "";
    ctx.fillText(
      valid && speed
        ? [gear, inputs, rpm].filter(Boolean).join("   ")
        : reading,
      x + width,
      middle + font * 0.95,
      width,
    );
    ctx.textAlign = "left";
    ctx.fillStyle = colour;
    ctx.fillRect(x, middle + 0.4 * font, width, 4);
    return;
  }
  if (panel) y += (panel - 62) / 2;
  ctx.fillStyle = colour;
  ctx.fillRect(x, y - 3, width - 10, 4);
  ctx.fillStyle = "#f9f8f5";
  ctx.font = "italic 800 26px Arial, sans-serif";
  ctx.fillText(code, x, y + 39, 102);
  ctx.font = "bold 20px Arial, sans-serif";
  ctx.fillText(
    reading,
    x + Math.min(112, Math.ceil(ctx.measureText(code).width * 1.36) + 18),
    y + 38,
    width - 125,
  );
}

function compose(ctx, source, frame, edit) {
  const { title, broadcast, portrait, seconds, length, slow } = edit;
  const { width, height } = ctx.canvas;
  const split = portrait && frame.second;
  const available = height - (split ? 224 : 136);
  const scale = Math.min(width / source.width, available / source.height);
  const w = source.width * scale,
    h = source.height * scale;
  ctx.fillStyle = "#101219";
  ctx.fillRect(0, 0, width, height);
  const gap = height - 64 - h;
  const top = 64 + (split ? gap / 2 : portrait ? 0 : (gap - 72) / 2);
  ctx.drawImage(source, (width - w) / 2, top, w, h);
  ctx.fillStyle = "#ce201e";
  ctx.fillRect(0, 0, 159, 64);
  ctx.fillStyle = "#f9f8f5";
  ctx.font = "italic 900 27px Arial, sans-serif";
  ctx.fillText("FrontWing", 12, 41, 133);
  // Opening and closing slates live entirely inside the timing rail so the
  // first and last frames of a five-second cut still show the full circuit.
  if (broadcast) {
    const a = frame.first.driver,
      b = frame.second?.driver;
    const marks = [a.label || a.code, b?.label || b?.code].filter(Boolean);
    const intro = seconds < 1.15,
      outro = length - seconds < 1;
    const kicker = [
      intro ? marks.join("  /  ") : outro ? "END OF REPLAY" : null,
      slow ? "0.5× REPLAY" : null,
    ]
      .filter(Boolean)
      .join("    ");
    ctx.fillStyle = "#222838";
    ctx.fillRect(159, 60, width - 159, 4);
    ctx.fillStyle = "#ec3e32";
    ctx.fillRect(159, 60, (width - 159) * Math.min(1, seconds / length), 4);
    if (kicker) {
      ctx.fillStyle = "#e2e4eb";
      ctx.font = "bold 14px monospace";
      ctx.fillText(kicker, 180, 20, width - 370);
    }
    ctx.fillStyle = "#f9f8f5";
    ctx.font = "italic 800 23px Arial, sans-serif";
    ctx.fillText(title, 180, kicker ? 48 : 40, width - 370);
  } else {
    ctx.font = "bold 24px Arial, sans-serif";
    ctx.fillText(title, 180, 41, width - 370);
  }
  ctx.font = "bold 22px monospace";
  ctx.textAlign = "right";
  ctx.fillText(timer(frame.time), width - 20, 41);
  ctx.textAlign = "left";
  if (portrait) {
    if (split)
      readout(ctx, frame.first, frame.time, 24, width - 48, 64, gap / 2);
    readout(
      ctx,
      frame.second || frame.first,
      frame.time,
      24,
      width - 48,
      top + h,
      split ? gap / 2 : gap,
    );
    return;
  }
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
  audio = false,
  portrait = false,
  broadcast = true,
  slowMo,
  onRate,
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
  let size = 0,
    rate = 1,
    tap,
    recordedAudio = false;
  const edit =
    onRate && clipElapsed(duration, slowMo) > duration ? slowMo : null;
  const length = clipElapsed(duration, edit);
  const chunks = [];
  const cleanup = () => {
    clearTimeout(watchdog);
    if (recorder) {
      recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
    }
    stream?.getTracks().forEach((track) => {
      if (track !== tap?.track) track.stop();
    });
    tap?.release();
    tap = null;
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
  function encode(choices) {
    // Some devices advertise H.264 but cannot allocate that encoder at
    // this resolution. Try the next supported codec on the same stream.
    for (const mimeType of choices) {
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
    return null;
  }
  function startRecorder(engine) {
    if (audio) {
      try {
        tap = engine?.recordTap?.();
        if (tap) {
          stream.addTrack(tap.track);
          const result = encode(audioFormats.slice(formats.indexOf(type)));
          if (result) {
            recordedAudio = true;
            return result;
          }
        }
      } catch {
        // Optional Web Audio routing can fail independently of video capture.
      }
      if (tap) {
        stream.removeTrack?.(tap.track);
        tap.release();
        tap = null;
      }
    }
    const silent = encode(formats.slice(formats.indexOf(type)));
    if (!silent) throw new Error("Video encoder unavailable");
    return silent;
  }
  function draw(frame) {
    if (stopping || disposed) return;
    const { canvas, time } = frame;
    if (!canvas.width || !canvas.height) return;
    const now = performance.now();
    const offset = Math.max(0, time - initial);
    const seconds = clipElapsed(offset, edit);
    if (
      time < previous - 0.002 ||
      (first != null &&
        Math.abs(seconds - first - (now - startedAt) / 1000) > 1.8)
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
        const { width, height } = dimensions(canvas, portrait);
        surface.width = width;
        surface.height = height;
        ctx = surface.getContext("2d", { alpha: false });
        stream = surface.captureStream(30);
        recorder = startRecorder(frame.engine);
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
                (f) =>
                  f.startsWith("video/webm") &&
                  MediaRecorder.isTypeSupported(f),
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
          onComplete(file, { audio: recordedAudio });
        };
        first = seconds;
        startedAt = now;
      }
      const next = edit && offset >= edit.start && offset < edit.end ? 0.5 : 1;
      if (rate !== next) {
        rate = next;
        onRate(rate);
      }
      compose(ctx, canvas, frame, {
        title,
        broadcast,
        portrait,
        seconds,
        length,
        slow: rate === 0.5,
      });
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
