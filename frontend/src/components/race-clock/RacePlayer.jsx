import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Lettering } from "../studio/Lettering";
import { BattleModes } from "../ghost-battle/BattleModes";
import { PedalMeter } from "../ghost-battle/PedalMeter";
import { SessionWorkspace } from "../SessionWorkspace";
import { LoadStatus } from "../RaceEvidence";
import { MomentActions } from "../paddock/MomentActions";
import { sceneFrom, sceneUrl } from "../paddock/preferences";
import { fetchGhostBattleRoster } from "@/lib/api";
import { useRaceData } from "@/lib/raceEvidence";
import { CircuitCanvas3D } from "../ghost-battle/CircuitCanvas3D";
import { BattleStudio } from "../ghost-battle/BattleStudio";
import { TelemetryAnalysis } from "../ghost-battle/TelemetryAnalysis";
import { ReplayEngineer } from "../replay-engineer/ReplayEngineer";
import { ReplayDirector } from "../replay-engineer/ReplayDirector";
import { lapClock } from "../ghost-battle/RaceReplayDesk";
import { sampleAtTime } from "../ghost-battle/replayMath";
import { raceIndex, lapAt, raceUrl, timingAt } from "./raceTime";
import { readRecording, useRaceStream } from "./useRaceStream";
import "./race-clock.css";

const clockLabel = (n) => (Number.isFinite(n) ? lapClock(n) : "—");
const show = (n, suffix = "") =>
  Number.isFinite(n) ? Math.round(n) + suffix : "—";
const initialCode = (drivers, preferred) =>
  drivers.some((d) => d.code === preferred) ? preferred : drivers[0]?.code;

function Tower({ index, drivers, t, focus, setFocus, playing }) {
  const feed = new Map(drivers.map((d) => [d.code, d]));
  const rows = timingAt(index, t);
  const car = feed.get(focus);
  const lap = lapAt(index, focus, t);
  const r = sampleAtTime(car?.car_samples, t);
  const telemetry = [
    ["Speed", show(r?.s), "km/h"],
    ["Throttle", show(r?.th), "%"],
    ["Brake", r?.br == null ? "—" : r.br ? "On" : "Off"],
    ["Gear", show(r?.g)],
    ["RPM", show(r?.rpm)],
    ["Accel.", r?.accel == null ? "—" : r.accel.toFixed(1), "m/s²"],
  ];
  const last = rows.find((row) => row.code === focus)?.line;
  return (
    <aside className="clock-tower" aria-label="Race order and telemetry">
      <div className="clock-tower-head">
        <p className="desk-rubric">
          {focus || "Field"} / {lap ? "Lap " + lap.lap : "Between recordings"}
        </p>
        <strong>{car?.name || "Timing only"}</strong>
      </div>
      <dl>
        {telemetry.map(([s, v, unit]) => (
          <div key={s}>
            <dt>{s}</dt>
            <dd>
              {v}
              {unit && v !== "—" && <small> {unit}</small>}
              <PedalMeter label={s} sample={r} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="clock-splits">
        {last
          ? "Last lap " + last.lap + " · " + clockLabel(last.duration)
          : "No completed lap yet"}
        <div>
          {[0, 1, 2].map((i) => (
            <span key={i}>
              S{i + 1} {last?.sectors?.[i]?.toFixed(3) ?? "—"}
            </span>
          ))}
        </div>
      </div>
      <div
        className="clock-scroll"
        tabIndex={0}
        aria-label="Field at last crossing"
      >
        <table>
          <caption>Last crossing order · grid before first crossing</caption>
          <thead>
            <tr>
              {["Pos", "Car", "Lap", "Gap*", "Tyre", "km/h", "Gear"].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ code, line, lap: lapNow, gap, grid }, i) => {
              const d = feed.get(code),
                v = sampleAtTime(d?.car_samples, t);
              return (
                <tr key={code} aria-current={focus === code}>
                  <td>{line ? i + 1 : grid || "—"}</td>
                  <th>
                    <button
                      disabled={!d}
                      type="button"
                      onClick={() => setFocus(code)}
                    >
                      {code}
                    </button>
                  </th>
                  <td>{lapNow?.lap ?? "—"}</td>
                  <td>
                    {gap == null
                      ? "—"
                      : gap === 0
                        ? "Leader"
                        : "+" + gap.toFixed(3)}
                  </td>
                  <td title={lapNow?.compound}>
                    {lapNow?.compound?.slice(0, 1) || "—"} {lapNow?.age ?? ""}
                    {lapNow?.in ? " PIT" : ""}
                  </td>
                  <td>{show(v?.s)}</td>
                  <td>{show(v?.g)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small>
        * Gap to the first driver across the same lap line.{" "}
        {playing
          ? "Select a car to follow it."
          : "Missing signals are shown as dashes."}
      </small>
    </aside>
  );
}

function RaceClock({ session, index, refresh }) {
  const [query] = useSearchParams();
  const { manifest, jumps } = index;
  const end = manifest.duration_s;
  const limit = (t) => Math.min(Math.max(0, t), end);
  const [scene, setScene] = useState(() => sceneFrom(query));
  const [focus, setFocus] = useState(
    () =>
      query.get("driver") ||
      [...index.entries.values()].find((d) => Number(d.grid_position) === 1)
        ?.code ||
      jumps[0]?.driver,
  );
  const [camera, setCamera] = useState(query.get("view") || "follow");
  const [current, setCurrent] = useState(() => {
    const requested = Number(query.get("lap"));
    const lap =
      index.byDriver.get(focus)?.find((l) => l.lap === requested) ||
      jumps.find((l) => l.lap === requested);
    return limit(lap?.start ?? (Number(query.get("t")) || 0));
  });
  const [speed, setSpeed] = useState(1);
  const [play, setPlay] = useState(false);
  const [capture, setCapture] = useState(null);
  const clock = useRef(current);
  const stream = useRaceStream(index, current, play, speed);
  const playing = play && stream.ready;
  const data = stream.data,
    drivers = stream.drivers;
  const selected = initialCode(drivers, focus || index.jumps[0]?.driver);
  const engineering = useMemo(
    () => ({
      session_id: session.id,
      year: session.year,
      grand_prix: session.name,
      drivers: drivers.map((d) => ({
        ...d,
        lap_number: lapAt(index, d.code, current)?.lap,
      })),
    }),
    [session, index, drivers, current],
  );
  const record = useRaceData(encodeURIComponent(session.id) + "/evidence");
  const raceLap =
    jumps.findLast((l) => l.start <= current)?.lap ?? jumps[0].lap;
  const focusLaps = index.byDriver.get(selected || focus);
  const currentLap = lapAt(index, selected || focus, current)?.lap ?? raceLap;
  function goTo(code, t) {
    setFocus(code);
    seek(t);
  }
  function seek(t, stop = true) {
    if (stop) setPlay(false);
    clock.current = limit(t);
    setCurrent(clock.current);
  }
  useEffect(() => {
    // Also pause when backgrounded while waiting for the next interval.
    if (!play) return;
    const pause = () => {
      setPlay(false);
      setCurrent(clock.current);
    };
    const visibility = () => {
      if (document.hidden) pause();
    };
    const motion = (e) => {
      if (e.detail?.paused) pause();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("frontwing-motion-changed", motion);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("frontwing-motion-changed", motion);
    };
  }, [play]);
  useEffect(() => {
    if (!playing) return;
    let raf,
      prev = 0,
      published = 0;
    function tick(now) {
      const target = Math.min(
        end,
        clock.current + (prev ? (now - prev) * 0.001 * speed : 0),
      );
      clock.current = target;
      prev = now;
      if (now - published > 75 || target >= end || target >= data.end) {
        setCurrent(target);
        published = now;
      }
      if (target >= end) {
        setPlay(false);
        return;
      }
      if (target < data.end) raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, data, end]);
  return (
    <section className="race-replay race-clock" aria-label="Race Time Machine">
      <header className="clock-header">
        <div>
          <p className="desk-rubric">Full race replay</p>
          <h2>
            <Lettering>Race</Lettering>{" "}
            <em>
              <Lettering delay={50}>Time Machine</Lettering>
            </em>
          </h2>
        </div>
        <label>
          {selected || focus} · Jump to lap
          <select
            aria-label="Jump to lap"
            value={currentLap}
            onChange={(e) =>
              seek(
                (
                  focusLaps?.find((l) => l.lap === Number(e.target.value)) ||
                  jumps.find((l) => l.lap === Number(e.target.value))
                ).start,
              )
            }
          >
            {jumps.map((l) => (
              <option key={l.lap} value={l.lap}>
                {l.lap} / {jumps.at(-1).lap}
                {focusLaps && !focusLaps.some((r) => r.lap === l.lap)
                  ? " · field"
                  : ""}
              </option>
            ))}
          </select>
        </label>
        <MomentActions
          href={sceneUrl(
            raceUrl(session.id, current, selected || focus || "", camera),
            scene,
          )}
          label={
            session.year +
            " " +
            session.name +
            " · Lap " +
            currentLap +
            " · " +
            (selected || focus || "Field") +
            " · " +
            lapClock(current)
          }
          pause={() => setPlay(false)}
        />
      </header>
      <div className="replay-desk">
        <div className="replay-driving-view">
          {drivers.length ? (
            <CircuitCanvas3D
              sessionId={session.id}
              weather={index.weather}
              capture={capture}
              circuit={index.circuit}
              drivers={drivers}
              focusCode={selected}
              currentTime={current}
              clockRef={clock}
              isPlaying={playing}
              onFocusChange={setFocus}
              cameraMode={camera}
              scene={scene}
              setScene={setScene}
              onCameraChange={setCamera}
            />
          ) : (
            <div className="clock-loading" role="status">
              {stream.error ? (
                <>
                  <p>{stream.error}</p>
                  <button onClick={stream.revised ? refresh : stream.retry}>
                    {stream.revised ? "Refresh timing" : "Retry"}
                  </button>
                </>
              ) : stream.ready ? (
                "No measured positions here. Choose another lap."
              ) : (
                "Loading recorded positions at " + lapClock(current) + "…"
              )}
            </div>
          )}
          <div className="replay-transport">
            <div className="replay-transport-head">
              <b>Race lap {raceLap}</b>
              <output aria-label="Race clock">{lapClock(current)}</output>
              <span>/ {lapClock(end)}</span>
            </div>
            <input
              type="range"
              aria-label="Race timeline"
              min={0}
              max={end}
              step=".001"
              value={current}
              onChange={(e) => seek(+e.target.value)}
            />
            <div className="replay-keys">
              <button
                className="replay-play"
                disabled={!stream.ready && !play}
                onClick={() => {
                  if (current >= end) seek(0, false);
                  if (play) setCurrent(clock.current);
                  setPlay(!play);
                }}
              >
                {play ? "Pause" : "Play"}
              </button>
              <button onClick={() => seek(current - 10)}>−10 s</button>
              <button onClick={() => seek(current + 10)}>+10 s</button>
              <label>
                Speed
                <select
                  value={speed}
                  onChange={(e) => setSpeed(+e.target.value)}
                >
                  {[0.25, 0.5, 1, 2, 4, 8, 16].map((v) => (
                    <option key={v} value={v}>
                      {v}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>
        <Tower
          {...{ index, drivers, playing, setFocus }}
          t={current}
          focus={selected}
        />
      </div>
      {index.best.some(Boolean) && (
        <nav
          className="clock-events clock-fastest"
          aria-label="Fastest recorded sectors"
        >
          <strong>Fastest sectors</strong>
          {index.best.map(
            (s, i) =>
              s && (
                <button
                  key={i}
                  type="button"
                  disabled={s.start == null}
                  onClick={() => goTo(s.driver, s.start)}
                >
                  <b>S{i + 1}</b> {s.seconds.toFixed(3)} s{" "}
                  <span>
                    {s.driver} · L{s.lap}
                  </span>
                </button>
              ),
          )}
        </nav>
      )}
      {record.value?.moments?.length > 0 && (
        <nav className="clock-events" aria-label="Replay key moments">
          <strong>Race changes</strong>
          {record.value.moments.map((m) => {
            const line = index.byDriver
              .get(m.a)
              ?.find((l) => l.lap === m.first);
            return line ? (
              <button
                key={m.id}
                onClick={() => {
                  setScene((s) => ({ ...s, rival: m.b }));
                  setCamera("split");
                  goTo(m.a, line.start);
                }}
              >
                L{m.first}–{m.last} · {m.a} / {m.b}
              </button>
            ) : null;
          })}
        </nav>
      )}
      <ReplayDirector
        data={{
          drivers,
          session_id: session.id,
          index,
          moments: record.value?.moments,
        }}
        focus={selected || focus}
        against={scene.rival}
        current={current}
        playing={play}
        locked={!!capture}
        onPause={() => setPlay(false)}
        onCue={(cue, resume) => {
          goTo(cue.code, cue.time);
          setCamera(cue.camera);
          if (cue.rival) setScene((s) => ({ ...s, rival: cue.rival }));
          setPlay(resume);
        }}
      />
      <BattleStudio
        setCamera={setCamera}
        title={session.year + " " + session.name + " / Race replay"}
        ready={stream.ready && drivers.length > 0}
        setPlaying={setPlay}
        {...{
          clock,
          current,
          end,
          playing,
          speed,
          camera,
          setCapture,
          setSpeed,
          seek,
        }}
      />
      <TelemetryAnalysis
        drivers={drivers}
        currentTime={current}
        focusCode={selected}
        sessionId={session.id}
        onSeek={(t) => seek(t)}
      />
      <ReplayEngineer
        data={engineering}
        focus={selected}
        current={current}
        onSeek={(t) => seek(t)}
        onPause={() => setPlay(false)}
      />
      <p className="replay-source">
        {(data?.stale || manifest.stale) &&
          "Saved recording · Refresh unavailable · "}
        {data?.source || manifest.source} · {drivers.length} position traces in
        this window. The clock starts at the earliest recorded lap. Cars
        disappear during signal gaps. Trackside structures are illustrative.
        {data?.unavailable_drivers?.length > 0 &&
          " Missing positions for " +
            data.unavailable_drivers.join(", ") +
            ". "}
      </p>
    </section>
  );
}

function Recording({ session }) {
  const [state, setState] = useState({});
  const [attempt, start] = useState(0);
  useEffect(() => {
    const req = new AbortController();
    setState({});
    Promise.all([
      readRecording(session.id, req.signal),
      fetchGhostBattleRoster(session.id, req.signal).catch(() => null),
    ])
      .then(([manifest, roster]) => {
        if (!req.signal.aborted)
          setState({
            index: {
              ...raceIndex(manifest, session, roster?.drivers),
              weather: roster?.weather,
            },
          });
      })
      .catch((error) => {
        if (!req.signal.aborted) setState({ error: error.message });
      });
    return () => req.abort();
  }, [session.id, session.revision, attempt]);
  return (
    <>
      <BattleModes sessionId={session.id} current="Full race replay" />
      {state.index ? (
        <RaceClock
          session={session}
          index={state.index}
          refresh={() => start((x) => x + 1)}
        />
      ) : (
        <LoadStatus record={{ ...state, retry: () => start((x) => x + 1) }}>
          Preparing the race clock and checking measured positions…
        </LoadStatus>
      )}
    </>
  );
}

export default function RacePlayer() {
  return (
    <SessionWorkspace title="Race replay">
      {(session) => (
        <Recording
          key={session.id + ":" + session.revision}
          session={session}
        />
      )}
    </SessionWorkspace>
  );
}
