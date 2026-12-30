import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Lettering } from "@/components/studio/Lettering";
import { BattleModes } from "@/components/ghost-battle/BattleModes";
import { SessionWorkspace } from "@/components/SessionWorkspace";
import { LoadStatus, ShareLink } from "@/components/RaceEvidence";
import { atPoint, comparisonPath, useRaceData } from "@/lib/raceEvidence";
import { traceVersion } from "@/lib/publication";

import "@/components/ghost-battle/comparison.css";

const LapReplay = lazy(() => import("@/components/ghost-battle/LapReplay"));
const DistanceTelemetry = lazy(() =>
  import("@/components/ghost-battle/TelemetryAnalysis").then((module) => ({
    default: module.DistanceTelemetry,
  })),
);

function coverage(value) {
  return value == null ? "unchecked" : value ? "available" : "missing";
}
const line = (points) => points.map((p) => p.join(",")).join(" ");

function LapPick({ label, all, driver, lap, change, trace }) {
  const drivers = [...new Set(all.map((r) => r.driver))].sort();
  const options = all.filter((r) => r.driver === driver);
  const row = options.find((r) => r.lap === lap);
  function choose(d) {
    const available = all.filter((r) => r.driver === d);
    change(
      d,
      (
        available.find((r) => r.lap === lap && r.car !== false) ||
        available.find((r) => r.car) ||
        available[0]
      ).lap,
    );
  }
  return (
    <fieldset className="ev-pick">
      <legend>
        {label}{" "}
        <strong>
          {driver} / L{lap}
        </strong>
      </legend>
      <div>
        <label>
          Driver
          <select
            aria-label={label + " driver"}
            value={driver}
            onChange={(e) => choose(e.target.value)}
          >
            {drivers.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        <label>
          Recorded lap
          <select
            value={lap}
            aria-label={label + " lap"}
            onChange={(e) => change(driver, Number(e.target.value))}
          >
            {options.map((r) => (
              <option key={r.lap} value={r.lap}>
                {r.lap} · {r.compound || "Tyre unknown"}
                {r.lap !== lap &&
                  " · Car " +
                    coverage(r.car) +
                    " · Position " +
                    coverage(r.position)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        {row?.duration
          ? row.duration.toFixed(3) + " s lap"
          : "Lap time missing"}{" "}
        ·{" "}
        {trace.value
          ? "Car " +
            coverage(!!trace.value.car.length) +
            " · Position " +
            coverage(!!trace.value.xy.length)
          : "Car " +
            coverage(row?.car) +
            " · Position " +
            coverage(row?.position)}
      </p>
      {trace.error && <LoadStatus record={trace} />}
    </fieldset>
  );
}

function Replay({ session, a, b, la, lb, first, second, initial, save }) {
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(null);
  const m0 = Math.ceil(Math.max(first.car[0][0], second.car[0][0]));
  const max = Math.floor(Math.min(first.car.at(-1)[0], second.car.at(-1)[0]));
  const bounded = (n) => Math.min(max, Math.max(m0, n));
  const [m, setM] = useState(() => bounded(initial));
  const clock = useRef(m);
  useEffect(() => {
    clock.current = Math.min(max, Math.max(m0, initial));
    setM(clock.current);
    setPlaying(false);
    setLoop(null);
  }, [initial, max, m0, a, b, la, lb]);
  useEffect(() => {
    if (!playing) return;
    let frame;
    let refTime;
    let lastPaint = 0;
    function tick(now) {
      if (refTime == null)
        refTime = now - atPoint(first.car, clock.current)[1] * 1000;
      let next = atPoint(first.car, (now - refTime) / 1000, 1)[0];
      if (loop && next >= Math.min(loop.end, max)) {
        next = Math.max(m0, loop.start);
        refTime = now - atPoint(first.car, next)[1] * 1000;
      }
      clock.current = Math.min(max, Math.max(m0, next));
      if (now - lastPaint >= 32) {
        setM(Math.round(clock.current));
        lastPaint = now;
      }
      frame = requestAnimationFrame(tick);
    }
    function pause() {
      if (
        document.hidden ||
        document.documentElement.dataset.motion === "paused"
      )
        setPlaying(false);
    }
    frame = requestAnimationFrame(tick);
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("frontwing-motion-changed", pause);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("frontwing-motion-changed", pause);
    };
  }, [playing, first.car, m0, max, loop]);
  useEffect(() => {
    if (playing && !loop && m >= max) {
      setPlaying(false);
      save(max);
    }
  }, [playing, m, max, save, loop]);
  const p = atPoint(first.car, m),
    q = atPoint(second.car, m);
  const series = useMemo(
    () =>
      Array.from({ length: 181 }, (_, i) => {
        const d = m0 + ((max - m0) * i) / 180;
        return atPoint(first.car, d)[1] - atPoint(second.car, d)[1];
      }),
    [first.car, second.car, m0, max],
  );
  const lo = Math.min(0, ...series),
    hi = Math.max(0.001, ...series);
  const chartY = (v) => 56 - (52 * (v - lo)) / (hi - lo);
  return (
    <section aria-label="Lap comparison" className="ev-replay">
      <div className="ev-heading">
        <div>
          <p className="ev-kicker">
            Distance replay · {first.source}
            {second.source !== first.source && " / " + second.source}
          </p>
          <h2>
            {a} L{la} / {b} L{lb}
          </h2>
        </div>
        <ShareLink href={comparisonPath(session.id, a, la, b, lb, m)}>
          Copy comparison link
        </ShareLink>
      </div>
      <div className="ev-panels">
        <Suspense fallback={<div role="status">Preparing the circuit…</div>}>
          <LapReplay
            {...{ session, a, b, la, lb, first, second, clock, playing }}
            distance={m}
          />
        </Suspense>
        <div>
          <p className="ev-kicker">Elapsed time at equal distance</p>
          <h3>{Math.abs(p[1] - q[1]).toFixed(3)} s</h3>
          <p>
            {p[1] === q[1]
              ? "Level"
              : (p[1] < q[1] ? a + " L" + la : b + " L" + lb) + " quicker"}{" "}
            at {m.toLocaleString()} m
          </p>
          <svg
            viewBox="0 0 300 60"
            role="img"
            aria-label={"Elapsed delta across the lap, " + a + " minus " + b}
          >
            <line
              x1="0"
              x2="300"
              y1={chartY(0)}
              y2={chartY(0)}
              stroke="var(--keyline)"
            />
            <polyline
              points={line(series.map((v, i) => [(300 * i) / 180, chartY(v)]))}
              stroke="var(--red)"
              fill="none"
              strokeWidth="1.5"
            />
            <line
              x1={(300 * (m - m0)) / (max - m0)}
              x2={(300 * (m - m0)) / (max - m0)}
              y1="0"
              y2="60"
              stroke="currentColor"
            />
          </svg>
          <small>
            {a} minus {b} · {lo.toFixed(2)} to {hi.toFixed(2)} s
          </small>
        </div>
      </div>
      <div className="ev-scrub">
        <button
          type="button"
          className="ev-action"
          onClick={() => {
            if (playing && !loop) save(m);
            if (m >= max) setM(m0);
            clock.current = m >= max ? m0 : m;
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <label>
          Distance · {m.toLocaleString()} m
          <input
            type="range"
            min={m0}
            max={max}
            step="1"
            value={m}
            onChange={(e) => {
              setPlaying(false);
              setLoop(null);
              const n = Number(e.target.value);
              clock.current = n;
              setM(n);
              save(n);
            }}
          />
        </label>
      </div>
      <table>
        <thead>
          <tr>
            {["Lap", "Speed", "Throttle", "Brake"].map((s) => (
              <th key={s}>{s}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[
            [a, la, p],
            [b, lb, q],
          ].map(([d, l, v], i) => (
            <tr key={i}>
              <th className={"ev-car-" + i}>
                {d} L{l}
              </th>
              <td>{Math.round(v[2])} km/h</td>
              <td>{Math.round(v[3])}%</td>
              <td>{v[4] ? "On" : "Off"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Suspense fallback={null}>
        <DistanceTelemetry
          {...{ first, second, a, b, la, lb }}
          loop={loop}
          onLoop={(zone) => {
            setLoop(zone);
            if (zone) {
              clock.current = bounded(zone.start);
              setM(Math.round(clock.current));
              setPlaying(true);
            }
          }}
          currentTime={m}
          sessionId={session.id}
          onSeek={(n) => {
            setLoop(null);
            setPlaying(false);
            const point = bounded(Math.round(n));
            clock.current = point;
            setM(point);
            save(point);
          }}
        />
      </Suspense>
      <p className="ev-caption">
        Playback follows {a} L{la}’s recorded clock. Each car is sampled at the
        same distance, integrated from measured speed. The road follows recorded
        XY positions without elevation.
      </p>
    </section>
  );
}

function Builder({ session, all, revision }) {
  const [query, setQuery] = useSearchParams();
  const find = (d, n) => all.find((r) => r.driver === d && r.lap === Number(n));
  const linkedA = find(query.get("a"), query.get("la")),
    linkedB = find(query.get("b"), query.get("lb"));
  const defaultA =
    all.find((r) => r.car) ||
    all.find((r) => r.duration && r.car !== false) ||
    all[0];
  const defaultB =
    all.find((r) => r.car && r.driver !== defaultA.driver) ||
    all.find(
      (r) => r.driver !== defaultA.driver && r.duration && r.car !== false,
    ) ||
    all.find((r) => r.driver !== defaultA.driver) ||
    all.at(-1);
  const [draft, setDraft] = useState(null);
  const validDraft =
    draft && find(draft[0], draft[1]) && find(draft[2], draft[3]);
  const [a, la, b, lb] = validDraft
    ? draft
    : [
        (linkedA || defaultA).driver,
        (linkedA || defaultA).lap,
        (linkedB || defaultB).driver,
        (linkedB || defaultB).lap,
      ];
  const base = encodeURIComponent(session.id) + "/laps/";
  const pathFor = (row) =>
    base + row.driver + "/" + row.lap + "?v=" + traceVersion(revision, row);
  const left = find(a, la),
    right = find(b, lb);
  const first = useRaceData(left.timing_only ? null : pathFor(left)),
    second = useRaceData(right.timing_only ? null : pathFor(right));
  const gap =
    left.duration && right.duration ? left.duration - right.duration : null;
  const [checked, setChecked] = useState({});
  useEffect(() => {
    if (!first.value && !second.value) return;
    setChecked((previous) => {
      const next = { ...previous };
      for (const { path, value } of [first, second]) {
        if (value)
          next[path] = { car: !!value.car.length, position: !!value.xy.length };
      }
      return next;
    });
  }, [first.path, first.value, second.path, second.value]);
  const pickerRows = all.map((row) => ({
    ...row,
    ...checked[pathFor(row)],
  }));
  const carA = first.value?.car;
  const carB = second.value?.car;
  const ready =
    carA?.length > 1 &&
    carB?.length > 1 &&
    Math.floor(Math.min(carA.at(-1)[0], carB.at(-1)[0])) >
      Math.ceil(Math.max(carA[0][0], carB[0][0])) &&
    (a !== b || la !== lb);
  const showing =
    ready &&
    linkedA?.driver === a &&
    linkedA?.lap === la &&
    linkedB?.driver === b &&
    linkedB?.lap === lb;
  function select(m, replace = false) {
    setQuery(
      { a, la, b, lb, m: Math.round(m) },
      { replace, preventScrollReset: true },
    );
    setDraft(null);
  }
  return (
    <>
      <h2 className="ev-title">
        <Lettering>Compare</Lettering>{" "}
        <em>
          <Lettering delay={50}>recorded laps</Lettering>
        </em>
      </h2>
      <p className="comparison-help">
        Choose two drivers or compare different laps by the same driver. Each
        lap lists its recorded channels.
      </p>
      {(query.has("a") || query.has("b")) && (!linkedA || !linkedB) && (
        <p role="status">
          One of the shared laps is missing from this timing revision. Choose
          another lap.
        </p>
      )}
      <div className="ev-picks">
        <LapPick
          label="Reference"
          all={pickerRows}
          driver={a}
          lap={la}
          change={(d, n) => setDraft([d, n, b, lb])}
          trace={first}
        />
        <LapPick
          label="Challenger"
          all={pickerRows}
          driver={b}
          lap={lb}
          change={(d, n) => setDraft([a, la, d, n])}
          trace={second}
        />
      </div>
      {gap !== null && (a !== b || la !== lb) && (
        <p className="ev-caption">
          {Math.abs(gap) < 0.0005
            ? "Equal lap times"
            : (gap < 0 ? a + " L" + la : b + " L" + lb) +
              " faster by " +
              Math.abs(gap).toFixed(3) +
              " s"}
        </p>
      )}
      {!showing && (
        <div className="ev-actions">
          <button
            className="ev-action"
            disabled={!ready}
            onClick={() => select(0)}
          >
            Compare laps
          </button>
          <span role="status">
            {a === b && la === lb
              ? "Choose two different laps."
              : left.timing_only || right.timing_only
                ? all.every((row) => row.timing_only)
                  ? "Recorded times are available. Distance replay needs car telemetry."
                  : "Lap timing only. Choose a lap with recorded car channels for distance replay."
                : first.error || second.error
                  ? "Retry the unavailable trace or choose a different lap."
                  : !first.value || !second.value
                    ? "Checking selected laps…"
                    : !ready
                      ? "A selected lap lacks complete car channels. Choose another recorded lap."
                      : "Both laps have usable telemetry."}
          </span>
        </div>
      )}
      {showing && (
        <Replay
          key={[a, la, b, lb].join("-")}
          {...{ session, a, b, la, lb }}
          first={{ ...first.value, compound: left.compound }}
          second={{ ...second.value, compound: right.compound }}
          initial={Number(query.get("m")) || 0}
          save={(m) => select(m, true)}
        />
      )}
    </>
  );
}
function Comparison({ session }) {
  const record = useRaceData(
    encodeURIComponent(session.id) + "/evidence",
    true,
  );
  return (
    <div className="ev-workbench">
      <BattleModes sessionId={session.id} current="Compare recorded laps" />
      {record.value && record.error && <LoadStatus record={record} />}
      {record.value?.stale && !session.stale && (
        <p className="desk-notice" role="status">
          Using saved lap times. <button onClick={record.retry}>Retry</button>
        </p>
      )}
      {record.value?.laps?.length ? (
        <Builder
          session={session}
          all={record.value.laps}
          revision={record.value.revision}
        />
      ) : record.value ? (
        <p className="desk-notice" role="status">
          No recorded laps have been published for this session yet.
        </p>
      ) : (
        <LoadStatus record={record}>Reading the lap index…</LoadStatus>
      )}
    </div>
  );
}
export function LapComparison() {
  return (
    <SessionWorkspace title="Ghost Battle">
      {(session) => <Comparison session={session} />}
    </SessionWorkspace>
  );
}
