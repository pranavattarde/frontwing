import { useMemo, useState } from "react";
import { useRaceData } from "@/lib/raceEvidence";
import { ShareLink } from "@/components/RaceEvidence";
import { planLink } from "./planLink";
import { accuracy, comparePlans, raceFit, trials, tyres } from "./model";
import "./scenarios.css";

const seconds = (n) => Math.abs(n).toFixed(2) + " s";
const gain = (n) =>
  Math.abs(n) < 0.005 ? "Level" : seconds(n) + (n > 0 ? " ahead" : " behind");
const pct = (x) => (100 * x).toFixed(1) + "%";
const clip = (n, limit) => Math.max(1, Math.min(limit, n));
const compound = (c) => (Object.hasOwn(tyres, c) ? c : "MEDIUM");

function Timeline({ result, a, b, gap }) {
  const [cursor, setCursor] = useState(null);
  const { series } = result;
  const value = series[clip(cursor ?? series.length, series.length) - 1];
  const lo = Math.min(-1, ...series.map((r) => r.low));
  const hi = Math.max(1, gap, ...series.map((r) => r.high));
  const x = (lap) => 6 + ((lap - 1) * 588) / Math.max(1, series.length - 1);
  const y = (t) => 166 - ((t - lo) * 156) / (hi - lo);
  const path = (values, field) =>
    values.map((r) => [x(r.lap), y(r[field])].join(",")).join(" ");
  const polygon =
    path(series, "low") + " " + path([...series].reverse(), "high");
  const label = "Plan A's simulated margin over B at lap " + value.lap;
  return (
    <div className="sim-timeline">
      <div className="sim-row">
        <strong>Plan A against B</strong>
        <output>
          L{value.lap} · {gain(value.median)}
        </output>
      </div>
      <div className="sim-chart">
        <svg
          viewBox="0 0 600 176"
          width="100%"
          role="img"
          aria-label={label + " is " + gain(value.median)}
          onClick={(e) => {
            const bounds = e.currentTarget.getBoundingClientRect();
            setCursor(
              clip(
                Math.round(
                  ((e.clientX - bounds.left) / bounds.width) *
                    (series.length - 1),
                ) + 1,
                series.length,
              ),
            );
          }}
        >
          {[a.lap, b.lap].map((n, i) => (
            <line
              key={i}
              x1={x(n)}
              x2={x(n)}
              y1={0}
              y2={176}
              stroke="var(--keyline)"
              strokeDasharray="5,4"
            />
          ))}
          <line x1="0" x2="600" y1={y(0)} y2={y(0)} stroke="var(--muted)" />
          <line
            x1="0"
            x2="600"
            y1={y(gap)}
            y2={y(gap)}
            stroke="var(--wet)"
            strokeDasharray="6,4"
            strokeWidth="1.5"
          />
          <polygon points={polygon} fill="var(--red)" opacity=".19" />
          <polyline
            points={path(series, "median")}
            fill="none"
            stroke="var(--red)"
            strokeWidth="2.4"
          />
          <line
            x1={x(value.lap)}
            x2={x(value.lap)}
            y1={0}
            y2={176}
            stroke="var(--ink)"
          />
          <circle
            cx={x(value.lap)}
            cy={y(value.median)}
            r={4}
            fill="var(--ink)"
          />
        </svg>
      </div>
      <label className="sim-range">
        L1{" "}
        <input
          type="range"
          min={1}
          max={series.length}
          value={value.lap}
          aria-label="Inspect trial lap"
          onChange={(e) => setCursor(Number(e.target.value))}
        />{" "}
        L{series.length}
      </label>
      <p>
        Middle 80% at L{value.lap} · {gain(value.low)} to {gain(value.high)}
      </p>
      <p className="sim-help">
        Red shows the median. The shaded area spans the 10th to 90th
        percentiles. The dashed horizontal line marks the starting deficit.
      </p>
    </div>
  );
}

function Range({ label, min = 1, max, value, unit = "", onChange, step = 1 }) {
  return (
    <label className="sim-input">
      <span>
        {label}{" "}
        <output>
          {value}
          {unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function Choice({ label, value, onChange, options }) {
  return (
    <label className="sim-input">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
function Plan({ name, plan, first, end }) {
  return (
    <div className="sim-plan">
      <span>
        {name} · L{plan.lap}
      </span>
      <div aria-hidden="true">
        <i
          data-compound={first}
          style={{ width: (plan.lap / end) * 100 + "%" }}
        />
        <i data-compound={plan.tyre} style={{ flexGrow: 1 }} />
      </div>
      <b>
        {first} / {plan.tyre}
      </b>
    </div>
  );
}
export function ScenarioLab({
  initial,
  session,
  driver,
  pit,
  target,
  setPit,
  setTarget,
}) {
  const archive = useRaceData(encodeURIComponent(session.id) + "/evidence");
  const first = compound(driver.stints[0].compound);
  const next = compound(driver.stints[1]?.compound);
  const last = driver.last_lap;
  const reference = clip(
    driver.stints[1] ? driver.stints[0].last || 1 : Math.round(last / 2),
    last - 1,
  );
  const [alt, setAlt] = useState(
    () =>
      initial?.alt ??
      clip(reference + 2 < last ? reference + 2 : reference - 2, last - 1),
  );
  const [altTyre, setAltTyre] = useState(initial?.altTyre ?? next);
  const [weather, setWeather] = useState(initial?.weather ?? "dry");
  const [rain, setRain] = useState(initial?.rain ?? reference);
  const [neutral, setNeutral] = useState(initial?.neutral ?? "none");
  const [neutralLap, setNeutralLap] = useState(
    initial?.neutralLap ?? reference,
  );
  const [gap, setGap] = useState(initial?.gap ?? 1.5);
  const [loss, setLoss] = useState(initial?.loss ?? null);
  const [wearScale, setWearScale] = useState(initial?.wearScale ?? 100);
  const aTyre = compound(target || next);
  const cutoff = Math.min(pit, alt);
  const end = Math.min(
    last,
    Math.max(pit + 1, alt + 1, driver.stints[1]?.last || last),
  );
  const fit = useMemo(
    () => raceFit(archive.value?.laps || [], session.drivers, cutoff),
    [archive.value, session.drivers, cutoff],
  );
  const score = useMemo(
    () => accuracy(archive.value?.decisions || []),
    [archive.value],
  );
  const result = useMemo(
    () =>
      comparePlans({
        a: { lap: pit, tyre: aTyre },
        b: { lap: alt, tyre: altTyre },
        first,
        end,
        fit,
        loss,
        weather,
        rainLap: Math.min(end, rain),
        neutral,
        neutralLap: Math.min(end, neutralLap),
        gap,
        wearScale: wearScale / 100,
      }),
    [
      pit,
      aTyre,
      alt,
      altTyre,
      first,
      end,
      fit,
      loss,
      weather,
      rain,
      neutral,
      neutralLap,
      gap,
      wearScale,
    ],
  );
  if (!result) return null;
  const options = Object.fromEntries(Object.keys(tyres).map((t) => [t, t]));
  const identical = pit === alt && aTyre === altTyre;
  const action =
    pit < alt ? "Undercut" : pit > alt ? "Overcut" : "Same-lap stop";
  function reset() {
    setPit(reference);
    setTarget("");
    setAlt(
      clip(reference + 2 < last ? reference + 2 : reference - 2, last - 1),
    );
    setAltTyre(next);
    setWeather("dry");
    setNeutral("none");
    setRain(reference);
    setNeutralLap(reference);
    setGap(1.5);
    setLoss(null);
    setWearScale(100);
  }
  return (
    <section
      className="sim-lab"
      id="scenario-lab"
      aria-label="Pit stop Monte Carlo"
    >
      <header className="sim-row">
        <div>
          <p className="desk-rubric">{driver.code} / Monte Carlo</p>
          <h2 className="desk-heading">Test two pit windows</h2>
        </div>
        <div className="sim-row">
          <ShareLink
            href={planLink(session.id, {
              driver: driver.code,
              pit,
              target: aTyre,
              alt,
              altTyre,
              weather,
              rain,
              neutral,
              neutralLap,
              gap,
              loss,
              wearScale,
            })}
          >
            Copy both plans
          </ShareLink>
          <button type="button" className="desk-secondary" onClick={reset}>
            Reset assumptions
          </button>
        </div>
      </header>
      <p className="sim-intro">
        Compare two single-stop plans through lap {end}. Both start on {first}.
        Plan A uses the pit controls above and updates here too. Each change
        runs {trials.toLocaleString()} paired trials locally.
      </p>
      <div className="sim-workspace">
        <div className="sim-settings">
          <div className="sim-pair">
            <Range
              label="Plan A stop"
              value={pit}
              max={last - 1}
              onChange={setPit}
            />
            <Range
              label="Plan B stop"
              value={alt}
              max={last - 1}
              onChange={setAlt}
            />
            <Choice
              label="A next tyre"
              value={aTyre}
              onChange={setTarget}
              options={options}
            />
            <Choice
              label="B next tyre"
              value={altTyre}
              onChange={setAltTyre}
              options={options}
            />
          </div>
          <div className="sim-shortcuts">
            <button
              type="button"
              onClick={() => setPit(clip(alt - 2, last - 1))}
              disabled={alt <= 2}
            >
              Box A two laps earlier
            </button>
            <button
              type="button"
              onClick={() => setPit(clip(alt + 2, last - 1))}
              disabled={alt + 2 >= last}
            >
              Two laps later
            </button>
            <button
              type="button"
              onClick={() => {
                setAlt(reference);
                setAltTyre(next);
              }}
            >
              Restore B to baseline
            </button>
          </div>
          <div className="sim-pair">
            <Choice
              label="Surface"
              value={weather}
              onChange={setWeather}
              options={{ dry: "Dry", damp: "Light rain", wet: "Heavy rain" }}
            />
            <Choice
              label="Neutralisation"
              value={neutral}
              onChange={setNeutral}
              options={{
                none: "Green flag",
                sc: "Safety car · 4 laps",
                vsc: "Virtual safety car · 2 laps",
              }}
            />
            {weather !== "dry" && (
              <Range
                label="Rain from lap"
                value={Math.min(end, rain)}
                max={end}
                onChange={setRain}
              />
            )}
            {neutral !== "none" && (
              <Range
                label="Neutralisation from lap"
                value={Math.min(end, neutralLap)}
                max={end}
                onChange={setNeutralLap}
              />
            )}
            <Range
              label="Starting deficit"
              min={0}
              max={12}
              step={0.1}
              value={gap}
              unit=" s"
              onChange={setGap}
            />
            <Range
              label="Tyre wear"
              min={50}
              max={175}
              step={5}
              value={wearScale}
              unit="%"
              onChange={setWearScale}
            />
          </div>
          <Range
            label="Pit loss"
            min={8}
            max={48}
            step={0.5}
            value={loss ?? Number(fit.loss.toFixed(2))}
            unit=" s"
            onChange={setLoss}
          />
          <p className="sim-help">
            {loss != null
              ? "Manual pit loss."
              : fit.stops >= 3
                ? "Median loss estimated from " + fit.stops + " earlier stops."
                : "Using an assumed 22 s loss. Fewer than three suitable earlier stops."}
          </p>
        </div>
        <section className="sim-projection">
          <Plan
            name="A"
            plan={{ lap: pit, tyre: aTyre }}
            first={first}
            end={end}
          />
          <Plan
            name="B"
            plan={{ lap: alt, tyre: altTyre }}
            first={first}
            end={end}
          />
          <div className="sim-stat" aria-live="polite">
            <strong>{identical ? "Level" : pct(result.ahead)}</strong>
            <span>
              {identical
                ? "Both plans use the same stop and tyre."
                : action +
                  " scenario. A erases a " +
                  seconds(gap) +
                  " deficit and leads by lap " +
                  result.next +
                  " in this share of trials."}
            </span>
          </div>
          <p>
            {identical
              ? "Change either plan to separate the curves."
              : "At equal starting time, A is quicker in " +
                pct(result.quicker) +
                " of trials through L" +
                end +
                ". Median result for A · " +
                gain(result.final.median) +
                "."}
          </p>
          <Timeline {...{ result, gap }} a={{ lap: pit }} b={{ lap: alt }} />
        </section>
      </div>
      <details className="sim-method">
        <summary>Tyre degradation and model assumptions</summary>
        <p>
          {archive.error && !archive.value
            ? "Archived timing unavailable. Using default wear and pit loss."
            : archive.value
              ? (archive.error ? "Using the last saved " : "Using ") +
                archive.value.source +
                " timing from laps before L" +
                cutoff +
                "."
              : "Using defaults while the timing archive loads."}{" "}
          Wear is the median lap-to-lap change plus a 0.035 s fuel allowance,
          blended with 30 prior samples. We exclude first and last stint laps,
          laps far from typical pace and changes over 1.3 s. Traffic and track
          evolution can still affect the estimate.
        </p>
        <table>
          <thead>
            <tr>
              <th>Tyre</th>
              <th>Pace offset</th>
              <th>Pairs</th>
              <th>Wear / lap</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(tyres).map(([name, t]) => (
              <tr key={name}>
                <th>{name}</th>
                <td>{t.pace.toFixed(2)} s</td>
                <td>{fit.wear[name].count}</td>
                <td>
                  {((fit.wear[name].rate * wearScale) / 100).toFixed(3)} s
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          These are exploratory single-stop scenarios. A stop at the end of a
          lap starts a fresh tyre on the following lap. Both plans use the same
          driver's baseline pace and initial tyre. Missing or unsupported
          compounds use medium tyres. The comparison ends at the end of stint
          two or one lap after the later stop, whichever is later, capped at the
          driver’s last lap. It omits traffic, mandatory compound rules,
          subsequent stops and overtaking difficulty.
        </p>
        <p>
          Dry offsets are relative to medium. Light rain adds 4 s to slicks,
          with 0 s for intermediates and 1.2 s for wets. Heavy rain adds 11 s to
          slicks, with 3 s for intermediates and 0 s for wets. Rain onset can
          vary by up to three laps. Safety car and virtual safety car periods
          reduce pit loss to 55% and 72% respectively, and pace differences to
          20%. No field bunching is modelled.
        </p>
        <p>
          Fixed random draws make comparisons repeatable. Standard deviations
          are 17.5% for wear, 0.125 s for tyre pace, 0.85 s for shared pit
          conditions and 0.60 s for each stop. The two plans share draws for
          matching stops and tyres. Trial frequencies depend on these
          assumptions. They are uncalibrated estimates.
        </p>
      </details>
      {score && (
        <p className="sim-history">
          <b>Historical gap model · {score.count} decisions</b> Mean absolute
          error {seconds(score.mae)}. Median error magnitude{" "}
          {seconds(score.median)}. {score.within} forecasts were within 2 s. The
          backtest below measures the separate out-lap forecast. The
          hypothetical Monte Carlo choices have no observed finish.
        </p>
      )}
    </section>
  );
}
