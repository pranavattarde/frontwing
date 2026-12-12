import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cachedFeature, fetchFeaturedRace } from "@/lib/featuredRace";
import { comparisonPath } from "@/lib/raceEvidence";

function useFeature() {
  const [data, setData] = useState(cachedFeature);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const feature = await fetchFeaturedRace(
          AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        );
        if (!controller.signal.aborted) {
          setData(feature);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        busy = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 300000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt]);
  return {
    data,
    error,
    retry: () => {
      setError(false);
      setAttempt((n) => n + 1);
    },
  };
}

function GapChart({ feature }) {
  const { moment, crossings, surnames } = feature;
  const [selectedLap, setSelectedLap] = useState(moment.last);
  const selected =
    crossings.find((p) => p.lap === selectedLap) || crossings.at(-1);
  const a = surnames?.[moment.a] || moment.a;
  const b = surnames?.[moment.b] || moment.b;
  const chartWidth = 600,
    chartHeight = 105;
  const min = Math.min(0, ...crossings.map((p) => p.lead));
  const max = Math.max(0, ...crossings.map((p) => p.lead));
  const span = max - min || 1;
  const first = moment.first,
    last = moment.last;
  const total = last - first + 1;
  // Columns stay aligned to lap numbers, even when a timing line crossing is missing.
  const x = (lap) => chartWidth * ((lap - first + 0.5) / total);
  const y = (lead) => 15 + ((max - lead) / span) * (chartHeight - 32);
  const path = crossings
    .map(
      (p, i) =>
        (i && p.lap === crossings[i - 1].lap + 1 ? "L" : "M") +
        x(p.lap) +
        "," +
        y(p.lead),
    )
    .join(" ");
  const lapOptions = Array.from({ length: total }, (_, i) => first + i);
  const currentIndex = crossings.indexOf(selected);
  function step(event) {
    const movement = {
      ArrowRight: currentIndex + 1,
      ArrowLeft: currentIndex - 1,
      Home: 0,
      End: crossings.length - 1,
    };
    if (!(event.key in movement)) return;
    event.preventDefault();
    const next =
      crossings[
        Math.max(0, Math.min(crossings.length - 1, movement[event.key]))
      ];
    setSelectedLap(next.lap);
    event.currentTarget.parentElement
      .querySelector('[data-lap="' + next.lap + '"]')
      ?.focus();
  }
  return (
    <section
      id="timing-line"
      className="desk-analysis"
      aria-labelledby="timing-title"
    >
      <header>
        <p className="desk-kicker">
          <i aria-hidden="true" />
          Timing analysis
        </p>
        <h2 id="timing-title">
          {moment.kind === "pit" ? "Inside the pit cycle" : "The lead change"}
          <b>.</b>
        </h2>
        <p className="desk-duel">
          {a} vs {b}
          <span>Gap at the timing line</span>
        </p>
      </header>
      <div className="desk-chart">
        <div className="desk-chart-head">
          <span>
            {a}’s lead <b>/ seconds</b>
          </span>
          <span>
            L{first}–L{last}
          </span>
        </div>
        <div
          className="desk-plot"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const lap =
              first +
              Math.min(
                total - 1,
                Math.max(
                  0,
                  Math.floor(((e.clientX - box.left) * total) / box.width),
                ),
              );
            if (crossings.some((row) => row.lap === lap)) setSelectedLap(lap);
          }}
        >
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Gap in seconds across laps ${first} to ${last}; positive values put ${a} ahead`}
          >
            {[0.25, 0.5, 0.75].map((v) => (
              <line
                key={v}
                className="grid-line"
                y1={chartHeight * v}
                y2={chartHeight * v}
                x2={chartWidth}
              />
            ))}
            <line className="zero" x2={chartWidth} y1={y(0)} y2={y(0)} />
            <line
              className="guide"
              x1={x(selected.lap)}
              x2={x(selected.lap)}
              y2={chartHeight}
            />
            <path className="trace" d={path} />
            {crossings.map((p) => (
              <circle
                key={p.lap}
                className={p.lap === selected.lap ? "selected" : "sample"}
                cx={x(p.lap)}
                cy={y(p.lead)}
                r={p.lap === selected.lap ? 4.5 : 3}
              />
            ))}
          </svg>
          <span
            className="desk-zero"
            style={{ top: `calc(${(y(0) / chartHeight) * 100}% - 1.25em)` }}
          >
            0
          </span>
          {crossings
            .filter((p) => p.pitA || p.pitB)
            .map((p) => (
              <span
                key={p.lap}
                className="desk-pit-label"
                style={{
                  left: `${(x(p.lap) / chartWidth) * 100}%`,
                  top: `calc(${(y(p.lead) / chartHeight) * 100}% ${y(p.lead) > chartHeight / 2 ? "- 1.9em" : "+ .8em"})`,
                }}
              >
                {[p.pitA && moment.a, p.pitB && moment.b]
                  .filter(Boolean)
                  .join("/")}{" "}
                PIT
              </span>
            ))}
        </div>
        <div
          className="desk-laps"
          role="group"
          aria-label="Select lap at the timing line"
          style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
        >
          {lapOptions.map((lap) => {
            const measured = crossings.some((p) => p.lap === lap);
            return (
              <button
                key={lap}
                type="button"
                data-lap={lap}
                disabled={!measured}
                aria-pressed={lap === selected.lap}
                aria-label={
                  measured ? "Show lap " + lap : "No crossing for lap " + lap
                }
                onKeyDown={step}
                onClick={() => setSelectedLap(lap)}
              >
                L{lap}
              </button>
            );
          })}
        </div>
      </div>
      <div className="desk-reading">
        <p className="desk-meta">At the line / Lap {selected.lap}</p>
        <div aria-live="polite" aria-atomic="true">
          <strong>
            {Math.abs(selected.lead).toFixed(3)}
            <small>s</small>
          </strong>
          <p>
            {selected.lead === 0
              ? "Level at the line"
              : (selected.lead > 0 ? a : b) + " ahead"}
          </p>
        </div>
        <Link
          className="desk-link"
          to={comparisonPath(
            feature.id,
            moment.a,
            selected.lap,
            moment.b,
            selected.lap,
          )}
        >
          Compare this lap <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </section>
  );
}

export function FeaturedRace() {
  const { data, error, retry } = useFeature();
  const m = data?.moment;
  const lusail = data?.id?.includes("qatar");
  const hasCrossings = m && data.crossings?.length > 0;
  const a = data?.surnames?.[m?.a] || m?.a;
  const b = data?.surnames?.[m?.b] || m?.b;
  const briefing =
    "/race/" +
    encodeURIComponent(data?.id || "latest") +
    (m ? "?moment=" + encodeURIComponent(m.id) : "");
  return (
    <>
      <section className="desk-story" aria-labelledby="home-heading">
        <div className="desk-story-copy">
          <p className="desk-kicker">
            <i aria-hidden="true" />
            {data?.name || "Latest classified race"} <b>/</b> Race briefing
          </p>
          <h1
            id="home-heading"
            className={a && a.length > 8 ? "wide-name" : ""}
          >
            {a ? "How " + a : "Inside the race"}{" "}
            <em>{a ? "got ahead." : "weekend."}</em>
          </h1>
          <p className="desk-dek">
            {m
              ? m.kind === "pit"
                ? `${b} led into the pit cycle. By the end of lap ${m.last}, ${a} was ahead. Follow the gap across both stops.`
                : `${b} led at the end of lap ${m.first}. On lap ${m.last}, ${a} crossed the line first. Compare the two laps.`
              : "Explore the latest classification, trace where drivers gained time and replay their recorded laps."}
          </p>
          <div className="desk-story-actions">
            <Link className="feature-button" to={briefing}>
              Open race briefing <span aria-hidden="true">↗</span>
            </Link>
            {hasCrossings ? (
              <a className="desk-link" href="#timing-line">
                Inspect the timing
              </a>
            ) : (
              <Link className="desk-link" to="/ghost-battle">
                Open Ghost Battle
              </Link>
            )}
          </div>
        </div>
        <figure className="desk-photo">
          <img
            src={lusail ? "/lusail-race-illustration.webp" : "/race-duel.webp"}
            width={lusail ? 1536 : 1672}
            height={lusail ? 1024 : 941}
            fetchpriority="high"
            alt="Illustration of two open-wheel cars racing through a corner."
          />
          <figcaption>
            <span>
              {lusail ? "Lusail International Circuit" : "Grand Prix racing"}
            </span>
            <span>Race illustration</span>
          </figcaption>
        </figure>
      </section>
      {hasCrossings && <GapChart key={data.id + "/" + m.id} feature={data} />}
      {error && (
        <p className="desk-status" role="status">
          {data
            ? "Showing the last saved race briefing."
            : "The latest timing could not be loaded."}{" "}
          <button className="desk-link" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {!data && !error && (
        <p className="desk-status" role="status">
          Reading the latest classified race…
        </p>
      )}
      {data && !m && (
        <p className="desk-status">
          The latest classification is available. Verified timing moments will
          appear here when published.
        </p>
      )}
    </>
  );
}
