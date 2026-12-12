import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import "@/styles/analysis-desk.css";
import { getBackendUrl } from "@/lib/api";

export function SessionWorkspace({ title, children }) {
  const { raceId } = useParams();
  const [view, setView] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch(
          getBackendUrl() +
            "/sessions/" +
            encodeURIComponent(raceId) +
            "/briefing",
          { signal: controller.signal },
        );
        if (!response.ok)
          throw new Error(
            response.status === 404
              ? "This session has no entry in the race archive."
              : "The race archive is temporarily unavailable.",
          );
        const session = await response.json();
        if (!controller.signal.aborted) setView({ raceId, session });
      } catch (error) {
        if (!controller.signal.aborted)
          setView((old) =>
            old?.raceId === raceId && old.session
              ? old
              : { raceId, error: error.message },
          );
      } finally {
        loading = false;
      }
    }
    load();
    const interval = setInterval(load, 5 * 60_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [raceId, attempt]);

  const current = view?.raceId === raceId ? view : null;
  const session = current?.session;
  const parentRace = "/race/" + encodeURIComponent(raceId);
  const titleId = "session-workspace-title";
  const checkedDate = session?.timing_checked_at
    ? new Date(session.timing_checked_at)
    : null;
  return (
    <main className="analysis-desk session-desk" aria-labelledby={titleId}>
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
      <header className="session-mast">
        <div>
          <p className="desk-rubric">
            {title}
            {session?.round ? " / Round " + session.round : ""}
          </p>
          <h1 id={titleId}>
            {session ? session.name : title}
            <em>{session?.year}</em>
          </h1>
          {session && (
            <p className="desk-dek">
              {[session.circuit, session.type, session.date]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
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
      {session ? (
        <div key={session.id}>{children(session)}</div>
      ) : (
        <div
          className={"desk-notice" + (current?.error ? "" : " desk-loading")}
          role="status"
        >
          {current?.error || "Loading race records…"}
          {current?.error && (
            <button
              className="desk-secondary"
              onClick={() => {
                setView(null);
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
    </main>
  );
}
