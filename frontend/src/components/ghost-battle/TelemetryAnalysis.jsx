import { useMemo, useState } from "react";
import { analyse, carRows, exportTelemetry } from "./traceMetrics.js";
import { sampleAtTime } from "./replayMath";
import "./telemetryAnalysis.css";

const name = (d) => d.label || d.code;
const number = (value, precision = 0) =>
  Number.isFinite(value) ? value.toFixed(precision) : "–";
const compact = (value) => number(value, 3) + " s";

function download(pair, sessionId, format) {
  const contents = exportTelemetry(pair, sessionId, format);
  const blob = new Blob([contents], {
    type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    ["FrontWing", sessionId, ...pair.map(name)]
      .filter(Boolean)
      .join("-")
      .replace(/[^a-z0-9_-]/gi, "_") +
    "." +
    format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function Chart({ chart, position, lo, hi, readings, seek, unit }) {
  const progress = (position - lo) / (hi - lo);
  const active = Number.isFinite(position) && progress >= 0 && progress <= 1;
  return (
    <div className="channel-plot">
      <div className="channel-label">
        <b>{chart.name}</b>
        <small>{chart.unit}</small>
        <div>
          {chart.paths.map((_, i) => (
            <strong key={i}>
              {number(readings[i]?.[chart.key], chart.precision)}
            </strong>
          ))}
        </div>
      </div>
      <div className="channel-graph">
        <svg viewBox="0 0 500 76" preserveAspectRatio="none" aria-hidden="true">
          {[100, 200, 300, 400].map((x) => (
            <line x1={x} y1={0} x2={x} y2={76} stroke="var(--rule)" key={x} />
          ))}
          {chart.baseline != null && (
            <line
              x1="0"
              x2="500"
              y1={chart.baseline}
              y2={chart.baseline}
              stroke="var(--keyline)"
            />
          )}
          {chart.paths.map((path, i) => (
            <path
              key={i}
              d={path}
              stroke={i ? "var(--wet)" : "var(--red)"}
              strokeWidth="1.7"
              strokeDasharray={i ? "5 2" : undefined}
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          ))}
          {active && (
            <line
              x1={500 * progress}
              x2={500 * progress}
              y1={0}
              y2={76}
              stroke="var(--ink)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <small>{number(chart.max, chart.precision ? 1 : 0)}</small>
        <small>{number(chart.min, chart.precision ? 1 : 0)}</small>
        {seek && (
          <input
            aria-label={"Seek by " + chart.name}
            type="range"
            step={unit === "s" ? 0.05 : 1}
            min={lo}
            max={hi}
            value={active ? position : position > hi ? hi : lo}
            aria-valuetext={
              active
                ? number(position, 1) + " " + unit
                : "Outside shared samples"
            }
            onChange={(e) => seek(Number(e.target.value))}
          />
        )}
      </div>
    </div>
  );
}

function Zones({ pair, zones, position, seek }) {
  const [a, b] = pair.map(name);
  return (
    <details className="channel-zones">
      <summary>{zones.length} braking zones · Entry to exit</summary>
      <p>
        Each window starts up to 50 m before {a} brakes and ends up to 90 m
        after release. A speed loss of at least 18 km/h qualifies. Times use the
        same distance window for both laps.
      </p>
      <div tabIndex="0" role="region" aria-label="Compare braking zones">
        <table>
          <thead>
            <tr>
              <th>Brake point</th>
              <th>{a} braking</th>
              <th>
                {a} vs {b} onset
              </th>
              <th>Minimum km/h</th>
              <th>Exit km/h</th>
              <th>Time gained</th>
            </tr>
          </thead>
          <tbody>
            {zones.map((z) => (
              <tr
                key={z.from}
                aria-current={
                  position >= z.from && position < z.to ? "true" : undefined
                }
              >
                <th>
                  <button type="button" onClick={() => seek(z.position)}>
                    {number(z.position)} m
                  </button>
                </th>
                <td>{number(z.brakeDistance)} m</td>
                <td>
                  {Number.isFinite(z.second.brake)
                    ? number(Math.abs(z.position - z.second.brake)) +
                      " m " +
                      (z.position > z.second.brake
                        ? "later"
                        : z.position < z.second.brake
                          ? "earlier"
                          : "")
                    : "–"}
                </td>
                <td>
                  {number(z.first.min)} / {number(z.second.min)}
                </td>
                <td>
                  {number(z.first.exit)} / {number(z.second.exit)}
                </td>
                <td>
                  {Math.abs(z.delta) < 0.0005
                    ? "Level"
                    : (z.delta < 0 ? a : b) + " " + compact(Math.abs(z.delta))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Plots({ drivers, currentTime, focusCode, onSeek, sessionId }) {
  const [reference, setReference] = useState("");
  const [rival, setRival] = useState("");
  const [all, setAll] = useState(false);
  const primary =
    drivers.find((d) => d.code === (reference || focusCode)) || drivers[0];
  const secondary =
    drivers.find((d) => d.code === rival && d !== primary) ||
    drivers.find((d) => d !== primary);
  const data = useMemo(() => analyse(primary, secondary), [primary, secondary]);
  const pair = [primary, secondary];
  const choices = drivers.map((d) => (
    <option value={d.code} key={d.code}>
      {name(d)}
    </option>
  ));
  const unit = data?.timed ? "s" : "m";
  const position = data?.toPosition(currentTime);
  const readings = data?.read(position);
  const seek = onSeek
    ? (x) => {
        const t = data.seek(x);
        if (Number.isFinite(t)) onSeek(t);
      }
    : null;
  return (
    <>
      <div className="channel-header">
        <label>
          Reference
          <select
            aria-label="Telemetry reference"
            value={
              reference && drivers.some((d) => d.code === reference)
                ? reference
                : ""
            }
            onChange={(e) => setReference(e.target.value)}
          >
            <option value="">
              Follow{" "}
              {name(drivers.find((d) => d.code === focusCode) || drivers[0])}
            </option>
            {choices}
          </select>
        </label>
        <label>
          Compare
          <select
            aria-label="Telemetry challenger"
            value={secondary.code}
            onChange={(e) => setRival(e.target.value)}
          >
            {choices.filter((option) => option.props.value !== primary.code)}
          </select>
        </label>
        <div className="channel-export">
          {["csv", "json"].map((format) => (
            <button
              type="button"
              key={format}
              onClick={() => download(pair, sessionId, format)}
            >
              Export {format.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      {data ? (
        <div className="channel-results">
          <div className="channel-legend">
            <strong>{name(primary)}</strong>
            <strong>{name(secondary)}</strong>
            <span>
              {data.timed ? "Race time" : "Lap distance"} ·{" "}
              {number(position, data.timed ? 2 : 0)} {unit}
            </span>
            {data.charts.length > 4 && (
              <button
                type="button"
                aria-pressed={all}
                onClick={() => setAll(!all)}
              >
                {all
                  ? "Core channels"
                  : "All " + data.charts.length + " channels"}
              </button>
            )}
          </div>
          <div className="channel-scale">
            {[0, 0.5, 1].map((v) => (
              <span key={v}>
                {number(data.lo + v * (data.hi - data.lo), data.timed ? 1 : 0)}{" "}
                {unit}
              </span>
            ))}
          </div>
          {data.charts
            .filter(
              (c) =>
                all ||
                ["s", "th", "br", "delta"].includes(c.key) ||
                data.charts.length <= 4,
            )
            .map((chart) => (
              <Chart
                key={chart.key}
                chart={chart}
                position={position}
                readings={readings}
                lo={data.lo}
                hi={data.hi}
                unit={unit}
                seek={seek}
              />
            ))}
          <p>
            {seek && "Drag any trace to seek. "}
            {data.timed
              ? "Both drivers share the same clock for this loaded segment."
              : "At equal distance the elapsed gap is " +
                name(primary) +
                " minus " +
                name(secondary) +
                ". Negative means " +
                name(primary) +
                " was quicker."}{" "}
            Missing samples leave gaps. Exports contain the recorded rows.
          </p>
          {seek && data.zones.length > 0 && (
            <Zones
              pair={pair}
              zones={data.zones}
              position={position}
              seek={seek}
            />
          )}
        </div>
      ) : (
        <p>
          These drivers have no shared sample window. Try another comparison.
        </p>
      )}
    </>
  );
}

export function TelemetryAnalysis({ drivers = [], ...props }) {
  const [open, setOpen] = useState(false);
  const available = drivers.filter((d) => carRows(d).length > 1);
  if (available.length < 2) return null;
  return (
    <details
      open={open}
      className="telemetry-analysis"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        Telemetry analysis <span>Compare traces · Export data</span>
      </summary>
      {open && <Plots drivers={available} {...props} />}
    </details>
  );
}

import { CornerDNA } from "./CornerDNA.jsx";
export function DistanceTelemetry({
  first,
  second,
  a,
  b,
  la,
  lb,
  loop,
  onLoop,
  ...props
}) {
  const [focus, setFocus] = useState(null);
  const drivers = useMemo(
    () =>
      [
        [first, a, la],
        [second, b, lb],
      ].map(([data, code, lap]) => {
        const label = code + " L" + lap;
        const power = data.powertrain?.map(([t, g, rpm, drs]) => ({
          t,
          g,
          rpm,
          drs,
        }));
        return {
          code: label,
          driver_code: code,
          label,
          lap_number: lap,
          source: data.source,
          timeAtDistance: true,
          telemetry: data.xy?.map(([t, x, y]) => ({ t, x, y })),
          car_samples: data.car.map(([d, t, s, th, br]) => {
            const motor = sampleAtTime(power, t);
            return {
              d,
              t,
              s,
              th,
              br,
              g: motor?.g,
              rpm: motor?.rpm,
              drs: motor?.drs,
            };
          }),
        };
      }),
    [first, second, a, b, la, lb],
  );
  return (
    <>
      <CornerDNA
        drivers={drivers}
        focus={focus}
        onFocus={setFocus}
        current={props.currentTime}
        onSeek={props.onSeek}
        loop={loop}
        onLoop={onLoop}
      />
      <TelemetryAnalysis drivers={drivers} {...props} />
    </>
  );
}
