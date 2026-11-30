import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getBackendUrl } from "@/lib/api";

export function SessionWorkspace({ title, children }) {
  const { raceId } = useParams();
  const [view, setView] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(getBackendUrl() + "/sessions/" + encodeURIComponent(raceId) + "/briefing", { signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 404 ? "This session has no entry in the race archive." : "The race archive is temporarily unavailable.");
        const session = await response.json();
        if (!controller.signal.aborted) setView({ raceId, session });
      } catch (error) {
        if (!controller.signal.aborted) setView({ raceId, error: error.message });
      }
    }
    load();
    return () => controller.abort();
  }, [raceId]);

  const current = view?.raceId === raceId ? view : null;
  const session = current?.session;
  return <main className="workspace-page min-h-screen bg-canvas text-text-secondary">
    <div className="max-w-5xl mx-auto px-5 sm:px-9 py-9">
      <nav aria-label="Breadcrumb" className="font-mono text-xs mb-8"><Link to="/">FrontWing</Link>
        {title !== "Race briefing" && <> / <Link to={"/race/" + encodeURIComponent(raceId)}>Race briefing</Link></>}
      </nav>
      <header className="border-b border-border-subtle pb-6 mb-6">
        <p className="eyebrow">{title}{session ? " / Round " + session.round : ""}</p>
        <h1 className="text-display text-text-primary mt-2">{session ? session.year + " " + session.name : title}</h1>
        {session && <p className="mt-2">{[session.circuit, session.type, session.date].filter(Boolean).join(" · ")}</p>}
      </header>
      {session ? <div key={session.id}>{children(session)}</div> : <p role="status">{current?.error || "Loading race records…"}</p>}
    </div>
  </main>;
}
