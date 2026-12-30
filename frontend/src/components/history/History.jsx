import { Lettering } from "@/components/studio/Lettering";
import { DriverDuel } from "./DriverDuel";
import { parallax, Slipstream } from "@/components/studio/RaceArt";
import { Link, useSearchParams } from "react-router-dom";
import { ShareLink, LoadStatus } from "@/components/RaceEvidence";
import { useRaceData } from "@/lib/raceEvidence";
import {
  eventsFor,
  formatMetric,
  metrics,
  metricKeys,
  paceChange,
  scaleFor,
} from "./historyModel";
import "@/styles/analysis-desk.css";
import "./history.css";

const title = (row, teams) => (teams ? row.name : String(row.year));
const rowId = (row) => String(row.id);
const raceName = (r) =>
  (r.name || r.circuit || "Race").replace(/ Grand Prix$/i, " GP");
const roundLabel = (r) => "R" + String(r.round).padStart(2, "0");
const position = (n) => (n > 0 ? "P" + n : "N/A");
const teamLabel = (name) =>
  name.replace(/(?:-AMG Petronas)? (?:Formula 1|F1) Team$/i, "");

function Picker({ label, value, children, change }) {
  return (
    <label className="hist-pick">
      <span>{label}</span>
      <select value={value} onChange={(e) => change(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

function Plot({ events, series, teams, metric, active, choose }) {
  const scale = scaleFor(events, metric);
  const x = (i) => ((i + 0.5) * 100) / events.length;
  const label = (slot, i) =>
    teams ? roundLabel(slot.event) : String(i + 1).padStart(2, "0");
  return (
    <>
      <div className="hist-key">
        {series.map((line, i) => (
          <span data-line={i} key={i}>
            <i />
            {title(line, teams)}
          </span>
        ))}
      </div>
      {scale ? (
        <div className="hist-plot">
          {scale.ticks.map((t) => (
            <div
              className={"hist-grid" + (t === 0 ? " zero" : "")}
              key={t}
              style={{ top: scale.y(t) * 100 + "%" }}
            >
              <span>
                {t}
                {metric.endsWith("_pct") ? "%" : ""}
              </span>
            </div>
          ))}
          <div className="hist-hair" style={{ left: x(active) + "%" }} />
          {series.map((line, n) => (
            <div key={n} data-line={n}>
              {teams && (
                <svg
                  viewBox="0 0 1000 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {events.map(({ rows, event }, i) => {
                    const a = events[i - 1]?.rows[n],
                      b = rows[n];
                    if (
                      !Number.isFinite(a?.[metric]) ||
                      !Number.isFinite(b?.[metric]) ||
                      Number(event.round) !== Number(a.round) + 1
                    )
                      return null;
                    return (
                      <line
                        key={i}
                        x1={x(i - 1) * 10}
                        x2={x(i) * 10}
                        y1={scale.y(a[metric]) * 100}
                        y2={scale.y(b[metric]) * 100}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </svg>
              )}
              {events.map(
                ({ rows }, i) =>
                  Number.isFinite(rows[n]?.[metric]) && (
                    <i
                      key={i}
                      aria-hidden="true"
                      className={i === active ? "chosen" : ""}
                      style={{
                        left: x(i) + "%",
                        top: scale.y(rows[n][metric]) * 100 + "%",
                      }}
                    />
                  ),
              )}
            </div>
          ))}
          {events.map((slot, i) => (
            <span
              key={slot.id}
              className="hist-x"
              style={{ left: x(i) + "%" }}
              hidden={i % Math.ceil(events.length / 7) !== 0}
            >
              {label(slot, i)}
            </span>
          ))}
          <input
            type="range"
            aria-label={teams ? "Race round" : "Circuit index"}
            min={0}
            max={events.length - 1}
            value={active}
            aria-valuetext={raceName(events[active].event)}
            onChange={(e) => choose(Number(e.target.value))}
            disabled={events.length === 1}
            style={{ width: 100 - 100 / events.length + "%" }}
          />
        </div>
      ) : (
        <p className="hist-empty" role="status">
          No {metrics[metric].label.toLowerCase()} readings in these records.
          Choose another metric.
        </p>
      )}
      {scale && events.length > 1 && (
        <p className="hist-help">
          {teams
            ? "Drag across race rounds to inspect the two cars from each team."
            : "Drag across circuits to compare seasons at the same venue. Numbers follow the newest calendar first."}{" "}
          Missing readings leave a gap.
        </p>
      )}
    </>
  );
}

function RaceReadout({
  events,
  series,
  teams,
  metric,
  active,
  choose,
  driver,
}) {
  const slot = events[active];
  return (
    <section className="hist-read" aria-label="Selected race">
      <div className="hist-change">
        <button
          aria-label="Previous race"
          disabled={!active}
          onClick={() => choose(active - 1)}
        >
          ‹
        </button>
        <select
          aria-label="Inspect race"
          value={active}
          onChange={(e) => choose(Number(e.target.value))}
        >
          {events.map(({ event, id }, i) => (
            <option key={id} value={i}>
              {teams ? roundLabel(event) : String(i + 1).padStart(2, "0")} /{" "}
              {raceName(event)}
            </option>
          ))}
        </select>
        <button
          aria-label="Next race"
          disabled={active === events.length - 1}
          onClick={() => choose(active + 1)}
        >
          ›
        </button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h3>{slot.event.circuit || raceName(slot.event)}</h3>
        {series.map((line, n) => {
          const r = slot.rows[n];
          return (
            <article key={n} data-line={n}>
              <div className="hist-score">
                <span>
                  <i />
                  {title(line, teams)}
                </span>
                <strong>{formatMetric(r?.[metric], metric)}</strong>
              </div>
              {r ? (
                <>
                  <p>
                    {roundLabel(r)} ·{" "}
                    {teams
                      ? r.points + " pts"
                      : (r.team || "Team unavailable") +
                        " · " +
                        position(r.grid) +
                        " to " +
                        position(r.position)}{" "}
                    · {r.laps} timed laps
                  </p>
                  {!teams && (
                    <p>
                      {r.telemetry_laps || 0} telemetry laps
                      {r.bundled_laps
                        ? " (" + r.bundled_laps + " archived)"
                        : ""}{" "}
                      · {formatMetric(r.peak_kmh, "peak_kmh")}
                    </p>
                  )}
                  <div className="hist-drivers">
                    {(teams ? r.drivers : [driver]).map((d) => (
                      <Link
                        key={d.code}
                        to={
                          "/ghost-battle/" +
                          encodeURIComponent(r.session_id) +
                          "/race?driver=" +
                          encodeURIComponent(d.code) +
                          "&lap=1"
                        }
                      >
                        Replay {d.code}
                        {teams ? " · " + position(d.position) : ""}
                      </Link>
                    ))}
                    <Link to={"/race/" + encodeURIComponent(r.session_id)}>
                      Briefing
                    </Link>
                  </div>
                </>
              ) : (
                <p>No race record here.</p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function Movement({ line }) {
  const result = paceChange(line.rounds);
  if (!result)
    return (
      <p className="hist-help">
        Four races with lap timing are needed to compare early and recent form.
      </p>
    );
  const value = Math.abs(result.change).toFixed(2);
  return (
    <p className="hist-movement">
      Relative pace{" "}
      {value === "0.00" ? (
        "held steady"
      ) : (
        <>
          {result.change < 0 ? "improved" : "slowed"} by{" "}
          <b>{value} percentage points</b>
        </>
      )}{" "}
      on average across the last {result.count} timed races compared with the
      first {result.count}. Track mix and race conditions also affect this
      comparison.
    </p>
  );
}

function Standings({ data, teams, primary, select }) {
  const labels = teams
    ? ["Team", "GPs", "Pace", "Wins", "Podiums", "Points"]
    : [
        "Season",
        "GPs",
        "Pace",
        "Consistency",
        "Full throttle",
        "Braking",
        "Peak",
        "Telemetry laps",
      ];
  const rows = teams
    ? [...data.teams].sort((a, b) => b.points - a.points)
    : data.seasons;
  return (
    <section className="hist-ledger">
      <h2 className="desk-heading">
        {teams ? "Season development" : "Season fingerprints"}
      </h2>
      <p className="hist-help">
        {teams
          ? "Ranked by recorded Grand Prix points. Pick a team to inspect its progress above."
          : "The selected year and two prior seasons, where recorded. N/A means insufficient samples."}
      </p>
      <div
        tabIndex={0}
        role="region"
        aria-label={teams ? "Team season figures" : "Driver season figures"}
        className="hist-overflow"
      >
        <table>
          <thead>
            <tr>
              {labels.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={title(r, teams)}
                className={primary === r ? "current" : ""}
              >
                <th scope="row">
                  {teams ? (
                    <button
                      aria-pressed={primary === r}
                      onClick={() => select(r)}
                    >
                      {r.name}
                    </button>
                  ) : (
                    r.year
                  )}
                </th>
                <td>{r.races}</td>
                <td>{formatMetric(r.pace_pct, "pace_pct")}</td>
                {teams ? (
                  <>
                    <td>{r.wins}</td>
                    <td>{r.podiums}</td>
                    <td>{r.points}</td>
                  </>
                ) : (
                  <>
                    {[
                      "consistency_pct",
                      "full_throttle_pct",
                      "brake_pct",
                      "peak_kmh",
                    ].map((key) => (
                      <td key={key}>{formatMetric(r[key], key)}</td>
                    ))}
                    <td>{r.telemetry_laps || 0}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Comparison({ data, teams, query, setQuery }) {
  const teamList = data.teams || [];
  const primary = teams
    ? teamList.find((t) => rowId(t) === query.get("team")) || teamList[0]
    : data.seasons[0];
  const others = teamList.filter((t) => t !== primary);
  const rival =
    others.find((t) => rowId(t) === query.get("rival")) || others[0];
  const series = teams ? [primary, rival].filter(Boolean) : data.seasons;
  const keys = metricKeys(teams);
  const metric = keys.includes(query.get("metric"))
    ? query.get("metric")
    : keys[0];
  const events = eventsFor(series, teams);
  const requested = events.findIndex((r) => r.id === query.get("event"));
  const active =
    requested >= 0
      ? requested
      : Math.max(
          0,
          events.findLastIndex(
            (slot) => slot.rows[0] && Number.isFinite(slot.rows[0][metric]),
          ),
        );
  const state = { tab: teams ? "teams" : "dna", year: data.year, metric };
  if (teams && primary) state.team = rowId(primary);
  if (rival) state.rival = rowId(rival);
  if (!teams) state.driver = data.driver.code;
  if (events.length) state.event = events[active].id;
  function update(patch, replace = false) {
    const params = new URLSearchParams({ ...state, ...patch });
    // A plot scrub should not change the API request or discard pointer capture.
    if (!query.has("year") && !patch.year) params.delete("year");
    if (!query.has("driver") && !patch.driver && !patch.year)
      params.delete("driver");
    for (const k of Object.keys(patch)) if (!patch[k]) params.delete(k);
    setQuery(params, { replace, preventScrollReset: true });
  }
  const choose = (i) => update({ event: events[i].id }, true);
  function select(team) {
    update({
      team: rowId(team),
      rival: team === rival ? rowId(primary) : state.rival,
    });
  }
  return (
    <>
      <div className="hist-toolbar">
        <Picker
          label={teams ? "Season" : "Through season"}
          value={data.year}
          change={(year) =>
            update({ year, event: null, team: null, rival: null })
          }
        >
          {data.years.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </Picker>
        {teams ? (
          <>
            <Picker
              label="Team"
              value={primary?.id}
              change={(id) => select(teamList.find((t) => rowId(t) === id))}
            >
              {teamList.map((t) => (
                <option key={t.id} value={t.id}>
                  {teamLabel(t.name)}
                </option>
              ))}
            </Picker>
            {rival && (
              <Picker
                label="Compare with"
                value={rival.id}
                change={(id) => update({ rival: id })}
              >
                {others.map((t) => (
                  <option key={t.id} value={t.id}>
                    {teamLabel(t.name)}
                  </option>
                ))}
              </Picker>
            )}
          </>
        ) : (
          <Picker
            label="Driver"
            value={data.driver.code}
            change={(driver) => update({ driver, event: null })}
          >
            {data.drivers.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} · {d.name.split(" ").at(-1)}
              </option>
            ))}
          </Picker>
        )}
        <Picker
          label="Metric"
          value={metric}
          change={(metric) => update({ metric })}
        >
          {keys.map((key) => (
            <option key={key} value={key}>
              {metrics[key].label}
            </option>
          ))}
        </Picker>
        <ShareLink href={"/history?" + new URLSearchParams(state)}>
          Copy comparison
        </ShareLink>
      </div>
      {!events.length ? (
        <p className="desk-notice" role="status">
          No recorded races in this window. Try a different season
          {!teams ? " or driver" : ""}.
        </p>
      ) : (
        <>
          <div className="hist-grid-layout">
            <section className="hist-main">
              <div className="desk-rubric">
                {primary.year || data.year} / {primary.races} races /{" "}
                {primary.laps} timed laps
              </div>
              <div className="hist-heading">
                <h2>
                  <Lettering>
                    {teams ? primary.name : data.driver.name}
                  </Lettering>
                </h2>
                <div>
                  <strong>{formatMetric(primary[metric], metric)}</strong>
                  <small>
                    {metric === "points"
                      ? "Total race points"
                      : metrics[metric].label}
                  </small>
                </div>
              </div>
              <p className="hist-help">{metrics[metric].description}</p>
              <Plot {...{ events, series, teams, metric, active, choose }} />
            </section>
            <RaceReadout
              {...{
                events,
                series,
                teams,
                metric,
                active,
                choose,
                driver: data.driver,
              }}
            />
          </div>
          <Movement line={primary} />
          <details className="hist-method">
            <summary>How we compare laps</summary>
            <p className="hist-help">
              We exclude opening laps, identified pit laps and known wet tyres.
              At least five cars must have timing for the same lap. Laps outside
              7% of its median are removed. Pace requires three usable laps and
              consistency requires five.
            </p>
            {!teams && (
              <p className="hist-help">
                We sample up to five available telemetry laps per race. Archived
                FastF1 readings fill gaps where the database has no car data.
                Throttle and braking use the median lap share of sampled
                intervals. A circuit match uses the venue, so a layout change or
                resurfacing can affect year-to-year results.
              </p>
            )}
          </details>
          <Standings {...{ data, teams, primary, select }} />
        </>
      )}
    </>
  );
}

export default function History() {
  const [query, setQuery] = useSearchParams();
  const teams = query.get("tab") === "teams";
  const filters = new URLSearchParams();
  if (query.get("year")) filters.set("year", query.get("year"));
  if (!teams && query.get("driver"))
    filters.set("driver", query.get("driver").toUpperCase());
  const path =
    "insights/" +
    (teams ? "teams" : "dna") +
    (filters.size ? "?" + filters : "");
  const record = useRaceData(path, true);
  const year = query.get("year") || record.value?.year;
  // A shared duel can render from static files before the live history
  // request finishes. Keep the incoming panels below its scroll target.
  const sharedRound = query.get("duel");
  const duel = !teams && (
    <DriverDuel
      year={Number(year)}
      driver={query.get("driver")?.toUpperCase() || undefined}
      rival={query.get("against")?.toUpperCase() || undefined}
      roundId={sharedRound}
    />
  );
  const tabLink = (tab) =>
    "/history?tab=" + tab + (year ? "&year=" + encodeURIComponent(year) : "");
  return (
    <main className="analysis-desk hist">
      <header className="hist-header" {...parallax}>
        <div>
          <div className="desk-rubric">
            Performance archive {year && " / " + year}
          </div>
          <h1 key={String(teams)}>
            <Lettering>{teams ? "Team" : "Driver"}</Lettering>{" "}
            <em>
              <Lettering delay={80}>{teams ? "development" : "DNA"}</Lettering>
            </em>
          </h1>
        </div>
        <div
          className="hist-motion"
          aria-hidden="true"
          key={teams ? "team" : "dna"}
        >
          <Slipstream />
          {teams ? (
            <img src="/studio/view-1.webp" alt="" />
          ) : (
            <div className="hist-helix">
              {Array.from({ length: 48 }, (_, i) => (
                <i key={i} style={{ "--rung": i }} />
              ))}
            </div>
          )}
        </div>
        <nav aria-label="Archive views">
          <Link to={tabLink("dna")} aria-current={!teams ? "page" : undefined}>
            Driver DNA
          </Link>
          <Link to={tabLink("teams")} aria-current={teams ? "page" : undefined}>
            Team tracker
          </Link>
        </nav>
      </header>
      {sharedRound && duel}
      {record.value && record.error && <LoadStatus record={record} />}
      {record.value?.stale && (
        <p role="status" className="desk-notice">
          Showing a saved analysis.{" "}
          <button onClick={record.retry}>Retry</button>
        </p>
      )}
      {record.value ? (
        <Comparison data={record.value} {...{ query, setQuery, teams }} />
      ) : (
        <div className="desk-notice">
          <LoadStatus record={record}>
            Reading race timing and telemetry…
          </LoadStatus>
          {record.error && (
            <Link
              className="desk-secondary"
              to={"/history?tab=" + (teams ? "teams" : "dna")}
            >
              Open latest season
            </Link>
          )}
        </div>
      )}
      {!sharedRound && duel}
    </main>
  );
}
