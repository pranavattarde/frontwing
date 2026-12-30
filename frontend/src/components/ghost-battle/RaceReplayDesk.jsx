import { useEffect, useMemo, useRef, useState } from "react";
import { CircuitCanvas3D } from "./CircuitCanvas3D";
import { CornerDNA } from "./CornerDNA.jsx";
import { ReplayDirector } from "../replay-engineer/ReplayDirector";
import { BattleStudio } from "./BattleStudio";
import { TelemetryAnalysis } from "./TelemetryAnalysis";
import { ReplayEngineer } from "../replay-engineer/ReplayEngineer";
import { sampleAtTime } from "./replayMath";
import { useSearchParams } from "react-router-dom";
import { ghostUrl, sceneFrom, sceneUrl } from "../paddock/preferences";
import { MomentActions } from "../paddock/MomentActions";
import { Lettering } from "../studio/Lettering";
import { PedalMeter } from "./PedalMeter";
import "./race-replay.css";

export function lapClock(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const ms = Math.max(0, Math.round(seconds * 1000));
  return (
    Math.floor(ms / 60000) +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}

function value(n, digits = 0) {
  return Number.isFinite(n) ? n.toFixed(digits) : "—";
}
function sectors(driver) {
  return [1, 2, 3].map((i) => {
    const n = parseFloat(driver["sector_" + i]);
    return n > 0 ? n : null;
  });
}
function elapsedSector(splits, elapsed, duration) {
  if (elapsed < 0) return "Awaiting start";
  if (elapsed >= duration) return "Finished";
  if (!splits[0]) return "On lap";
  if (elapsed < splits[0]) return "Sector 1";
  if (!splits[1]) return "On lap";
  return elapsed < splits[0] + splits[1] ? "Sector 2" : "Sector 3";
}
function DriverReadouts({ drivers, current, focus, setFocus, best }) {
  const splits = useMemo(() => drivers.map(sectors), [drivers]);
  const quickest = useMemo(
    () =>
      [0, 1, 2].map((i) => Math.min(...splits.map((s) => s[i] ?? Infinity))),
    [splits],
  );
  const channels = useMemo(() => {
    const samples = drivers.map((d) =>
      d.car_samples?.length ? d.car_samples : d.telemetry,
    );
    const has = (key) =>
      samples.some((series) =>
        series?.some((point) => Number.isFinite(point[key])),
      );
    return { samples, engine: has("rpm"), drs: has("drs") };
  }, [drivers]);
  const readings = drivers.map((d, i) =>
    sampleAtTime(channels.samples[i], current - (d.start_offset_s || 0)),
  );
  const index = Math.max(
    0,
    drivers.findIndex((d) => d.code === focus),
  );
  const driver = drivers[index],
    r = readings[index] || {};
  const elapsed = current - (driver.start_offset_s || 0);
  const brake = r.br == null ? "—" : r.br ? "On" : "Off";
  const fields = [
    ["Speed", value(r.s), "km/h"],
    ["Acceleration", value(r.accel, 1), "m/s²"],
    ["Throttle", value(r.th), "%"],
    ["Brake", brake, ""],
    ["Gear", value(r.g), ""],
    ["Distance", value(r.d), "m"],
  ];
  if (channels.engine) fields.push(["Engine", value(r.rpm), "rpm"]);
  if (channels.drs) fields.push(["DRS code", value(r.drs), ""]);
  const headers = ["Car", "km/h", "Thr %", "Brake", "m/s²", "Gear", "m"];
  if (channels.engine) headers.push("rpm");
  if (channels.drs) headers.push("DRS");
  return (
    <aside className="replay-board" aria-label="Synchronized driver telemetry">
      <div className="replay-board-head">
        <label>
          Driver telemetry
          <select
            value={focus}
            aria-label="Telemetry driver"
            onChange={(e) => setFocus(e.target.value)}
          >
            {drivers.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} · {d.name}
              </option>
            ))}
          </select>
        </label>
        <p>
          <b>{driver.team_name}</b> · Lap {driver.lap_number} ·{" "}
          {elapsedSector(splits[index], elapsed, driver.lap_time_s)}
        </p>
      </div>
      <dl className="replay-instruments" data-count={fields.length}>
        {fields.map(([label, n, unit]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {n} <small>{unit}</small>
              <PedalMeter label={label} sample={r} />
            </dd>
          </div>
        ))}
      </dl>
      <div
        className="replay-table-scroll"
        tabIndex="0"
        aria-label="Live channels for all replay drivers"
      >
        <table className="replay-grid">
          <caption>Field telemetry</caption>
          <thead>
            <tr>
              {headers.map((h) => (
                <th scope="col" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {drivers.map((d, i) => {
              const x = readings[i] || {};
              return (
                <tr key={d.code} aria-current={d.code === focus}>
                  <th scope="row">
                    <button onClick={() => setFocus(d.code)}>{d.code}</button>
                  </th>
                  <td>{value(x.s)}</td>
                  <td>{value(x.th)}</td>
                  <td>{x.br == null ? "—" : x.br ? "On" : "Off"}</td>
                  <td>{value(x.accel, 1)}</td>
                  <td>{value(x.g)}</td>
                  <td>{value(x.d)}</td>
                  {channels.engine && <td>{value(x.rpm)}</td>}
                  {channels.drs && <td>{value(x.drs)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div
        className="replay-table-scroll"
        tabIndex="0"
        aria-label="Sector timing for all replay drivers"
      >
        <table className="replay-grid">
          <caption>
            Recorded splits <small> · fastest selected in bold</small>
          </caption>
          <thead>
            <tr>
              <th>Car</th>
              <th>S1</th>
              <th>S2</th>
              <th>S3</th>
              <th>Lap</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map((d, i) => (
              <tr key={d.code} aria-current={d.code === focus}>
                <th scope="row">
                  <button onClick={() => setFocus(d.code)}>{d.code}</button>
                </th>
                {splits[i].map((t, j) => (
                  <td key={j}>
                    {t === quickest[j] ? (
                      <strong title="Fastest selected sector">
                        {value(t, 3)}
                      </strong>
                    ) : (
                      value(t, 3)
                    )}
                  </td>
                ))}
                <td>{lapClock(d.lap_time_s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {best?.some(Boolean) && (
        <div className="replay-session-best">
          <p>Race session bests</p>
          {best.map((v, i) => (
            <span key={i}>
              S{i + 1}{" "}
              <b>
                {v?.driver || "—"} {value(v?.seconds, 3)}
              </b>
              {v && " · L" + v.lap}
            </span>
          ))}
        </div>
      )}
    </aside>
  );
}

export function RaceReplayDesk({ data, onEdit }) {
  const [params] = useSearchParams();
  const [scene, setScene] = useState(() =>
    sceneFrom(data.shared ? params : null),
  );
  const [camera, setCamera] = useState(
    (data.shared && params.get("view")) || "follow",
  );
  const end = Math.max(
    ...data.drivers.map((d) => (d.start_offset_s || 0) + d.lap_time_s),
  );
  // A timed lap can start a fraction of a second before the first recorded channel.
  // Open on the earliest common reading. Restart and scrubbing still reach zero.
  const [current, setCurrent] = useState(() => {
    const t = Number(params.get("t"));
    if (data.shared && params.has("t") && Number.isFinite(t))
      return Math.max(0, Math.min(t, end));
    if (data.race_lap != null) return 0;
    return Math.max(
      0,
      ...data.drivers.map(
        (driver) => driver.car_samples?.[0]?.t ?? driver.telemetry?.[0]?.t ?? 0,
      ),
    );
  });
  const [focus, setFocus] = useState(() => {
    if (
      data.shared &&
      data.drivers.some((d) => d.code === params.get("driver"))
    )
      return params.get("driver");
    // Open a ghost comparison from behind both cars. Keep a race clock
    // anchored to the first starter, even if a later driver has less distance.
    if (data.race_lap != null)
      return data.drivers.reduce((first, next) =>
        (next.start_offset_s || 0) < (first.start_offset_s || 0) ? next : first,
      ).code;
    const distance = (driver) =>
      sampleAtTime(
        driver.car_samples?.length ? driver.car_samples : driver.telemetry,
        current,
      )?.d ?? Infinity;
    return data.drivers.reduce((first, next) =>
      distance(next) < distance(first) ? next : first,
    ).code;
  });
  const [playing, setPlaying] = useState(false);
  const [loopZone, setLoopZone] = useState(null);
  const against =
    data.drivers.find((d) => d.code === scene.rival && d.code !== focus)
      ?.code || data.drivers.find((d) => d.code !== focus)?.code;
  const loop =
    loopZone?.focus === focus && loopZone.against === against ? loopZone : null;
  useEffect(() => {
    if (loopZone && !loop) setLoopZone(null);
  }, [loop, loopZone]);
  const [capture, setCapture] = useState(null);
  const [speed, setSpeed] = useState(1);
  const clock = useRef(current),
    anchor = useRef(null);
  function seek(seconds) {
    setLoopZone(null);
    clock.current = Math.max(0, Math.min(end, seconds));
    setCurrent(clock.current);
    anchor.current = null;
  }
  useEffect(() => {
    if (!playing) return;
    let frame,
      publishedAt = 0;
    anchor.current = null;
    function tick(now) {
      if (!anchor.current) anchor.current = { now, seconds: clock.current };
      const elapsed =
        anchor.current.seconds + ((now - anchor.current.now) * speed) / 1000;
      const limit = loop && Math.min(loop.end, end);
      if (loop && limit > loop.start && elapsed >= limit) {
        clock.current =
          loop.start + ((elapsed - loop.start) % (limit - loop.start));
        anchor.current = { now, seconds: clock.current };
      } else clock.current = Math.min(end, elapsed);
      if (now - publishedAt >= 55 || clock.current >= end) {
        setCurrent(clock.current);
        publishedAt = now;
      }
      if (clock.current >= end) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      anchor.current = null;
    };
  }, [playing, speed, end, loop]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) {
        setPlaying(false);
        setCurrent(clock.current);
      }
    };
    const motion = (e) => {
      if (e.detail?.paused) {
        setPlaying(false);
        setCurrent(clock.current);
      }
    };
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("frontwing-motion-changed", motion);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("frontwing-motion-changed", motion);
    };
  }, []);
  function toggle() {
    if (clock.current >= end) seek(0);
    if (playing) setCurrent(clock.current);
    setPlaying((v) => !v);
  }
  return (
    <section
      id="ghost-battle-view"
      className="race-replay"
      aria-labelledby="replay-title"
    >
      <header className="replay-heading">
        <div>
          <p>
            {data.year} /{" "}
            {data.stale
              ? "Saved replay · refresh unavailable"
              : "Recorded race telemetry"}
          </p>
          <h1 id="replay-title">
            <Lettering>{data.grand_prix}</Lettering>
          </h1>
        </div>
        {!data.race_lap && (
          <MomentActions
            href={sceneUrl(
              ghostUrl(
                data.session_id,
                data.drivers.map((d) => d.code),
                current,
                focus,
                camera,
              ),
              scene,
            )}
            label={
              data.year +
              " " +
              data.grand_prix +
              " · " +
              focus +
              " · " +
              lapClock(current)
            }
            pause={() => setPlaying(false)}
          />
        )}
        <button className="replay-plain" onClick={onEdit}>
          Edit comparison
        </button>
      </header>
      <div className="replay-desk">
        <div className="replay-driving-view">
          <CircuitCanvas3D
            sessionId={data.session_id}
            weather={data.weather}
            capture={capture}
            circuit={data.circuit}
            drivers={data.drivers}
            currentTime={current}
            clockRef={clock}
            isPlaying={playing}
            focusCode={focus}
            cameraMode={camera}
            scene={scene}
            setScene={setScene}
            onCameraChange={setCamera}
            onFocusChange={setFocus}
            raceMode={data.race_lap != null}
          />
          <div className="replay-transport">
            <div className="replay-transport-head">
              <b>
                {data.race_lap
                  ? "Race lap " + data.race_lap
                  : "Fastest lap ghosts"}
              </b>
              <output aria-label="Replay time">{lapClock(current)}</output>
              <span>/ {lapClock(end)}</span>
            </div>
            <input
              type="range"
              aria-label="Replay timeline"
              min="0"
              max={end}
              step=".001"
              value={current}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <div className="replay-keys">
              <button className="replay-play" onClick={toggle}>
                {playing ? "Pause" : "Play"}
              </button>
              {loop && (
                <button type="button" onClick={() => setLoopZone(null)}>
                  Exit loop
                </button>
              )}
              <button
                onClick={() => {
                  setPlaying(false);
                  seek(0);
                }}
              >
                Restart
              </button>
              <label>
                Speed
                <select
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                >
                  {[0.25, 0.5, 1, 2, 4].map((v) => (
                    <option key={v} value={v}>
                      {v}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>
        <DriverReadouts
          drivers={data.drivers}
          current={current}
          focus={focus}
          setFocus={setFocus}
          best={data.session_best_sectors}
        />
      </div>
      <ReplayDirector
        {...{ data, focus, against, current, playing }}
        locked={!!capture}
        onPause={() => setPlaying(false)}
        onCue={(cue, play) => {
          seek(cue.time);
          setFocus(cue.code);
          setCamera(cue.camera);
          if (cue.rival) setScene((s) => ({ ...s, rival: cue.rival }));
          setPlaying(play);
        }}
      />
      <CornerDNA
        drivers={data.drivers}
        focus={focus}
        onFocus={setFocus}
        against={against}
        onAgainst={(rival) => setScene((prev) => ({ ...prev, rival }))}
        current={current}
        loop={loop}
        onSeek={(t) => {
          setPlaying(false);
          seek(t);
        }}
        onLoop={(zone) => {
          if (!zone) return setLoopZone(null);
          seek(zone.start);
          setLoopZone(zone);
          setPlaying(true);
        }}
      />
      <BattleStudio
        onBegin={() => setLoopZone(null)}
        setCamera={setCamera}
        title={data.year + " " + data.grand_prix + " / Ghost Battle"}
        {...{
          clock,
          current,
          end,
          playing,
          speed,
          camera,
          setCapture,
          setPlaying,
          setSpeed,
          seek,
        }}
      />
      <TelemetryAnalysis
        drivers={data.drivers}
        currentTime={current}
        focusCode={focus}
        sessionId={data.session_id}
        onSeek={(seconds) => {
          setPlaying(false);
          seek(seconds);
        }}
      />
      <ReplayEngineer
        data={data}
        focus={focus}
        current={current}
        onSeek={(t) => {
          setPlaying(false);
          seek(t);
        }}
        onPause={() => setPlaying(false)}
      />
      <p className="replay-source">
        {[...new Set(data.drivers.map((d) => d.source))].join(" / ")} ·{" "}
        {data.race_lap
          ? "Race clock starts when the first selected driver enters this lap."
          : "Each driver's fastest recorded lap starts at zero."}{" "}
        The road follows recorded positions. Trackside scenery and car designs
        are illustrative. Overlapping ghosts fade. Acceleration comes from the
        change in speed. A dash marks an unavailable reading.
      </p>
      {data.unavailable_drivers?.length > 0 && (
        <p role="status">
          No complete trace for {data.unavailable_drivers.join(", ")} on this
          comparison.
        </p>
      )}
    </section>
  );
}
