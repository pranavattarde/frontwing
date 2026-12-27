import { useState } from "react";
import { Lettering } from "./studio/Lettering";
import { Link, useSearchParams } from "react-router-dom";
import { comparisonPath, useRaceData } from "@/lib/raceEvidence";
import "./race-evidence.css";

export function ShareLink({ href, children = "Copy link" }) {
  const [result, setResult] = useState(null);
  const url = new URL(href, window.location.origin).href;
  return (
    <span className="ev-share">
      <button
        type="button"
        className="ev-link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setResult({ url, copied: true });
          } catch {
            setResult({ url });
          }
        }}
      >
        {result?.url === url && result.copied ? "Link copied" : children}
      </button>
      {result?.url === url && !result.copied && (
        <input
          aria-label="Link to share"
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
        />
      )}
    </span>
  );
}

export function LoadStatus({ record, children }) {
  return (
    <p role="status" className="ev-note">
      {record.value && record.error && "Showing the last available data. "}
      {record.error || children}
      {record.error && (
        <button type="button" className="ev-link ml-3" disabled={record.loading} onClick={record.retry}>
          {record.loading ? "Refreshing…" : "Retry"}
        </button>
      )}
    </p>
  );
}

function Gap({ label, a, b, value, extent }) {
  return (
    <div>
      <small>{label}</small>
      <strong>{value === 0 ? "Level" : (value > 0 ? a : b) + " ahead"}</strong>
      <span>{Math.abs(value).toFixed(3)} s</span>
      <div className="gap-bar" aria-hidden="true">
        <i data-behind={value<0} style={{"--gap": Math.abs(value)/extent, "--side": value>0 ? 1 : -1}}/>
      </div>
    </div>
  );
}
function tyre(entry) {
  return (
    [entry[0], entry[1] == null ? null : entry[1] + " laps"]
      .filter(Boolean)
      .join(" · ") || "Unrecorded"
  );
}

export function RaceMoments({ session }) {
  const [query, setQuery] = useSearchParams();
  const record = useRaceData(
    encodeURIComponent(session.id) + "/evidence",
    true,
  );
  const data = record.value;
  const moments = data?.moments || [];
  const selected =
    moments.find((m) => m.id === query.get("moment")) || moments[0];
  const base = "/race/" + encodeURIComponent(session.id);
  return (
    <section className="ev-brief" aria-labelledby="turning-points">
      <div className="ev-heading">
        <div>
          <p className="ev-kicker">Timing analysis</p>
          <h2 id="turning-points"><Lettering>Where the race changed</Lettering></h2>
        </div>
        <Link className="ev-link" to={"/ghost-battle/" + session.id + "/race"}>
          Full race replay
        </Link>
        <Link className="ev-link" to={"/ghost-battle/" + session.id + "/laps"}>
          Explore recorded laps
        </Link>
      </div>
      {data && record.error && <LoadStatus record={record} />}
      {data?.stale && !session.stale && (
        <p className="ev-note" role="status">Showing saved timing. <button onClick={record.retry}>Retry</button></p>
      )}
      {!data ? (
        <LoadStatus record={record}>Reading the lap crossings…</LoadStatus>
      ) : data.archiveThrough ? (
        <p className="ev-note">Recorded lap times are available. Race moments and full replays need the timing service.</p>
      ) : data.timing_only ? (
        <p className="ev-note">Recorded lap times are available. Waiting for crossing times to verify race moments.</p>
      ) : !selected ? (
        <p className="ev-note">
          The published crossings do not establish a lead change or a pit-cycle
          swap for this race.
        </p>
      ) : (
        <>
          {query.has("moment") && selected.id !== query.get("moment") && (
            <p role="status">
              This shared moment is absent from the current timing revision.
            </p>
          )}
          <div className="ev-moments">
            <nav aria-label="Race moments">
              {moments.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  aria-pressed={m.id === selected.id}
                  onClick={() =>
                    setQuery({ moment: m.id }, { preventScrollReset: true })
                  }
                >
                  <small>
                    LAPS {m.first}–{m.last}
                  </small>
                  <strong>
                    {m.a} / {m.b}
                  </strong>
                  <span>
                    {m.kind === "pit" ? "Pit-cycle swap" : "Lead change"}
                  </span>
                </button>
              ))}
            </nav>
            <article className="ev-story" key={selected.id} aria-live="polite">
              <p className="ev-kicker">
                {selected.kind === "pit"
                  ? "Across the pit stops"
                  : "At the timing line"}
              </p>
              <h3>
                {selected.a} moved ahead of {selected.b}
              </h3>
              <div className="ev-gap">
                <Gap
                  label={"End of lap " + selected.first}
                  {...selected}
                  extent={Math.max(.001, Math.abs(selected.before), Math.abs(selected.after))}
                  value={selected.before}
                />
                <Gap
                  label={"End of lap " + selected.last}
                  {...selected}
                  extent={Math.max(.001, Math.abs(selected.before), Math.abs(selected.after))}
                  value={selected.after}
                />
              </div>
              <details>
                <summary>Tyres at each crossing</summary>
                <table>
                  <thead>
                    <tr>
                      <th>Driver</th>
                      <th>Lap {selected.first}</th>
                      <th>Lap {selected.last}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[selected.a, selected.b].map((d, i) => (
                      <tr key={d}>
                        <th>{d}</th>
                        <td>{tyre(selected.tyres[i])}</td>
                        <td>{tyre(selected.tyres[i + 2])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
              <div className="ev-actions">
                <Link className="ev-link" to={"/ghost-battle/" + session.id + "/race?lap=" + selected.first + "&driver=" + selected.a+"&against="+selected.b+"&view=split"}>
                  Watch from lap {selected.first}
                </Link>
                <Link
                  className="ev-action"
                  to={comparisonPath(
                    session.id,
                    selected.a,
                    selected.last,
                    selected.b,
                    selected.last,
                  )}
                >
                  Compare lap {selected.last}
                </Link>
                <ShareLink href={base + "?moment=" + selected.id}>
                  Copy moment link
                </ShareLink>
              </div>
            </article>
          </div>
        </>
      )}
      {data && (
        <p className="ev-caption">
          {data.source} · {data.lap_count} laps
          {data.checked_at && <> · Revision {data.revision} · Checked {new Date(data.checked_at).toLocaleDateString()}</>}
        </p>
      )}
    </section>
  );
}

const gap = (seconds) =>
  Math.abs(seconds).toFixed(2) + " s " + (seconds < 0 ? "ahead" : "behind");

export function StrategyRecord({ session, driver, pit }) {
  const record = useRaceData(encodeURIComponent(session.id) + "/evidence");
  const [target, setTarget] = useState(null);
  const key = driver + "/" + pit;
  const rows = record.value?.decisions || [];
  return (
    <section className="ev-strategy">
      <p className="ev-kicker">Historical backtest</p>
      <h2>Pit wall track record</h2>
      <p className="ev-note">
        At the end of the lap before boxing, the model picks the closest timed
        rival ahead. It projects the gap at the end of the out-lap using recent
        pace and earlier stops in this race under the same dry or wet
        conditions. The rival must stay out.
      </p>
      {record.value && record.error && <LoadStatus record={record} />}
      {!record.value ? (
        <LoadStatus record={record}>Reading earlier pit decisions…</LoadStatus>
      ) : (
        <>
          <button
            className="ev-action"
            type="button"
            onClick={() => setTarget(key)}
          >
            Forecast {driver} boxing on lap {pit}
          </button>
          {target === key && (
            <StopForecast sessionId={session.id} driver={driver} pit={pit} revision={record.value.revision} />
          )}
          <details>
            <summary>
              {rows.length} recorded pit decisions with observed gaps
            </summary>
            {rows.length > 0 && (
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Box lap",
                        "Driver / rival",
                        "Predicted gap",
                        "Observed gap",
                        "Absolute error",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.driver + r.pit}>
                        <th>{r.pit}</th>
                        <td>
                          {r.driver} / {r.rival}
                        </td>
                        <td>{gap(r.predicted)}</td>
                        <td>{gap(r.observed)}</td>
                        <td>{Math.abs(r.error).toFixed(2)} s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </>
      )}
    </section>
  );
}

export function StopForecast({ sessionId, driver, pit, revision }) {
  const forecast = useRaceData(
    encodeURIComponent(sessionId) +
      "/forecast/" +
      encodeURIComponent(driver) +
      "/" +
      pit + (revision == null ? "" : "?revision=" + encodeURIComponent(revision)),
  );
  const f = forecast.value?.forecast;
  return (
    <div aria-live="polite">
      {!forecast.value ? (
        <LoadStatus record={forecast}>Calculating the gap…</LoadStatus>
      ) : f ? (
        <div className="ev-result">
          <h3>
            {gap(f.predicted)} {f.rival}
          </h3>
          <p>
            At lap {f.after}, using {f.cost_samples} earlier {f.condition}{" "}
            stops.
          </p>
          <p>
            {f.interval
              ? "Historical 10th to 90th percentile range: " +
                gap(f.interval[0]) +
                " to " +
                gap(f.interval[1])
              : "Fewer than five comparable earlier forecasts for an uncertainty range."}
          </p>
          {f.mae != null && (
            <p>
              Mean absolute error {f.mae.toFixed(2)} s across {f.error_samples}{" "}
              earlier forecasts.
            </p>
          )}
        </div>
      ) : (
        <p>
          Insufficient pre-stop pace, rival timing or earlier comparable stops
          for this decision.
        </p>
      )}
    </div>
  );
}
