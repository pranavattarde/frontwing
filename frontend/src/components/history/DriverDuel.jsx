import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ShareLink } from "../RaceEvidence";
import { loadArchiveFile } from "@/lib/publicArchive";
import { preferences, ghostUrl } from "../paddock/preferences";
import { duelRoster, duelPair, comparePace, venueHistory } from "./duelModel";
import "./driverDuel.css";

const round = (r) => "R" + String(r.round).padStart(2, "0");
const gap = (ms) => (Math.abs(ms) / 1000).toFixed(3) + " s";
const advantage = (delta, a, b) =>
  delta == null
    ? "No comparison"
    : delta === 0
      ? "Level"
      : (delta > 0 ? a : b) + " faster by " + gap(delta);
const clock = (t) =>
  Math.floor(t / 60000) +
  ":" +
  ((t % 60000) / 1000).toFixed(3).padStart(6, "0");

// Season JSON is shared with publicArchive's bounded cache. No backend
// requests and no historical downloads until the venue view is opened.
function useArchive(keys) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState({});
  const key = keys.join(",");
  useEffect(() => {
    if (!key) return;
    let live = true;
    Promise.all(
      key.split(",").map((k) => loadArchiveFile(k === "index" ? k : Number(k))),
    )
      .then((values) => {
        if (live) setResult({ key, attempt, values });
      })
      .catch(() => {
        if (live) setResult({ key, attempt, error: true });
      });
    return () => {
      live = false;
    };
  }, [key, attempt]);
  return result.key === key && result.attempt === attempt
    ? { ...result, retry: () => retry((n) => n + 1) }
    : {};
}

function Loading({ file }) {
  return (
    <p role="status">
      {file.error ? (
        <>
          Season archive unavailable.{" "}
          <button type="button" onClick={file.retry}>
            Try again
          </button>
        </>
      ) : (
        "Reading archived timing…"
      )}
    </p>
  );
}

function DuelChart({ summary, a, b, active, choose }) {
  const { rows } = summary;
  const extent = Math.max(100, ...rows.map((r) => Math.abs(r.delta)));
  const index = rows.indexOf(active);
  return (
    <div className="duel-plot">
      <div className="duel-level">
        <strong>{a} faster</strong>
        <span>{gap(extent)}</span>
      </div>
      <div className="duel-bars">
        {rows.map((row, i) => (
          <span
            key={row.id}
            data-side={
              row.delta == null
                ? "empty"
                : row.delta > 0
                  ? "a"
                  : row.delta < 0
                    ? "b"
                    : "flat"
            }
            aria-hidden="true"
            data-current={active === row}
          >
            <i style={{ height: (Math.abs(row.delta) * 46) / extent + "%" }} />
            {i % Math.ceil(rows.length / 7) === 0 && (
              <small>{round(row)}</small>
            )}
          </span>
        ))}
        <input
          type="range"
          min="0"
          max={rows.length - 1}
          step="1"
          value={index}
          disabled={rows.length < 2}
          onChange={(e) => choose(rows[+e.target.value].id)}
          style={{ width: 100 - 100 / rows.length + "%" }}
          aria-label="Compare race pace by round"
          aria-valuetext={active.name + ", " + advantage(active.delta, a, b)}
        />
      </div>
      <div className="duel-level">
        <strong>{b} faster</strong>
        <span>{gap(extent)}</span>
      </div>
      <p>
        Drag or use arrow keys to inspect a round. Gaps mark insufficient
        timing.
      </p>
    </div>
  );
}

function EarlierVisits({ years, row, a, b }) {
  const archive = useArchive(years);
  if (!archive.values) return <Loading file={archive} />;
  const rows = venueHistory(archive.values, row, a, b);
  if (!rows.length)
    return <p>No earlier visits to this venue in the selected seasons.</p>;
  return (
    <div className="duel-visits">
      {rows.map((r) => (
        <div key={r.id}>
          <b>
            {r.year} / {round(r)}
          </b>
          <span>
            {advantage(r.delta, a, b)} · {r.count} laps
          </span>
        </div>
      ))}
    </div>
  );
}

function Readout({ summary, active, choose, a, b, older }) {
  const { example } = active;
  return (
    <div className="duel-round">
      <select
        value={active.id}
        aria-label="Inspect head-to-head round"
        onChange={(e) => choose(e.target.value)}
      >
        {summary.rows.map((row) => (
          <option key={row.id} value={row.id}>
            {round(row)} / {row.name}
          </option>
        ))}
      </select>
      <div aria-live="polite">
        <h3>{advantage(active.delta, a, b)}</h3>
        {example ? (
          <>
            <p>
              {a} was quicker on {active.wins} of {active.count} matched laps
              {active.ties ? " with " + active.ties + " tied" : ""}.
              {active.team ? " They raced for the same team." : ""}
            </p>
            <div className="duel-example">
              <span>Closest lap to median</span>
              <b>L{example.lap}</b>
              <span>
                {a} <b>{clock(example.a)}</b>
              </span>
              <span>
                {b} <b>{clock(example.b)}</b>
              </span>
            </div>
          </>
        ) : (
          <p>
            {active.both
              ? active.count + " usable laps here. At least five are needed."
              : "The pair did not both enter this race."}
          </p>
        )}
      </div>
      {example && (
        <div className="duel-links">
          <Link
            to={
              "/ghost-battle/" +
              encodeURIComponent(active.id) +
              "/race?" +
              new URLSearchParams({
                driver: a,
                against: b,
                lap: example.lap,
                view: "split",
              })
            }
          >
            Replay lap {example.lap}
          </Link>
          <Link to={ghostUrl(active.id, [a, b], 0, a, "split")+"&cockpit=1"}>
            Ghost Battle
          </Link>
          <ShareLink href={"/history?"+new URLSearchParams({tab:"dna",year:active.year,driver:a,against:b,duel:active.id})+"#pace-duel"}>Copy duel</ShareLink>
        </div>
      )}
      {older.length > 0 && active.venue !== "neutral" && (
        <VenueToggle years={older} row={active} a={a} b={b} />
      )}
    </div>
  );
}

function VenueToggle(props) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Earlier visits to this circuit</summary>
      {open && <EarlierVisits {...props} />}
    </details>
  );
}

function Season({
  races,
  prefs,
  driver,
  older,
  year,
  years,
  chooseYear,
  initialRival,
  initialRound,
}) {
  const [user, setUser] = useState(driver);
  const [against, setAgainst] = useState(initialRival);
  const [roundId, choose] = useState(initialRound);
  useEffect(()=>{
    if (initialRound && location.hash==="#pace-duel" && races.some(r=>r.session_id===initialRound)) {
      document.getElementById("pace-duel")?.scrollIntoView({block:"start",behavior:"instant"});
    }
  },[initialRound,races]);
  const roster = useMemo(() => duelRoster(races), [races]);
  const pair = useMemo(
    () => duelPair(races, roster, prefs, user, against),
    [races, roster, prefs, user, against],
  );
  const a = pair.driver,
    b = pair.rival?.code;
  const summary = useMemo(() => comparePace(races, a, b), [races, a, b]);
  const { count, total, wins, strongest, trend, delta } = summary;
  const active = summary.rows.find((r) => r.id === roundId) || summary.latest;
  if (!a || !b || !active)
    return <p>Fewer than two drivers are listed in this season.</p>;
  return (
    <>
      <div className="duel-selectors">
        <label>
          Season
          <select
            value={year}
            onChange={(e) => chooseYear(+e.target.value, a, b)}
          >
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <label>
          Driver
          <select
            value={a}
            onChange={(e) => {
              setUser(e.target.value);
              setAgainst("");
              choose(null);
            }}
          >
            {roster.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} / {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Compare with
          <select
            value={b}
            onChange={(e) => {
              setAgainst(e.target.value);
              choose(null);
            }}
          >
            {pair.others.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} / {d.name}
                {d.team ? " (teammate, " + d.team + " GPs)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {user && user !== a && (
        <p>
          {user} has no entry in this archive. Showing {a} instead.
        </p>
      )}
      {count > 0 ? (
        <div className="duel-layout">
          <div>
            <div className="duel-summary">
              <div>
                <span>Median race advantage</span>
                <strong>
                  {delta === 0 ? (
                    "Level"
                  ) : (
                    <>
                      {delta > 0 ? a : b} <em>{gap(delta)}</em>
                    </>
                  )}
                </strong>
              </div>
              <p>
                {a} led on pace at {wins} of {count} races
                {summary.ties ? ", " + summary.ties + " tied" : ""}.<br />
                {total.toLocaleString()} matched laps across {count} of{" "}
                {races.length} rounds.
              </p>
            </div>
            <DuelChart {...{ summary, a, b, active, choose }} />
          </div>
          <Readout {...{ summary, active, choose, a, b, older }} />
        </div>
      ) : (
        <p>
          No rounds have five matched laps for {a} and {b}. Try another pairing.
        </p>
      )}
      {count > 0 && (
        <div className="duel-notes">
          <div>
            <b>Recent form</b>
            <p>
              {trend == null
                ? "Six comparable rounds are needed to show a trend."
                : a +
                  (trend === 0
                    ? " held level"
                    : (trend > 0 ? " gained " : " lost ") +
                      gap(trend) +
                      " per lap") +
                  " against " +
                  b +
                  " over the last three comparable races versus the previous three."}
            </p>
          </div>
          {strongest && (
            <button type="button" onClick={() => choose(strongest.id)}>
              <span>Largest {a} advantage</span>
              <b>
                {strongest.name} / {gap(strongest.delta)}
              </b>
            </button>
          )}
        </div>
      )}
      <details className="duel-method">
        <summary>How the timing is matched</summary>
        <p>
          Each bar shows the median lap-time difference on the same numbered
          laps. The season figure gives each comparable race equal weight. We
          skip lap one, recorded wet and intermediate stints, known tyre changes
          and laps without five timed cars. Both times must be within 7% of the
          field median. Missing stint data, traffic and race conditions can
          affect the comparison. Circuit history uses up to three earlier
          archived seasons, including layout changes. Video and telemetry
          coverage vary by session.
        </p>
      </details>
    </>
  );
}

export function DriverDuel({ driver, year, prefs, rival, roundId }) {
  const [saved] = useState(preferences);
  const [override, setOverride] = useState(null);
  const index = useArchive(["index"]);
  const years = index.values?.[0]?.years || [];
  const context = [year, driver, rival, roundId, prefs?.drivers, prefs?.teams].join("/");
  const requested = override?.context === context ? override : null;
  const preferred = requested?.selected;
  const selected = preferred || (years.includes(+year) ? +year : years[0]);
  const archive = useArchive(selected ? [selected] : []);
  return (
    <section id="pace-duel" className="driver-duel" aria-label="Driver DNA head to head">
      <div className="desk-rubric">Driver DNA / Head to head {index.values?.[0]?.through && <span> · Archive through {index.values[0].through}</span>}</div>
      <h2>Race pace duel</h2>
      {index.error ? (
        <Loading file={index} />
      ) : index.values && !years.length ? (
        <p>No archived seasons are available.</p>
      ) : !archive.values ? (
        <Loading file={archive} />
      ) : (
        <Season
          key={context + "/" + selected}
          races={archive.values[0]}
          prefs={prefs || saved}
          driver={requested?.a || driver}
          initialRival={requested?.b || rival}
          initialRound={requested ? null : roundId}
          years={years}
          year={selected}
          older={years.filter((y) => y < selected).slice(0, 3)}
          chooseYear={(next, a, b) =>
            setOverride({ context, selected: next, a, b })
          }
        />
      )}
    </section>
  );
}
