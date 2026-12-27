import { Lettering } from "@/components/studio/Lettering";
import { ShowCar } from "./studio/ShowCar";
import { parallax } from "./studio/RaceArt";
import { raceOutline } from "./track-relief/outline";
import { useState } from "react";
import { usePublication } from "@/lib/publication";
import { Link } from "react-router-dom";
import { cachedFeature, fetchFeaturedRace } from "@/lib/featuredRace";
import { comparisonPath } from "@/lib/raceEvidence";

function readFeature(_key, signal) {
  return fetchFeaturedRace(
    AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
  );
}

function useFeature() {
  const { value, error, retry, loading } = usePublication(
    "feature",
    readFeature,
  );
  // Previously stored classifications are a fallback, never the initial
  // answer to a fresh "latest" request.
  return { data: value || (error && cachedFeature()), error, retry, loading };
}

function GapChart({ feature }) {
  const { moment, crossings, surnames } = feature;
  const [selectedLap, setSelectedLap] = useState(moment.last);
  const [hoverLap, preview] = useState(null);
  const hover = crossings.find((row) => row.lap === hoverLap);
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
  function lapAt(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const lap =
      first + Math.min(total - 1, Math.max(0, Math.floor(ratio * total)));
    return crossings.some((row) => row.lap === lap) ? lap : null;
  }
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
          <Lettering>
            {moment.kind === "pit" ? "Inside the pit cycle" : "The lead change"}
          </Lettering>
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
          onPointerMove={(event) => {
            if (event.pointerType === "mouse") preview(lapAt(event));
          }}
          onPointerLeave={() => preview(null)}
          onClick={(event) => {
            const lap = lapAt(event);
            if (lap !== null) setSelectedLap(lap);
            preview(null);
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
            {hover && hover !== selected && (
              <g>
                <line
                  className="preview-rule"
                  x1={x(hover.lap)}
                  x2={x(hover.lap)}
                  y1={0}
                  y2={chartHeight}
                />
                <circle
                  className="preview"
                  cx={x(hover.lap)}
                  cy={y(hover.lead)}
                  r={4.5}
                />
              </g>
            )}
          </svg>
          {hover && hover !== selected && (
            <span
              aria-hidden="true"
              className="preview-readout"
              style={{
                left: `clamp(6rem, ${x(hover.lap) / 6}%, 100% - 6rem)`,
                top: y(hover.lead) < 50 ? "68%" : "3%",
              }}
            >
              L{hover.lap} ·{" "}
              {hover.lead === 0
                ? "Level"
                : (hover.lead > 0 ? moment.a : moment.b) +
                  " ahead " +
                  Math.abs(hover.lead).toFixed(3) +
                  "s"}
            </span>
          )}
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
                data-preview={lap === hoverLap && selected.lap !== lap}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse" && measured) preview(lap);
                }}
                onPointerLeave={() => preview(null)}
                onFocus={() => preview(lap)}
                onBlur={() => preview(null)}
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
          <strong key={selected.lap}>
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

export function FeaturedRace({ children }) {
  const { data, error, retry, loading } = useFeature();
  const m = data?.moment;
  const outline = data && raceOutline("", data.name, data.year);
  const hasCrossings = m && data.crossings?.length > 0;
  const a = data?.surnames?.[m?.a] || m?.a;
  const b = data?.surnames?.[m?.b] || m?.b;
  const briefing =
    "/race/" +
    encodeURIComponent(data?.id || "latest") +
    (m ? "?moment=" + encodeURIComponent(m.id) : "");
  return (
    <>
      <section
        className="starting-grid"
        aria-labelledby="home-heading"
        {...parallax}
      >
        <div className="grid-art" aria-hidden="true">
          <svg viewBox="0 0 1000 600" preserveAspectRatio="none" fill="none">
            <path fill="currentColor" d="M70 600 530 0H1000V600Z" />
            <path stroke="currentColor" strokeWidth="16" d="M37 600 497 0" />
            <path stroke="currentColor" strokeWidth="4" d="M11 600 471 0" />
            <g className="flow-lines">
              {Array.from({ length: 46 }, (_, i) => (
                <path
                  key={i}
                  d={`M0 ${368 + i * 4} C 387 ${350 + i * 5} 440 ${38 + i * 7} 1020 ${89 + i * 5}`}
                />
              ))}
            </g>
          </svg>
          {outline && (
            <svg className="briefing-map" viewBox={outline.viewBox} fill="none">
              <path
                d={outline.path}
                stroke="currentColor"
                opacity=".25"
                strokeWidth="13"
              />
              <path
                d={outline.path}
                stroke="currentColor"
                strokeWidth="1.2"
                pathLength="1"
              />
            </svg>
          )}
        </div>
        <div className="grid-copy">
          <p className="desk-kicker">
            <i aria-hidden="true" />
            <strong className="race-index">01</strong> /
            {data
              ? [data.year, data.name].filter(Boolean).join(" / ")
              : "Formula 1 / Race analysis"}
          </p>
          <h1 id="home-heading">
            <Lettering>Race</Lettering>{" "}
            <em>
              <Lettering delay={74}>Briefing</Lettering>
              <b>.</b>
            </em>
          </h1>
          <p className="desk-dek">
            {m
              ? m.kind === "pit"
                ? `${b} led into the pit cycle. By lap ${m.last}, ${a} was ahead. See how the gap changed across both stops.`
                : `${b} led on lap ${m.first}. On lap ${m.last}, ${a} crossed the line first. See where the lead changed hands.`
              : data?.stale
                ? "Explore the saved classification and compare recorded lap times."
                : "See where the race changed. Compare lap telemetry, replay the field in 3D and test a different pit call."}
          </p>
          <div className="desk-story-actions">
            <Link className="feature-button" to={briefing}>
              <Lettering>Open race report</Lettering>{" "}
              <span aria-hidden="true">↗</span>
            </Link>
            {hasCrossings ? (
              <a className="desk-link" href="#timing-line">
                Inspect timing
              </a>
            ) : (
              <Link className="desk-link" to="/ghost-battle">
                Ghost Battle
              </Link>
            )}
          </div>
        </div>
        <ShowCar />
      </section>
      {children}
      {hasCrossings && <GapChart key={data.id + "/" + m.id} feature={data} />}
      {(error || data?.stale) && (
        <p className="desk-status" role="status">
          {data
            ? "Showing the last saved race briefing."
            : "The latest timing could not be loaded."}{" "}
          <button className="desk-link" disabled={loading} onClick={retry}>
            {loading ? "Refreshing…" : "Retry"}
          </button>
        </p>
      )}
      {!data && !error && (
        <p className="desk-status" role="status">
          Reading the latest classified race…
        </p>
      )}
      {data && !m && !error && !data.stale && (
        <p className="desk-status">
          The latest classification is available. Verified timing moments will
          appear here when published.
        </p>
      )}
    </>
  );
}
