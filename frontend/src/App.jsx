import { useCallback, useEffect, useState, lazy, Suspense } from "react";
import {
  BrowserRouter,
  Link,
  Routes,
  Route,
  useLocation,
} from "react-router-dom";
import { BriefingRoom } from "./pages/BriefingRoom";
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

// The 3D engine is fetched only when the user opens Ghost Battle.
const GhostBattle3D = lazy(() => import("./pages/GhostBattle3D"));
const Paddock = lazy(() => import("./pages/Paddock"));
const History = lazy(() => import("./components/history/History"));
const RacePlayer = lazy(() => import("./components/race-clock/RacePlayer"));
const loadingBattle = (
  <div className="p-12 font-mono text-xs text-text-muted" role="status">
    Opening Ghost Battle…
  </div>
);

function RoutePosition() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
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
  return null;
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
                <Route path="/" element={<BriefingRoom />} />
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
                      <header>
                        <p className="eyebrow">FrontWing / 404</p>
                        <h1>Page not found.</h1>
                        <p>
                          This address doesn’t match a race, replay or
                          investigation.
                        </p>
                      </header>
                      <Link className="reference-action" to="/">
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
