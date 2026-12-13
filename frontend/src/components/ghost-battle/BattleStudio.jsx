import { useEffect, useRef, useState } from "react";
import { recordingFormat, startClip } from "./clipRecorder";
import "./battleStudio.css";

export function BattleStudio({
  title,
  clock,
  current,
  end,
  playing,
  speed,
  camera,
  ready = true,
  setCapture,
  setPlaying,
  setSpeed,
  seek,
}) {
  const [type, setType] = useState(recordingFormat);
  const active = useRef(null);
  const [duration, setDuration] = useState(5);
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
    if (!playing || camera === "map" || speed !== 1 || !ready) {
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
  }, [recording, camera, ready, speed, playing]);
  function begin() {
    const initial = clock.current;
    if (reason || active.current || end - initial < duration) return;
    setStatus("");
    setStart(initial);
    const recordingSession = startClip({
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
        seek(clock.current);
      },
      onError(message, fallback) {
        if (fallback) setType(fallback);
        active.current = null;
        setStatus(message);
        setSaving(false);
      },
      onComplete(file) {
        active.current = null;
        setClip({ url: URL.createObjectURL(file), file });
        setSaving(false);
        setStatus("Video ready · " + (file.size / 1048576).toFixed(1) + " MB");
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
            Capture the next few seconds at 1× with the selected camera, driver
            speeds and replay clock. Recording stays on this device.
          </p>
          <div className="studio-control">
            <label>
              Clip length
              <select
                disabled={recording || saving || !type}
                value={duration}
                onChange={(e) => setDuration(+e.target.value)}
              >
                {[5, 10, 15].map((n) => (
                  <option key={n} value={n}>
                    {n} seconds
                  </option>
                ))}
              </select>
            </label>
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
