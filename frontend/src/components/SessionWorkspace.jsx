import { Lettering } from "@/components/studio/Lettering";
import { useRaceData } from "@/lib/raceEvidence";
import { Link, useParams } from "react-router-dom";
import "@/styles/analysis-desk.css";
import { raceOutline } from "./track-relief/outline";
import { TrackRelief } from "./track-relief/TrackRelief";
import { parallax, Slipstream } from "./studio/RaceArt";

const chapters = {
  "Race briefing": "01",
  "Race replay": "02",
  "Ghost Battle": "02",
  "Strategy playground": "03",
};

export function SessionWorkspace({ title, children }) {
  const { raceId } = useParams();
  const current = useRaceData(encodeURIComponent(raceId) + "/briefing", true);
  const session = current.value;
  const circuit =
    session && raceOutline(session.circuit, session.name, session.year);
  const parentRace = "/race/" + encodeURIComponent(raceId);
  const titleId = "session-workspace-title";
  const checkedDate = session?.timing_checked_at
    ? new Date(session.timing_checked_at)
    : null;
  return (
    <main
      className="analysis-desk session-desk"
      aria-labelledby={titleId}
      data-chapter={chapters[title]}
    >
      <div className="race-banner" {...parallax}>
        <div className="session-road" aria-hidden="true">
          <Slipstream />
        </div>
        <nav aria-label="Breadcrumb" className="desk-trail">
          <Link to="/">FrontWing</Link>
          <span>/</span>
          {title !== "Race briefing" && (
            <>
              <Link to={parentRace}>Race briefing</Link>
              <span>/</span>
            </>
          )}
          <span aria-current="page">{title}</span>
        </nav>
        <header
          className={circuit ? "session-mast has-track-relief" : "session-mast"}
        >
          <div>
            <p className="desk-rubric">
              <strong className="race-index">{chapters[title]}</strong> /{" "}
              {title}
              {session?.round ? " / Round " + session.round : ""}
            </p>
            <h1 id={titleId}>
              <Lettering>{session ? session.name : title}</Lettering>{" "}
              {session && (
                <em>
                  <Lettering>{session.year}</Lettering>
                </em>
              )}
            </h1>
            {session && (
              <p className="desk-dek">
                {[circuit?.name || session.circuit, session.type, session.date]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
          {circuit && <TrackRelief circuit={circuit} />}
          {session?.timing_source && (
            <div className="source-note">
              <span>Timing source</span>
              <strong>{session.timing_source}</strong>
              {checkedDate && !Number.isNaN(+checkedDate) && (
                <small>
                  Checked{" "}
                  {checkedDate.toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                </small>
              )}
            </div>
          )}
        </header>
      </div>
      {session && (current.error || session.stale) && (
        <p className="desk-notice" role="status">
          {session.archiveThrough
            ? "Saved race archive through " +
              session.archiveThrough +
              ". Live timing services are unavailable."
            : "Showing the last available classification."}{" "}
          <button className="desk-secondary" onClick={current.retry}>
            Retry
          </button>
        </p>
      )}
      {session ? (
        <div key={session.id}>{children(session)}</div>
      ) : (
        <div
          className={"desk-notice" + (current?.error ? "" : " desk-loading")}
          role="status"
        >
          {current?.error || "Loading race records…"}
          {current?.error && (
            <button className="desk-secondary" onClick={current.retry}>
              Retry
            </button>
          )}
        </div>
      )}
    </main>
  );
}
