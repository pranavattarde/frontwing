import { Lettering } from "@/components/studio/Lettering";
import { useState, useEffect, useRef } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { RaceReplayDesk } from "@/components/ghost-battle/RaceReplayDesk";
import { lapCompound, replayEntry } from "@/components/race-clock/replayEntry";
import F1Dropdown from "@/components/ghost-battle/F1Dropdown";
import { GarageRoster } from "@/components/ghost-battle/GarageRoster";
import GridPreview from "@/components/ghost-battle/grid-preview/GridPreview";
import {
  fetchGhostBattleYears,
  fetchGhostBattleGPs,
  fetchGhostBattleRoster,
  fetchGhostBattleData,
} from "@/lib/api";
import "@/components/ghost-battle/battle-desk.css";
import { BattleModes } from "@/components/ghost-battle/BattleModes";
import { usePublication } from "@/lib/publication";

async function readSeasons(_key, signal) {
  const data = await fetchGhostBattleYears(signal);
  if (!data?.years?.length) throw new Error("Season calendar unavailable");
  return data.years;
}
async function readCalendar(key, signal) {
  const data = await fetchGhostBattleGPs(key.split(":")[0], signal);
  if (!data?.gps?.length) throw new Error("Grand Prix calendar unavailable");
  return data.gps;
}
async function readRoster(key, signal) {
  const data = await fetchGhostBattleRoster(key.split(":")[0], signal);
  if (!data?.drivers?.length || !data?.teams?.length)
    throw new Error("Race entries unavailable");
  return data;
}

export function GhostBattle3D() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryYear = searchParams.get("year");
  const { raceId } = useParams();
  const requestedSession =
    searchParams.get("session") ||
    searchParams.get("gp") ||
    (queryYear ? null : raceId);
  const querySession = requestedSession === "latest" ? null : requestedSession;
  const queryDrivers = searchParams.get("drivers");

  const [authRevision, setAuthRevision] = useState(0);
  const seasons = usePublication("seasons:" + authRevision, readSeasons);
  const years = seasons.value || [];
  const isLoadingYears = seasons.loading;
  const requestedYear =
    Number(querySession?.split("_")[0]) || Number(queryYear);
  const selectedYear = years.includes(requestedYear) ? requestedYear : years[0];
  const calendar = usePublication(
    selectedYear ? selectedYear + ":" + authRevision : null,
    readCalendar,
  );
  const gps = calendar.value || [];
  const isLoadingGPs = selectedYear && calendar.loading;
  const gp = querySession
    ? gps.find(
        (r) =>
          r.session_id === querySession ||
          r.alias === querySession ||
          r.name.toLowerCase() === querySession.toLowerCase(),
      )
    : gps.at(-1);
  const selectedSessionId = gp?.session_id || "";
  const selectedGpName = gp?.name || "";

  // Step 3: Roster (Teams and Drivers)
  const entries = usePublication(
    selectedSessionId ? selectedSessionId + ":" + authRevision : null,
    readRoster,
  );
  const roster = entries.value;
  const [selectedDriverCodes, setSelectedDriverCodes] = useState([]);
  const isLoadingRoster = selectedSessionId && entries.loading;

  // Step 4: 3D Ghost Battle Simulation Data
  const [battleData, setBattleData] = useState(null);
  const [isLoadingBattle, setIsLoadingBattle] = useState(false);
  const [battleError, setBattleError] = useState("");
  const activeRequest = useRef(null);
  const selectionContext = useRef(null);

  const archiveError =
    (seasons.error && "The season calendar could not be refreshed.") ||
    (calendar.error && "The race calendar could not be refreshed.") ||
    (entries.error && "The race entry list could not be refreshed.");

  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const authChanged = () => {
      activeRequest.current?.abort();
      setBattleData(null);
      setBattleError("");
      setEditing(false);
      setAuthRevision((revision) => revision + 1);
    };
    window.addEventListener("frontwing-auth-changed", authChanged);
    return () => {
      activeRequest.current?.abort();
      window.removeEventListener("frontwing-auth-changed", authChanged);
    };
  }, []);

  useEffect(() => {
    activeRequest.current?.abort();
    setBattleData(null);
    setEditing(false);
    setSelectedDriverCodes([]);
    setBattleError("");
    selectionContext.current = null;
    setIsLoadingBattle(false);
  }, [selectedSessionId, authRevision]);

  useEffect(() => {
    if (!roster) return;
    const eligible = new Set(roster.drivers.map((d) => d.code));
    const context = [selectedSessionId, queryDrivers, authRevision].join(":");
    const restore = selectionContext.current !== context;
    if (restore) activeRequest.current?.abort();
    selectionContext.current = context;
    setSelectedDriverCodes((previous) => {
      const fromLink = queryDrivers
        ?.split(",")
        .map((code) => code.trim().toUpperCase());
      const defaults = roster.drivers.slice(0, 2).map((d) => d.code);
      const selected = restore ? fromLink || defaults : previous;
      return [...new Set(selected.filter((code) => eligible.has(code)))].slice(
        0,
        22,
      );
    });
  }, [selectedSessionId, queryDrivers, roster, authRevision]);

  // Handle Driver Toggle
  const handleToggleDriver = (code) => {
    setSelectedDriverCodes((prev) => {
      if (prev.includes(code)) {
        return prev.filter((c) => c !== code);
      } else {
        if (prev.length >= 22) return prev;
        return [...prev, code];
      }
    });
  };

  // Handle Team Toggle (auto-selects both of that team's drivers)
  const handleToggleTeam = (team) => {
    const teamDriverCodes = team.drivers.map((d) => d.code);
    const allSelected = teamDriverCodes.every((c) =>
      selectedDriverCodes.includes(c),
    );

    if (allSelected) {
      // Deselect team's drivers
      setSelectedDriverCodes((prev) =>
        prev.filter((c) => !teamDriverCodes.includes(c)),
      );
    } else {
      // Select team's drivers
      setSelectedDriverCodes((prev) => {
        const set = new Set([...prev, ...teamDriverCodes]);
        return Array.from(set).slice(0, 22);
      });
    }
  };

  const battleSectionRef = useRef(null);
  const setupRef = useRef(null);
  const loadingRoster = isLoadingRoster || !roster;
  const entryCount = roster?.drivers.length || 0;
  const chosenTeam =
    roster?.teams.find((team) =>
      team.drivers.some((driver) => selectedDriverCodes.at(-1) === driver.code),
    ) || roster?.teams[0];
  const canGenerate =
    selectedSessionId &&
    !loadingRoster &&
    !isLoadingBattle &&
    selectedDriverCodes.length >= 2;
  const lapPath = selectedSessionId
    ? "/ghost-battle/" + encodeURIComponent(selectedSessionId) + "/laps"
    : null;

  const openedLink = useRef(null);
  useEffect(() => {
    const token = searchParams.toString();
    if (searchParams.get("open") !== "1") {
      openedLink.current = null;
      return;
    }
    if (
      !canGenerate ||
      !queryDrivers ||
      selectedSessionId !== querySession ||
      openedLink.current === token ||
      selectionContext.current !==
        [selectedSessionId, queryDrivers, authRevision].join(":")
    )
      return;
    openedLink.current = token;
    handleGenerateBattle(true);
  });

  async function handleGenerateBattle(shared = false, refresh = false) {
    if (isLoadingBattle || !roster) return;
    const codes = refresh ? battleData.requestedDrivers : selectedDriverCodes;
    if (!codes || codes.length < 2) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    setIsLoadingBattle(true);
    setBattleError("");
    try {
      const data = await fetchGhostBattleData(
        selectedSessionId,
        codes,
        { signal: request.signal, refresh },
      );
      if (request.signal.aborted) return;
      if (!Array.isArray(data?.drivers) || data.drivers.length < 2) {
        setBattleError(
          "Fewer than two selected drivers have a complete recorded trace. Try a different pair.",
        );
        return;
      }
      const entries = new Map(roster.drivers.map((d) => [d.code, d]));
      setBattleData({
        ...data,
        weather: roster?.weather ?? data.weather,
        session_id: selectedSessionId,
        shared: shared === true,
        requestedDrivers: codes,
        drivers: data.drivers.map((driver) => {
          const entry = entries.get(driver.code);
          const identity = replayEntry(driver.code, driver, entry);
          const sameNumber = !entry?.number || Number(entry.number) === identity.number;
          return {
            ...driver,
            ...identity,
            compound: lapCompound(
              driver.compound,
              driver.lap_number,
              sameNumber ? entry?.stints ?? entry?.archivedStints : null,
            ),
          };
        }),
      });
      setEditing(false);
      if (shared !== true && !refresh)
        setSearchParams({
          session: selectedSessionId,
          drivers: selectedDriverCodes.join(","),
        });
      requestAnimationFrame(() => battleSectionRef.current?.focus());
    } catch (error) {
      if (!request.signal.aborted)
        setBattleError(error.name === "TimeoutError"
          ? "The timing service took too long. Try the comparison again."
          : error.message || "The replay could not be loaded.");
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setIsLoadingBattle(false);
      }
    }
  }

  if (battleData && !editing)
    return (
      <main className="battle-page">
        <div
          ref={battleSectionRef}
          tabIndex={-1}
          className="battle-replay-target"
        >
          {battleData.savedAt && (
            <div className="battle-status" role="status">
              {battleData.stale ? "Timing service unavailable. " : ""}
              Saved on this device · {new Date(battleData.savedAt).toLocaleString()}{" "}
              <button type="button" className="battle-text-button"
                disabled={!roster}
                onClick={() => isLoadingBattle ? activeRequest.current?.abort() : handleGenerateBattle(battleData.shared, true)}>
                {isLoadingBattle ? "Cancel refresh" : "Refresh telemetry"}
              </button>
              {battleError && <span> {battleError}</span>}
            </div>
          )}
          <RaceReplayDesk
            data={battleData}
            onEdit={() => {
              activeRequest.current?.abort();
              setEditing(true);
              requestAnimationFrame(() => setupRef.current?.focus());
            }}
          />
        </div>
      </main>
    );

  return (
    <main className="battle-page battle-setup">
      <header className="battle-intro">
        <div className="battle-intro-copy">
          <p className="battle-rubric">
            <b>02</b> / Lap telemetry
          </p>
          <h1>
            <Lettering>Ghost</Lettering>{" "}
            <em>
              <Lettering delay={65}>Battle</Lettering>
            </em>
          </h1>
          <p>
            Put the fastest laps on one clock. Compare braking, speed and sector
            times to see where the gap opens.
          </p>
        </div>
        <GridPreview
          team={chosenTeam}
          race={selectedGpName}
          round={gp?.round}
        />
      </header>
      <BattleModes sessionId={selectedSessionId} current="Fastest laps" />
      <section className="battle-config" aria-labelledby="setup-title">
        <div className="battle-section-heading">
          <div>
            <p className="battle-rubric">01 / Session archive</p>
            <h2 id="setup-title" ref={setupRef} tabIndex={-1}>
              <Lettering>Set up the replay</Lettering>
            </h2>
          </div>
          {battleData && (
            <button
              type="button"
              className="battle-text-button"
              onClick={() => setEditing(false)}
            >
              Return to loaded replay
            </button>
          )}
        </div>
        <div className="battle-config-line">
          <div className="battle-field">
            <label htmlFor="year-select">Season</label>
            <F1Dropdown
              id="year-select"
              value={selectedYear}
              onChange={(v) => setSearchParams({ year: String(v) })}
              disabled={isLoadingYears || isLoadingBattle}
              placeholder="Loading seasons…"
              options={years.map((y) => ({ value: y, label: String(y) }))}
            />
          </div>
          <div className="battle-field">
            <label htmlFor="gp-select">Grand Prix</label>
            <F1Dropdown
              id="gp-select"
              value={selectedSessionId}
              onChange={(v) => setSearchParams({ session: v })}
              disabled={isLoadingGPs || !gps.length || isLoadingBattle}
              placeholder={
                isLoadingGPs ? "Loading races…" : "Select a completed race"
              }
              options={gps.map((r) => ({
                value: r.session_id,
                label:
                  "R" +
                  String(r.round).padStart(2, "0") +
                  " · " +
                  r.name.replace(/ Grand Prix$/i, " GP"),
              }))}
            />
          </div>
          <div className="battle-submit">
            <span aria-live="polite">
              {selectedDriverCodes.length
                ? selectedDriverCodes.length + " drivers selected"
                : "Select at least two drivers"}
            </span>
            <button
              type="button"
              className="battle-primary"
              id="btn-generate-battle"
              disabled={!canGenerate}
              onClick={handleGenerateBattle}
            >
              {isLoadingBattle ? "Loading telemetry…" : "Generate 3D replay"}
            </button>
          </div>
        </div>
        {isLoadingBattle && (
          <p className="battle-status" role="status">
            Loading recorded laps for {selectedGpName}.{" "}
            <button type="button" className="battle-text-button" onClick={() => activeRequest.current?.abort()}>
              Cancel
            </button>
          </p>
        )}
        {roster?.stale && (
          <p className="battle-status" role="status">
            Showing saved race entries. If 3D is unavailable, use the timing
            archive.{" "}
            <Link className="battle-text-button" to={lapPath}>
              Compare recorded lap times
            </Link>{" "}
            <button className="battle-text-button" onClick={entries.retry}>
              Refresh entries
            </button>
          </p>
        )}
        {(battleError || archiveError) && (
          <p className="battle-status" role="alert">
            {battleError || archiveError}{" "}
            <button
              type="button"
              className="battle-text-button"
              onClick={() => {
                setBattleError("");
                seasons.retry();
                calendar.retry();
                entries.retry();
              }}
            >
              Refresh archive
            </button>
          </p>
        )}
        {querySession && !isLoadingGPs && gps.length > 0 && !gp && (
          <p className="battle-status" role="status">
            This race is outside the available archive. Select a completed Grand
            Prix.
          </p>
        )}
      </section>
      <section className="battle-grid-section" aria-labelledby="garage-title">
        <div className="battle-section-heading">
          <div>
            <p className="battle-rubric">
              02 / {entryCount ? entryCount + " race entries" : "Race entries"}
            </p>
            <h2 id="garage-title">
              <Lettering>The garage</Lettering>
            </h2>
          </div>
          {roster && (
            <div className="battle-grid-tools">
              <button
                type="button"
                id="btn-select-all-drivers"
                disabled={
                  isLoadingBattle || selectedDriverCodes.length === entryCount
                }
                onClick={() =>
                  setSelectedDriverCodes(
                    roster.drivers.slice(0, 22).map((d) => d.code),
                  )
                }
              >
                Select all
              </button>
              <button
                type="button"
                id="btn-clear-drivers"
                disabled={isLoadingBattle || !selectedDriverCodes.length}
                onClick={() => setSelectedDriverCodes([])}
              >
                Clear
              </button>
            </div>
          )}
        </div>
        {roster ? (
          <>
            <p className="battle-help">
              Choose a constructor to add both cars, or select individual
              drivers below.
            </p>
            <div className="battle-selector">
              <fieldset
                disabled={isLoadingBattle}
                aria-label="Teams and drivers"
              >
                <GarageRoster
                  teams={roster.teams}
                  selected={selectedDriverCodes}
                  onTeam={handleToggleTeam}
                  onDriver={handleToggleDriver}
                />
              </fieldset>
              <div className="battle-submit battle-lineup">
                <div>
                  <b>
                    {selectedDriverCodes.length} / {Math.min(entryCount, 22)}
                  </b>
                  <span>
                    {selectedDriverCodes.length
                      ? selectedDriverCodes.join(" · ")
                      : "Select two or more drivers"}
                  </span>
                </div>
                <button
                  type="button"
                  className="battle-primary"
                  disabled={!canGenerate}
                  onClick={handleGenerateBattle}
                >
                  {isLoadingBattle ? "Loading telemetry…" : "Start replay"}
                </button>
              </div>
            </div>
            {battleError && <p className="battle-status">{battleError}</p>}
          </>
        ) : (
          <p className="battle-status" role="status">
            {isLoadingRoster
              ? "Reading race entries…"
              : "Choose a completed race to see its entry list."}
          </p>
        )}
      </section>
    </main>
  );
}
export default GhostBattle3D;
