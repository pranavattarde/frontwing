import { useMemo } from "react";
import { cornerAt, cornerDNA } from "./cornerDNA.js";
import { carRows } from "./traceMetrics.js";
import { sampleAtTime } from "./replayMath.js";
import "./cornerDNA.css";

const name = (driver) => driver.label || driver.code;
const rounded = (n) => (Number.isFinite(n) ? Math.round(n) : "n/a");

function SpeedProfile({ zone, distance }) {
  const { first, second, from, to } = zone;
  const values = [first, second].flatMap((row) =>
    row.trace.map(([, speed]) => speed),
  );
  const floor = Math.min(...values),
    span = Math.max(...values) - floor || 1;
  const x = (m) => (400 * (m - from)) / (to - from);
  const y = (s) => 81 - (72 * (s - floor)) / span;
  return (
    <svg viewBox="0 0 400 90" preserveAspectRatio="none" aria-hidden="true">
      {[100, 200, 300].map((dx) => (
        <path key={dx} d={"M" + dx + " 0v90"} stroke="var(--rule)" />
      ))}
      {[first, second].map((row, i) => (
        <g key={i} stroke={i ? "var(--wet)" : "var(--red)"}>
          <path
            d={row.trace
              .map(([m, s], n) => (n ? "L" : "M") + x(m) + " " + y(s))
              .join("")}
            fill="none"
            strokeWidth="2"
            strokeDasharray={i ? "5 3" : undefined}
            vectorEffect="non-scaling-stroke"
          />
          <path d={"M" + x(row.brake) + " 0v9"} strokeWidth="3" />
          {row.throttle != null && (
            <path d={"M" + x(row.throttle) + " 81v9"} strokeWidth="3" />
          )}
        </g>
      ))}
      {Number.isFinite(distance) && distance >= from && distance <= to && (
        <path
          d={"M" + x(distance) + " 0v90"}
          stroke="var(--ink)"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

function Comparison({ first, second, zone, current }) {
  const position = first.timeAtDistance
    ? current
    : sampleAtTime(carRows(first), current - (first.start_offset_s || 0))?.d;
  const faster = zone.delta < 0 ? first : second;
  const gain = Math.abs(zone.delta);
  return (
    <div className="dna-body">
      <div>
        <strong>
          {gain < 0.0005
            ? "Level to 0.001 s"
            : name(faster) + " gained " + gain.toFixed(3) + " s"}
        </strong>
        <SpeedProfile zone={zone} distance={position} />
        <small>
          Speed by lap distance. Top ticks mark braking, bottom ticks mark 90%
          throttle return.
        </small>
      </div>
      <table aria-label="Corner comparison">
        <thead>
          <tr>
            <th scope="col">Lap distance</th>
            <th scope="col">{name(first)}</th>
            <th scope="col">{name(second)}</th>
          </tr>
        </thead>
        <tbody>
          {[
            ["Brake onset", "brake", "m"],
            ["Entry", "entry", "km/h"],
            ["Minimum", "min", "km/h"],
            ["Exit", "exit", "km/h"],
            ["90% throttle", "throttle", "m"],
            ["Elapsed", "duration", "s"],
          ].map(([label, key, unit]) => (
            <tr key={key}>
              <th scope="row">
                {label} <small>{unit}</small>
              </th>
              {[zone.first, zone.second].map((row, i) => (
                <td key={i}>
                  {key === "duration" ? row[key].toFixed(3) : rounded(row[key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CornerDNA({
  drivers,
  focus,
  onFocus,
  against,
  onAgainst,
  current,
  onSeek,
  loop,
  onLoop,
}) {
  const first = drivers.find((d) => d.code === focus) || drivers[0];
  const others = drivers.filter((d) => d !== first);
  const second = others.find((d) => d.code === against) || others[0];
  const zones = useMemo(() => cornerDNA(first, second), [first, second]);
  if (!second) return null;
  const locked =
    loop &&
    loop.focus === first.code &&
    loop.against === second.code &&
    zones.find((z) => z.id === loop.id);
  const zone = locked || cornerAt(zones, current);
  const options = (list) =>
    list.map((d) => (
      <option key={d.code} value={d.code}>
        {name(d)}
      </option>
    ));
  function changeDriver(set, code) {
    if (loop) onLoop(null);
    set(code);
  }
  function jump(target) {
    if (loop) onLoop(null);
    onSeek(target.start);
  }
  return (
    <section className="corner-dna" aria-label="Corner DNA">
      <div className="dna-head">
        <h2>Corner DNA</h2>
        <label>
          Focus
          <select
            aria-label="Corner focus"
            value={first.code}
            onChange={(e) => changeDriver(onFocus, e.target.value)}
          >
            {options(drivers)}
          </select>
        </label>
        <label>
          Against
          <select
            aria-label="Corner opponent"
            disabled={others.length === 1}
            value={second.code}
            onChange={(e) => changeDriver(onAgainst, e.target.value)}
          >
            {options(others)}
          </select>
        </label>
        {zone && (
          <>
            <label>
              Shared braking zone
              <select
                aria-label="Jump to braking zone"
                value={zone.id}
                onChange={(e) =>
                  jump(zones.find((z) => z.id === e.target.value))
                }
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {rounded(z.from)} to {rounded(z.to)} m
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => jump(zone)}>
              Jump to entry
            </button>
            {onLoop && (
              <button
                type="button"
                aria-pressed={Boolean(locked)}
                onClick={() =>
                  onLoop(
                    locked
                      ? null
                      : {
                          start: zone.start,
                          end: zone.end,
                          focus: first.code,
                          against: second.code,
                          id: zone.id,
                        },
                  )
                }
              >
                {locked ? "Stop loop" : "Loop corner"}
              </button>
            )}
          </>
        )}
      </div>
      {zone ? (
        <Comparison {...{ first, second, zone, current }} />
      ) : (
        <p>
          No shared braking zones with continuous speed and distance readings
          for these laps.
        </p>
      )}
    </section>
  );
}
