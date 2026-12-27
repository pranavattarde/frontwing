import {
  useCallback,
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
} from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Routes,
  Route,
  useLocation,
} from "react-router-dom";
import { BriefingRoom } from "./pages/BriefingRoom";
import { Landing } from "./pages/Landing";
import { Lettering } from "./components/studio/Lettering";
import { Chequers, parallax } from "./components/studio/RaceArt";
import { InvestigationThread } from "./pages/InvestigationThread";
import { LapComparison } from "./pages/LapComparison";
import { RaceBriefing } from "./pages/RaceBriefing";
import { StrategyPlayground } from "./pages/StrategyPlayground";
import { StrategyEngineer } from "./pages/StrategyEngineer";
import { RaceNavigation } from "./components/RaceNavigation";
import { RaceFooter } from "./components/RaceFooter";
import { CommandPalette } from "./components/CommandPalette";
import { SearchOverlay } from "./components/SearchOverlay";
import { NotificationContainer } from "./components/Notification";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { DesignSystemShowcase } from "./pages/DesignSystemShowcase";
import { PageMetadata } from "./components/PageMetadata";

// Each workspace loads its interactive renderer separately.
const GhostBattle3D = lazy(() => import("./pages/GhostBattle3D"));
const Paddock = lazy(() => import("./pages/Paddock"));
const History = lazy(() => import("./components/history/History"));
const RacePlayer = lazy(() => import("./components/race-clock/RacePlayer"));
const loadingBattle = (
  <div className="p-12 font-mono text-xs text-text-muted" role="status">
    Opening Ghost Battle…
  </div>
);

function Home() {
  const { hash, search, key } = useLocation();
  // Existing links to the question input and the timing chart predate the tour.
  if (
    hash === "#race-engineer" ||
    hash === "#timing-line" ||
    new URLSearchParams(search).has("q")
  ) {
    return <Navigate replace to={{ pathname: "/briefing", search, hash }} />;
  }
  return <Landing key={key} />;
}

function RoutePosition() {
  const { pathname, hash } = useLocation();
  const previous = useRef(pathname);
  const gate = useRef(null);
  useEffect(() => {
    // A quick visor sweep only on a change of workspace. Filters, replay
    // timestamps and other URL updates must never obscure a running session.
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "paused"
    )
      return;
    const pass = gate.current?.animate?.(
      [
        { transform: "translateX(-110%) skewX(-24deg)" },
        { transform: "translateX(110%) skewX(-24deg)" },
      ],
      { duration: 425, easing: "cubic-bezier(.32,.64,.5,1)" },
    );
    return () => pass?.cancel();
  }, [pathname]);
  useEffect(() => {
    if (!/^\/briefing\/?$/.test(pathname) || hash !== "#timing-line") return;
    const content = document.getElementById("main-content");
    if (!content) return;
    // The timing chart is mounted only after the timing request succeeds.
    const observer = new MutationObserver(reveal);
    function reveal() {
      const chart = document.getElementById("timing-line");
      if (chart) {
        observer.disconnect();
        chart.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
    observer.observe(content, { childList: true, subtree: true });
    reveal();
    return () => observer.disconnect();
  }, [pathname, hash]);

  useEffect(() => {
    // The landing camera restores the previous chapter on Back.
    if (pathname === "/") return;
    if (!window.location.hash) window.scrollTo({ top: 0, behavior: "instant" });
    const content = document.getElementById("main-content");
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "paused"
    )
      return;
    const animation = content?.animate?.([{ opacity: 0.78 }, { opacity: 1 }], {
      duration: 155,
      easing: "ease-out",
    });
    return () => animation?.cancel();
  }, [pathname, hash]);
  return (
    <div aria-hidden="true" className="race-sweep" ref={gate}>
      <i />
      <i />
      <i />
    </div>
  );
}

export default function App() {
  const [account, setAccount] = useState(() =>
    localStorage.getItem("frontwing_token"),
  );
  useEffect(() => {
    const sync = () => setAccount(localStorage.getItem("frontwing_token"));
    const events = [
      "frontwing-auth-changed",
      "frontwing-auth-unauthorized",
      "storage",
    ];
    events.forEach((name) => window.addEventListener(name, sync));
    return () =>
      events.forEach((name) => window.removeEventListener(name, sync));
  }, []);
  const [searchMode, setSearchMode] = useState(null);
  const closeSearch = useCallback(() => setSearchMode(null), []);
  useEffect(() => {
    const command = () =>
      setSearchMode((mode) => (mode === "command" ? null : "command"));
    const search = () =>
      setSearchMode((mode) => (mode === "search" ? null : "search"));
    window.addEventListener("toggle-command-palette", command);
    window.addEventListener("toggle-search-overlay", search);
    return () => {
      window.removeEventListener("toggle-command-palette", command);
      window.removeEventListener("toggle-search-overlay", search);
    };
  }, []);
  return (
    <BrowserRouter>
      <PageMetadata />
      <RoutePosition />
      <ErrorBoundary>
        <CommandPalette
          isOpen={searchMode === "command"}
          onClose={closeSearch}
        />
        <SearchOverlay isOpen={searchMode === "search"} onClose={closeSearch} />
        <NotificationContainer />
        <div className="race-app bg-canvas">
          <RaceNavigation />
          <div id="main-content" tabIndex={-1} className="race-content">
            <ErrorBoundary>
              <Routes key={account || "guest"}>
                <Route path="/" element={<Home />} />
                <Route path="/briefing" element={<BriefingRoom />} />
                <Route
                  path="/paddock"
                  element={
                    <Suspense
                      fallback={<p role="status">Opening your paddock…</p>}
                    >
                      <Paddock />
                    </Suspense>
                  }
                />
                <Route
                  path="/history"
                  element={
                    <Suspense
                      fallback={
                        <p role="status">Opening performance archive…</p>
                      }
                    >
                      <History />
                    </Suspense>
                  }
                />
                <Route
                  path="/investigate/:id"
                  element={<InvestigationThread />}
                />
                <Route path="/strategy" element={<StrategyEngineer />} />
                <Route
                  path="/strategy-engineer"
                  element={<StrategyEngineer />}
                />
                <Route
                  path="/ghost-battle/:raceId/race"
                  element={
                    <Suspense fallback={loadingBattle}>
                      <RacePlayer />
                    </Suspense>
                  }
                />
                <Route
                  path="/ghost-battle/:raceId/laps"
                  element={<LapComparison />}
                />
                <Route path="/race/:raceId" element={<RaceBriefing />} />
                <Route
                  path="/strategy/:raceId"
                  element={<StrategyPlayground />}
                />
                <Route
                  path="/design-system"
                  element={<DesignSystemShowcase />}
                />
                <Route
                  path="/ghost-battle"
                  element={
                    <Suspense fallback={loadingBattle}>
                      <GhostBattle3D />
                    </Suspense>
                  }
                />
                <Route
                  path="/ghost-battle/:raceId"
                  element={
                    <Suspense fallback={loadingBattle}>
                      <GhostBattle3D />
                    </Suspense>
                  }
                />
                <Route
                  path="*"
                  element={
                    <main className="desk-reference desk-missing">
                      <header {...parallax}>
                        <Chequers />
                        <p className="eyebrow">FrontWing / 404</p>
                        <h1>
                          <Lettering>Off track.</Lettering>
                        </h1>
                        <p>
                          This address doesn’t match a race, replay or
                          investigation.
                        </p>
                      </header>
                      <Link className="reference-action" to="/briefing">
                        Open race briefing
                      </Link>
                    </main>
                  }
                />
              </Routes>
            </ErrorBoundary>
            <RaceFooter />
          </div>
        </div>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
