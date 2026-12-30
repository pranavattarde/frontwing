import { useEffect, useRef, useState } from "react";
import { recordingFormat, startClip, clipElapsed } from "./clipRecorder";
import "./battleStudio.css";

export function BattleStudio({
  title,
  clock,
  current,
  end,
  playing,
  speed,
  camera,
  setCamera,
  onBegin,
  ready = true,
  setCapture,
  setPlaying,
  setSpeed,
  seek,
}) {
  const [type, setType] = useState(() =>
    recordingFormat(navigator.deviceMemory <= 4 || window.innerWidth < 760),
  );
  const preferred = recordingFormat();
  const compact = recordingFormat(true);
  const active = useRef(null);
  const [duration, setDuration] = useState(5);
  const [portrait, setPortrait] = useState(false);
  const [slow, setSlow] = useState(false);
  const [audio, setAudio] = useState(false);
  const [cut, setCut] = useState("");
  const [cutAt, setCutAt] = useState(2);
  const [broadcast, setBroadcast] = useState(true);
  const slowMo = slow ? { start: 1, end: 3 } : null;
  const switched = useRef(false);
  const [start, setStart] = useState(null);
  const [clip, setClip] = useState(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const recording = start !== null;
  const remaining = Math.max(0, end - current);
  const reason = !type
    ? "Video export requires a browser with canvas recording. You can still share the moment link."
    : camera === "map"
      ? "Select a 3D camera to record a clip."
      : !ready
        ? "Wait for recorded positions to load."
        : remaining < duration
          ? "Rewind or choose a shorter duration. Only " +
            remaining.toFixed(1) +
            " s remain."
          : "";
  useEffect(
    () => () => {
      active.current?.dispose();
      active.current = null;
    },
    [],
  );
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );
  useEffect(() => {
    if (!recording) return;
    function check() {
      if (document.hidden)
        active.current?.stop(
          "Recording cancelled because playback was hidden.",
        );
    }
    document.addEventListener("visibilitychange", check);
    if (
      !playing ||
      camera === "map" ||
      (speed !== 1 && !(slow && speed === 0.5)) ||
      !ready
    ) {
      const timer = setTimeout(
        () =>
          active.current?.stop(
            "Playback was interrupted. Select a loaded 3D camera and try again.",
          ),
        550,
      );
      return () => {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", check);
      };
    }
    return () => document.removeEventListener("visibilitychange", check);
  }, [recording, camera, ready, speed, playing, slow]);
  useEffect(() => {
    if (recording && !switched.current && cut && current >= start + cutAt) {
      switched.current = true;
      setCamera(cut);
    }
  }, [recording, current, cut, cutAt, start, setCamera]);
  function begin() {
    const initial = clock.current;
    if (reason || active.current || end - initial < duration) return;
    setStatus("");
    onBegin?.();
    switched.current = false;
    setStart(initial);
    const recordingSession = startClip({
      portrait,
      audio,
      broadcast,
      slowMo,
      onRate: setSpeed,
      type,
      duration,
      title,
      initial,
      onStop() {
        setCapture(null);
        setStart(null);
        setSaving(true);
        setPlaying(false);
        setSpeed(speed);
        if (switched.current) setCamera(camera);
        seek(clock.current);
      },
      onError(message, fallback) {
        if (
          !fallback &&
          type !== compact &&
          /stalled|stopped|too long/.test(message)
        ) {
          fallback = compact;
          message += " The next take will use WebM.";
        }
        if (fallback) setType(fallback);
        active.current = null;
        setStatus(message);
        setSaving(false);
      },
      onComplete(file, meta) {
        active.current = null;
        setClip({ url: URL.createObjectURL(file), file });
        setSaving(false);
        setStatus(
          "Video ready · " +
            (file.size / 1048576).toFixed(1) +
            " MB · " +
            (meta?.audio
              ? "Engine audio"
              : audio
                ? "Silent · Engine track unavailable"
                : "Silent"),
        );
      },
    });
    active.current = recordingSession;
    setSpeed(1);
    setCapture(recordingSession);
    setPlaying(true);
  }
  async function share() {
    try {
      await navigator.share({
        files: [clip.file],
        title: "FrontWing · " + title,
      });
    } catch (error) {
      if (error.name !== "AbortError")
        setStatus("Sharing was unavailable. Download the file instead.");
    }
  }
  const canShare =
    clip && navigator.share && navigator.canShare?.({ files: [clip.file] });
  return (
    <details className="battle-studio">
      <summary>
        Battle Studio{" "}
        <span>
          {recording
            ? "Recording · " +
              Math.max(0, duration - current + start).toFixed(1) +
              " s left"
            : "Save a short replay video"}
        </span>
      </summary>
      <div className="studio-editor">
        <div>
          <p>
            {clipElapsed(duration, slowMo)} s edit ·{" "}
            {portrait ? "9:16 portrait" : "Original view"} · Rendered on this
            device. Enable cockpit engine sound before recording for audio. No
            microphone input.
          </p>
          <div className="studio-control">
            <label>
              Clip length
              <select
                disabled={recording || saving || !type}
                value={duration}
                onChange={(e) => {
                  setDuration(+e.target.value);
                  setCutAt((v) => Math.min(v, +e.target.value - 1));
                }}
              >
                {[5, 10, 15].map((n) => (
                  <option key={n} value={n}>
                    {n} seconds
                  </option>
                ))}
              </select>
            </label>
            {preferred !== compact && (
              <label>
                Encoding
                <select
                  aria-label="Encoding"
                  disabled={recording || saving}
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  <option value={preferred}>MP4</option>
                  <option value={compact}>WebM</option>
                </select>
              </label>
            )}
            <label>
              Frame
              <select
                aria-label="Video frame"
                value={portrait ? "portrait" : "view"}
                disabled={recording || saving}
                onChange={(e) => setPortrait(e.target.value === "portrait")}
              >
                <option value="view">Original</option>
                <option value="portrait">Portrait 9:16</option>
              </select>
            </label>
            <label>
              Camera cut
              <select
                disabled={recording || saving || audio}
                value={cut}
                onChange={(e) => setCut(e.target.value)}
              >
                <option value="">Hold shot</option>
                <option value="trackside">Trackside</option>
                <option value="follow">Chase</option>
                <option value="onboard">Onboard</option>
                <option value="circuit">Circuit</option>
              </select>
            </label>
            {cut && (
              <label>
                Cut after
                <select
                  disabled={recording || saving}
                  value={cutAt}
                  onChange={(e) => setCutAt(+e.target.value)}
                >
                  {Array.from({ length: duration - 1 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1} s
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="studio-control edit-options">
            {[
              [broadcast, setBroadcast, "Broadcast titles"],
              [slow, setSlow, "Half speed from 1 to 3 s"],
              [audio, setAudio, "Engine audio"],
            ].map(([on, change, label]) => (
              <button
                key={label}
                type="button"
                disabled={recording || saving}
                aria-pressed={on}
                onClick={() => {
                  change(!on);
                  if (change === setAudio && !on) setCut("");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {audio && (
            <p>
              Audio keeps the cockpit camera for the whole clip. Missing audio
              or unsupported formats produce a silent clip.
            </p>
          )}
          <div className="studio-control">
            {recording ? (
              <button
                type="button"
                onClick={() => active.current?.stop("Recording cancelled.")}
              >
                Cancel recording
              </button>
            ) : (
              <button
                className="studio-start"
                type="button"
                disabled={Boolean(reason) || saving}
                onClick={begin}
              >
                {saving ? "Encoding…" : "Record clip"}
              </button>
            )}
          </div>
          {recording ? (
            <progress
              aria-label="Recording progress"
              max={duration}
              value={Math.max(0, current - start)}
            />
          ) : (
            <p role="status">
              {[status, !saving && reason].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {clip && !recording && !saving && (
          <div className="studio-result">
            <video
              key={clip.url}
              aria-label="Recorded clip"
              src={clip.url}
              controls
              playsInline
              preload="metadata"
            />
            <div className="studio-control">
              <a href={clip.url} download={clip.file.name}>
                Download video
              </a>
              {canShare && (
                <button type="button" onClick={share}>
                  Share video
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setClip(null);
                  setStatus("");
                }}
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
