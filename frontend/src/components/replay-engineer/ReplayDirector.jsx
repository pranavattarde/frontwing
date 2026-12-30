import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { directReplay, getDirectorCues } from "./director.js";
import { VoiceInput } from "./ReplayEngineer";
import { stamp } from "./evidence.js";
import { useTeamRadio } from "./LocalSpeech";

export function ReplayDirector({
  data,
  focus,
  against,
  current,
  onCue,
  onPause,
  playing,
  locked,
}) {
  const { drivers, session_id, index, moments } = data;
  const cues = useMemo(
    () =>
      getDirectorCues({ drivers, session_id, index, moments }, focus, against),
    [drivers, session_id, index, moments, focus, against],
  );
  const [command, setCommand] = useState("");
  const [answer, setAnswer] = useState(null);
  const [tour, setTour] = useState(null);
  const [narrate, setNarrate] = useState(false);
  const radio = useTeamRadio();
  const parent = useRef(null);
  const pending = useRef(null);
  const highlights = useMemo(() => {
    const clips = cues.suggestions
      .map((q) => directReplay(q, cues, 0))
      .filter((r) => Number.isFinite(r.time) && r.time < cues.end - 0.2)
      .sort((a, b) => a.time - b.time);
    return clips
      .filter((r, i) => !i || r.time - clips[i - 1].time > 1)
      .slice(0, 5);
  }, [cues]);
  function stop() {
    pending.current = null;
    setTour(null);
    radio.stop();
  }
  function show(cue, auto = false) {
    setAnswer(cue);
    if (cue.error) return;
    if (narrate) radio.read(cue.text);
    onCue(cue, auto);
  }
  function run(text) {
    if (locked) return;
    stop();
    onPause();
    const cue = directReplay(text, cues, current);
    show(cue);
  }
  function startTour() {
    stop();
    const first = highlights[0];
    if (!first) return;
    pending.current = first.time;
    setTour(highlights);
    show(first, true);
    parent.current
      ?.closest(".race-replay")
      ?.querySelector(".replay-stage")
      ?.scrollIntoView({ block: "center", behavior: "instant" });
  }
  useEffect(() => {
    if (!tour) return;
    if (locked) {
      stop();
      return;
    }
    // Let the new seek settle before advancing. The race clock only
    // advances when the selected window is loaded and visible.
    const [active, ...remaining] = tour;
    if (pending.current != null) {
      if (Math.abs(current - pending.current) > 0.25) return;
      pending.current = null;
    }
    if (current < active.time - 0.25 || current > active.time + 12) {
      stop();
      return;
    }
    const out = Math.min(
      cues.end,
      active.end ?? active.time + 4,
      active.time + 8,
    );
    if (current >= out - 0.025) {
      if (!remaining.length) {
        setTour(null);
        onPause();
        return;
      }
      pending.current = remaining[0].time;
      setTour(remaining);
      show(remaining[0], true);
    } else if (!playing) stop();
  }, [current, playing, locked, tour]);
  const stage =
    tour &&
    parent.current?.closest(".race-replay")?.querySelector(".replay-stage");
  return (
    <details
      className="re-engineer re-direct"
      ref={parent}
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          if (tour) onPause();
          stop();
        }
      }}
    >
      {stage &&
        createPortal(
          <div className="director-caption">
            <span>{tour[0].text}</span>
            <button
              type="button"
              aria-label="End highlight reel"
              onClick={() => {
                stop();
                onPause();
              }}
            >
              Stop
            </button>
          </div>,
          stage,
        )}
      <summary>
        Replay director{" "}
        <span>
          {focus} · {stamp(current)} · Find a moment
        </span>
      </summary>
      <div className="re-interior">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(command);
          }}
        >
          <label htmlFor="director-search">Where should we go?</label>
          <div className="re-ask">
            <input
              id="director-search"
              type="text"
              maxLength={200}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={
                index ? "Go to lap 5" : "Where was the biggest gain?"
              }
            />
            <button className="re-submit" disabled={locked || !command.trim()}>
              Find moment
            </button>
            {!locked && (
              <VoiceInput
                onText={(text) => {
                  setCommand(text);
                  run(text);
                }}
                onPause={onPause}
              />
            )}
          </div>
          <small>
            Search recorded timings on this device. For open questions, use
            Replay engineer.
          </small>
        </form>
        <div className="re-choices">
          {cues.suggestions.map((q) => (
            <button
              key={q}
              disabled={locked}
              type="button"
              onClick={() => {
                setCommand(q);
                run(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>
        <div className="re-choices">
          {highlights.length > 0 && (
            <button
              type="button"
              disabled={locked}
              aria-pressed={!!tour}
              onClick={() => {
                if (tour) {
                  stop();
                  onPause();
                } else startTour();
              }}
            >
              {tour ? "Stop highlights" : "Play highlights"}
            </button>
          )}
          {radio.available ? (
            <button
              type="button"
              aria-pressed={narrate}
              onClick={() => {
                if (narrate) radio.stop();
                setNarrate(!narrate);
              }}
            >
              Voice commentary
            </button>
          ) : (
            <small>Local English voice unavailable. Captions are on.</small>
          )}
        </div>
        {answer && (
          <div className="re-answer" role="status">
            {answer.error ? (
              <p>{answer.error}</p>
            ) : (
              <>
                <h3>
                  {answer.label} <span>{stamp(answer.time)}</span>
                </h3>
                <p>{answer.text}</p>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    stop();
                    onPause();
                    show(answer);
                  }}
                >
                  Return to {stamp(answer.time)}
                </button>
                {radio.available && (
                  <button
                    type="button"
                    onClick={() =>
                      radio.speaking ? radio.stop() : radio.read(answer.text)
                    }
                  >
                    {radio.speaking ? "Stop voice" : "Read aloud"}
                  </button>
                )}
              </>
            )}
            {radio.failed && <small>Voice playback unavailable.</small>}
          </div>
        )}
      </div>
    </details>
  );
}
