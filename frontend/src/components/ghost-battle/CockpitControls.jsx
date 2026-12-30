import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createEngineAudio } from "./engineAudio";

const reduced = "(prefers-reduced-motion: reduce)";
function motionAllowed() {
  return (
    !matchMedia(reduced).matches &&
    document.documentElement.dataset.motion !== "paused"
  );
}

// The graph belongs to one cockpit, never to the field. Open it only in
// response to an explicit click. Silence is independent of the WebGL loop:
// no more frames are guaranteed after a pause, context loss or tab switch.
export function useCockpitControls(active, playing, initialMotion) {
  const [motion, setMotion] = useState(
    () => initialMotion !== false && motionAllowed(),
  );
  const [sound, setSound] = useState(false);
  const [rivals, setRivals] = useState(true);
  const [stereo, setStereo] = useState(false);
  const includeRivals = useRef(true);
  const [failed, setFailed] = useState(false);
  const engine = useRef(null);
  const running = useRef(false);
  const context = useRef(null);
  function close() {
    engine.current?.dispose();
    engine.current = null;
    context.current?.close().catch(() => {});
    context.current = null;
  }
  useLayoutEffect(() => {
    if (!active) {
      setSound(false);
      setFailed(false);
      return;
    }
    const silence = () => engine.current?.silence();
    const hide = () => {
      if (document.hidden) silence();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", silence);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", silence);
      close();
    };
  }, [active]);
  useLayoutEffect(() => {
    // The WebGL canvas has its own React root. A final frame from before
    // Pause can still arrive after the parent has silenced its audio.
    running.current = active && playing;
    if (!running.current) engine.current?.silence();
  }, [active, playing]);
  useLayoutEffect(() => {
    includeRivals.current = rivals;
    engine.current?.setRivals(rivals);
  }, [rivals]);
  useEffect(() => {
    const media = matchMedia(reduced);
    const update = () => setMotion(motionAllowed());
    media.addEventListener("change", update);
    window.addEventListener("frontwing-motion-changed", update);
    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("frontwing-motion-changed", update);
    };
  }, []);
  async function toggleSound() {
    if (context.current) {
      close();
      setSound(false);
      return;
    }
    let audio;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      audio = new Audio({ latencyHint: "interactive" });
      context.current = audio;
      setStereo(Boolean(audio.createStereoPanner));
      setSound(true);
      setFailed(false);
      await audio.resume();
      if (context.current !== audio) return;
      const graph = createEngineAudio(audio);
      graph.setRivals(includeRivals.current);
      engine.current = {
        ...graph,
        update(driver, reading, contact, field, pose, clock, scale) {
          if (running.current && !document.hidden)
            graph.update(driver, reading, contact, field, pose, clock, scale);
        },
      };
    } catch {
      if (context.current !== (audio ?? null)) return;
      close();
      setFailed(true);
      setSound(false);
    }
  }
  return {
    engine,
    motion,
    setMotion,
    sound,
    toggleSound,
    failed,
    rivals,
    setRivals,
    stereo,
  };
}

export function cockpitNote(
  { failed, sound, stereo, rivals },
  hasRpm,
  reading,
  playing,
) {
  if (failed) return "Engine sound unavailable. Tap the speaker to retry.";
  if (!hasRpm)
    return "No RPM recorded for this driver here. Engine sound is unavailable.";
  if (sound && !playing)
    return "Press Play to hear the engine follow recorded RPM and gear changes.";
  if (sound && !(reading?.rpm > 0))
    return "Sound resumes with the next recorded RPM reading.";
  if (sound && stereo && rivals)
    return "Engine audio is synthesized from recorded RPM. Up to two nearby rivals pan in stereo. Motion and kerb contact are estimated.";
  return "Head motion and kerb contact are estimated. Engine sound is synthesized from recorded telemetry.";
}

export function CockpitControls({ settings, hasRpm }) {
  const { motion, setMotion, sound, toggleSound, stereo, rivals, setRivals } =
    settings;
  return (
    <>
      <button
        type="button"
        className="cockpit-switch"
        aria-label="Head motion"
        aria-pressed={motion}
        title={
          motion ? "Steady the camera" : "Follow cornering, braking and kerbs"
        }
        onClick={() => setMotion(!motion)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 16v-4a9 9 0 0 1 17.4-3L22 17l-6 3-13-2zM20 9l-10 1 2.5 4 8.5-1M3 16l4-2" />
          {!motion && <path d="M2 2l20 20" />}
        </svg>
        <span>Motion</span>
      </button>
      <button
        type="button"
        className="cockpit-switch"
        aria-label="Engine sound"
        aria-pressed={sound}
        disabled={!sound && !hasRpm}
        title={
          sound
            ? "Mute engine"
            : hasRpm
              ? "Hear engine sound from recorded RPM"
              : "No RPM recorded"
        }
        onClick={toggleSound}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          <path
            d={sound ? "M15 8q4 4 0 8M18 5q7 7 0 14" : "M16 9l6 6m0-6-6 6"}
          />
        </svg>
        <span>Engine</span>
      </button>
      {sound && stereo && (
        <button
          type="button"
          className="cockpit-switch"
          aria-label="Rival engines"
          aria-pressed={rivals}
          title={
            rivals ? "Isolate your engine" : "Hear nearby rivals in stereo"
          }
          onClick={() => setRivals(!rivals)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6v12h3l4 3V3L6 6zm18 0v12h-3l-4 3V3l4 3z" />
            {!rivals && <path d="M2 2l20 20" />}
          </svg>
          <span>Rivals</span>
        </button>
      )}
    </>
  );
}
