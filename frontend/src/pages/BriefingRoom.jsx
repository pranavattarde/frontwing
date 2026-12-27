import { Lettering } from "@/components/studio/Lettering";
import { Slipstream, parallax } from "@/components/studio/RaceArt";
import { beginTurn } from "@/lib/pendingInvestigations";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FeaturedRace } from "@/components/FeaturedRace";
import { raceOutline } from "@/components/track-relief/outline";
import { QuestionBar } from "@/components/QuestionBar";
import {
  fetchHistory,
  fetchCurrentJob,
  fetchHeroCurrent,
  fetchEditorialCurrent,
} from "@/lib/api";
import { generateId } from "@/lib/utils";
import { staleFeed, usePublication } from "@/lib/publication";

async function readWeekend(_key, signal) {
  const data = await fetchHeroCurrent(signal);
  return data?.event_name ? data : null;
}
async function readNews(_key, signal) {
  const data = await fetchEditorialCurrent(signal);
  return data?.featured_stories?.length || data?.trending_insights?.length
    ? data
    : null;
}

const QUESTIONS = [
  [
    "Compare laps",
    "Compare Norris and Verstappen's fastest laps at the latest Grand Prix",
  ],
  ["Explain a result", "What changed the result at the latest Grand Prix?"],
  [
    "Tyre analysis",
    "Analyze Leclerc's tyre degradation at the latest Grand Prix",
  ],
];
const clean = (value) => {
  const decoder = document.createElement("textarea");
  decoder.innerHTML = String(value || "");
  return decoder.value
    .replace(/<[^>]*(?:>|$)/g, "")
    .replace(/[\u2013\u2014]|\u0393\u00c7[\u00f4\u00f6]/g, ":")
    .trim();
};
const isStrategy = (item) =>
  item.investigation_metadata?.type === "strategy" ||
  item.session === "Strategy" ||
  item.provider_used === "strategy-planner" ||
  item.type === "strategy" ||
  item.conversation_id?.startsWith("strat-");

function Dialog({ title, onClose, children, kind = "schedule" }) {
  const panel = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector("button")?.focus();
    const keyDown = (event) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      const controls = [
        ...panel.current.querySelectorAll('button, a[href], [tabindex="0"]'),
      ].filter(
        (element) => element.getClientRects().length && !element.disabled,
      );
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", keyDown);
    const otherDialogs = [
      "toggle-command-palette",
      "toggle-search-overlay",
      "frontwing-open-auth-modal",
      "frontwing-toggle-sidebar",
    ];
    otherDialogs.forEach((event) => window.addEventListener(event, onClose));
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keyDown);
      otherDialogs.forEach((event) =>
        window.removeEventListener(event, onClose),
      );
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div className={`home-dialog-layer home-dialog-${kind}`}>
      <button
        className="home-dialog-scrim"
        onClick={onClose}
        aria-label={`Close ${title}`}
        tabIndex={-1}
      />
      <section
        ref={panel}
        className="home-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-dialog-title"
      >
        <header>
          <div>
            <span className="home-kicker">
              FRONTWING /{" "}
              {kind === "schedule" ? "RACE WEEKEND" : "FROM THE PADDOCK"}
            </span>
            <h2 id="home-dialog-title">{title}</h2>
          </div>
          <button onClick={onClose} aria-label="Close dialog">
            Close <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="home-dialog-content">{children}</div>
      </section>
    </div>
  );
}

function RaceContext({ race, loading, now, onSchedule, onRetry }) {
  if (!race)
    return (
      <aside className="weekend-bar" aria-label="Race weekend">
        <span className="desk-kicker" role="status">
          {loading ? "Loading the race calendar…" : "Race calendar unavailable"}
        </span>
        {!loading && (
          <button className="desk-link" onClick={onRetry}>
            Retry
          </button>
        )}
      </aside>
    );
  const circuit = raceOutline(race.location, race.event_name, race.season);
  const sessions = (race.sessions || [])
    .filter((item) => Number.isFinite(Date.parse(item.utc)))
    .sort((a, b) => Date.parse(a.utc) - Date.parse(b.utc));
  const first = sessions[0],
    last = sessions.at(-1);
  const date =
    first &&
    new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).formatRange(new Date(first.utc), new Date(last.utc));
  const label =
    race.freshness === "stale"
      ? "Last known weekend"
      : last && Date.parse(last.utc) + 4 * 3600000 < now
        ? "Last race weekend"
        : first && Date.parse(first.utc) > now
          ? "Next race weekend"
          : "Race weekend";
  return (
    <aside className="weekend-bar" aria-label="Current race weekend">
      <div className="weekend-race">
        <span className="desk-meta">
          {label}
          {race.round_number
            ? " / R" + String(race.round_number).padStart(2, "0")
            : ""}
        </span>
        <strong>{race.event_name}</strong>
      </div>
      <div className="weekend-venue">
        {circuit && (
          <svg viewBox={circuit.viewBox} aria-hidden="true">
            <path d={circuit.path} />
          </svg>
        )}
        <div>
          <span>{circuit?.name || race.circuit_name || race.location}</span>
          {race.track_length_km > 0 && race.turns > 0 && (
            <span className="venue-spec">
              {race.track_length_km} km · {race.turns} turns
            </span>
          )}
        </div>
      </div>
      <button
        className="weekend-date"
        onClick={onSchedule}
        aria-label={`View weekend schedule for ${race.event_name}`}
      >
        <span className="desk-meta">{date || race.season}</span>
        <strong>
          <Lettering>Weekend schedule</Lettering> <b aria-hidden="true">+</b>
        </strong>
      </button>
    </aside>
  );
}

function Countdown({ race }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const next = race?.sessions
    ?.filter((s) => Date.parse(s.utc) > now)
    .sort((a, b) => Date.parse(a.utc) - Date.parse(b.utc))[0];
  if (!next) return null;
  const diff = Math.floor((Date.parse(next.utc) - now) / 1000);
  const time = [
    Math.floor(diff / 3600) % 24,
    Math.floor(diff / 60) % 60,
    diff % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return (
    <p className="home-countdown">
      {next.name} in {Math.floor(diff / 86400)}d {time}
    </p>
  );
}

export function BriefingRoom() {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (
      location.hash === "#race-engineer" ||
      new URLSearchParams(location.search).get("q")
    ) {
      window.dispatchEvent(new CustomEvent("frontwing-focus-input"));
    }
  }, [location.hash, location.search, location.key]);
  const weekend = usePublication("weekend", readWeekend);
  const stories = usePublication("news", readNews);
  const editorial = stories.value;
  const [dialog, setDialog] = useState(null);
  const closeDialog = useCallback(() => setDialog(null), []);
  const [prefill, setPrefill] = useState(() => ({
    question: new URLSearchParams(window.location.search).get("q") || "",
    revision: 0,
  }));
  const suggest = useCallback((question) => {
    setPrefill((previous) => ({ question, revision: previous.revision + 1 }));
  }, []);
  const [authenticated, setAuthenticated] = useState(
    !!localStorage.getItem("frontwing_token"),
  );
  const [latest, setLatest] = useState(null);
  const [now, setNow] = useState(Date.now());
  const loadHistory = useCallback(async () => {
    const signedIn = !!localStorage.getItem("frontwing_token");
    setAuthenticated(signedIn);
    if (!signedIn) {
      setLatest(null);
      return;
    }
    try {
      const [history, job] = await Promise.all([
        fetchHistory({ limit: 1, sort: "recent", preview: true }),
        fetchCurrentJob(),
      ]);
      const recent = history?.investigations?.[0];
      setLatest(
        job &&
          (!recent ||
            Date.parse(job.created_at) >= Date.parse(recent.timestamp))
          ? {
              id: job.conversation_id || job.thread_key,
              question: job.question,
              type: job.workspace,
            }
          : recent || null,
      );
    } catch {
      setLatest(null);
    }
  }, []);
  useEffect(() => {
    loadHistory();
    const prefillQuery = (event) => {
      if (event.detail?.query) suggest(event.detail.query);
    };
    window.addEventListener("frontwing-auth-changed", loadHistory);
    window.addEventListener("frontwing-auth-unauthorized", loadHistory);
    window.addEventListener("frontwing-history-updated", loadHistory);
    window.addEventListener("frontwing-prefill-query", prefillQuery);
    const clock = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      clearInterval(clock);
      window.removeEventListener("frontwing-auth-changed", loadHistory);
      window.removeEventListener("frontwing-auth-unauthorized", loadHistory);
      window.removeEventListener("frontwing-history-updated", loadHistory);
      window.removeEventListener("frontwing-prefill-query", prefillQuery);
    };
  }, [loadHistory, suggest]);
  const submit = (question) => {
    if (!question.trim()) return;
    if (!localStorage.getItem("frontwing_token")) {
      window.dispatchEvent(new CustomEvent("frontwing-open-auth-modal"));
      return false;
    }
    const id = generateId();
    const investigation = {
      id,
      question,
      display_title: question,
      status: "loading",
      exchanges: [],
      timestamp: new Date().toISOString(),
      pinned: false,
      group_id: null,
    };
    beginTurn("engineer", id, question);
    window.dispatchEvent(
      new CustomEvent("frontwing-chat-created", { detail: investigation }),
    );
    navigate(`/investigate/${id}`);
  };
  const openArchive = () =>
    window.dispatchEvent(new CustomEvent("frontwing-toggle-sidebar"));
  const race =
    weekend.value && (weekend.error || staleFeed(weekend.value, now))
      ? { ...weekend.value, freshness: "stale" }
      : weekend.value;
  const news = [
    ...(editorial?.featured_stories || []),
    ...(editorial?.trending_insights || []),
  ];

  return (
    <main className="race-home">
      <FeaturedRace>
        <RaceContext
          race={race}
          loading={!weekend.error}
          now={now}
          onSchedule={() => setDialog("schedule")}
          onRetry={weekend.retry}
        />
      </FeaturedRace>
      <section
        className="home-investigate"
        {...parallax}
        id="race-engineer"
        aria-labelledby="engineer-title"
      >
        <Slipstream/>
        <header>
          <p className="desk-kicker">
            <i aria-hidden="true" />
            <strong className="race-index">04</strong> / Race Engineer
          </p>
          <h2 id="engineer-title">
            <Lettering>Ask the engineer</Lettering>
            <b>.</b>
          </h2>
        </header>
        <div className="home-query">
          <label htmlFor="home-question">Ask the race engineer</label>
          <QuestionBar
            variant="hero"
            inputId="home-question"
            placeholder="A driver, a race, or a lap…"
            submitLabel="Investigate"
            prefillValue={prefill.question}
            prefillRevision={prefill.revision}
            onSubmit={submit}
          />
          <div className="home-question-starts">
            <span>Try a question</span>
            <div>
              {QUESTIONS.map(([label, question]) => (
                <button
                  key={label}
                  onClick={() => {
                    suggest(question);
                    window.dispatchEvent(
                      new CustomEvent("frontwing-focus-input"),
                    );
                  }}
                >
                  {label} <span aria-hidden="true">+</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="home-returning">
          {latest ? (
            <button
              onClick={() =>
                navigate(
                  isStrategy(latest)
                    ? `/strategy?id=${latest.id}`
                    : `/investigate/${latest.id}`,
                )
              }
            >
              <span>Continue your last investigation</span>
              <strong>{latest.display_title || latest.question}</strong>
            </button>
          ) : null}
          <button
            className="home-text-link"
            onClick={
              authenticated
                ? openArchive
                : () =>
                    window.dispatchEvent(
                      new CustomEvent("frontwing-open-auth-modal"),
                    )
            }
          >
            {authenticated
              ? "Open your archive"
              : "Sign in to save investigations"}{" "}
            <span aria-hidden="true">↗</span>
          </button>
        </div>
        <button
          className="desk-link home-news"
          onClick={() => setDialog("news")}
        >
          News &amp; race debriefs <span aria-hidden="true">+</span>
        </button>
      </section>

      {dialog === "schedule" && (
        <Dialog title="The weekend schedule" onClose={closeDialog}>
          <div className="home-schedule-intro">
            <h3>{race?.event_name || "Race calendar"}</h3>
            <p>
              {race?.location} {race?.season && ` / ${race.season}`}
            </p>
          </div>
          <Countdown race={race} />
          {race?.freshness === "stale" && (
            <p role="status">
              Last verified{" "}
              {race.last_updated
                ? new Date(race.last_updated).toLocaleString()
                : "at an earlier refresh"}{" "}
              <button
                className="desk-link"
                disabled={weekend.loading}
                onClick={weekend.retry}
              >
                {weekend.loading ? "Refreshing…" : "Refresh schedule"}
              </button>
            </p>
          )}
          {race?.sessions?.length ? (
            <>
              <div className="home-schedule-legend">
                <span>Session</span>
                <span>Indian Standard Time</span>
                <span>At the circuit</span>
              </div>
              <div className="home-schedule-list">
                {race.sessions.map((session, index) => (
                  <div key={`${session.name}-${index}`}>
                    <strong>{session.name}</strong>
                    <time dateTime={session.utc}>{session.ist}</time>
                    <span>{session.local}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p>The schedule is currently unavailable.</p>
          )}
        </Dialog>
      )}
      {dialog === "news" && (
        <Dialog title="From the paddock" kind="news" onClose={closeDialog}>
          <p className="home-news-intro">
            {(stories.error && editorial) || staleFeed(editorial, now)
              ? "Showing the last saved news."
              : "Race reporting and debriefs from the original sources."}{" "}
            {editorial?.last_updated && (
              <time dateTime={editorial.last_updated}>
                Updated {new Date(editorial.last_updated).toLocaleString()}
              </time>
            )}{" "}
            <button
              className="desk-link"
              disabled={stories.loading}
              onClick={stories.retry}
            >
              {stories.loading ? "Refreshing…" : "Refresh news"}
            </button>
          </p>
          {news.length ? (
            <div className="home-news-list">
              {news.map((item, index) => {
                const title = clean(item.title || item.headline);
                const source = item.source_url || item.sourceUrl;
                const href = /^https?:\/\//i.test(source || "") ? source : null;
                return (
                  <article key={item.id || index}>
                    <span>
                      {item.source_outlet || item.source || "Race reporting"}
                    </span>
                    <h3>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {title} <span aria-hidden="true">↗</span>
                        </a>
                      ) : (
                        title
                      )}
                    </h3>
                    {item.summary && <p>{clean(item.summary)}</p>}
                  </article>
                );
              })}
            </div>
          ) : (
            <p role="status">
              {!stories.error
                ? "Opening the feed…"
                : "The editorial feed is temporarily unavailable."}
            </p>
          )}
          <a
            className="home-text-link"
            href="https://www.formula1.com/en/latest"
            target="_blank"
            rel="noopener noreferrer"
          >
            Visit Formula 1 news <span aria-hidden="true">↗</span>
          </a>
        </Dialog>
      )}
    </main>
  );
}
