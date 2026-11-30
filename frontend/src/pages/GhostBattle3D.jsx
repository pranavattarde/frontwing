import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { BriefingHeader } from "@/components/BriefingHeader";
import { CircuitCanvas3D } from "@/components/ghost-battle/CircuitCanvas3D";
import { GhostBattleControls } from "@/components/ghost-battle/GhostBattleControls";
import { GhostBattleStatsTable } from "@/components/ghost-battle/GhostBattleStatsTable";
import F1Dropdown from "@/components/ghost-battle/F1Dropdown";
import TeamBadge from "@/components/ghost-battle/TeamBadge";
import TeamCar3D from "@/components/ghost-battle/TeamCar3D";
import DriverAvatar from "@/components/ghost-battle/DriverAvatar";
import {
  fetchGhostBattleYears,
  fetchGhostBattleGPs,
  fetchGhostBattleRoster,
  fetchGhostBattleData,
} from "@/lib/api";

export function GhostBattle3D() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryYear = searchParams.get("year");
  const { raceId } = useParams();
  const querySession = searchParams.get("session") || searchParams.get("gp") || (!queryYear && raceId);
  const queryDrivers = searchParams.get("drivers");

const [years, setYears] = useState([]);
  const [isLoadingYears, setIsLoadingYears] = useState(true);
  const [calendar, setCalendar] = useState(null);
  const [isLoadingGPs, setIsLoadingGPs] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const requestedYear = Number(querySession?.split("_")[0]) || Number(queryYear);
  const selectedYear = years.includes(requestedYear) ? requestedYear : years[0];
  const gps = calendar && calendar.year === selectedYear ? calendar.gps : [];
  const gp = querySession
    ? gps.find(r => r.session_id === querySession || r.name.toLowerCase() === querySession.toLowerCase())
    : gps.at(-1);
  const selectedSessionId = gp?.session_id || "";
  const selectedGpName = gp?.name || "";

  // Step 3: Roster (Teams and Drivers)
  const [roster, setRoster] = useState(null);
  const [selectedDriverCodes, setSelectedDriverCodes] = useState([]);
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);

  // Step 4: 3D Ghost Battle Simulation Data
  const [battleData, setBattleData] = useState(null);
  const [isLoadingBattle, setIsLoadingBattle] = useState(false);
  const [battleError, setBattleError] = useState("");
  const requestGeneration = useRef(0);
  const selectionContext = useRef(null);
  const [authRevision, setAuthRevision] = useState(0);

  // Playback State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const animFrameRef = useRef(null);
  const lastTimestampRef = useRef(null);

  useEffect(() => {
    const authChanged = () => {
      requestGeneration.current++;
      setBattleData(null);
      setBattleError("");
      setIsPlaying(false);
      setAuthRevision((revision) => revision + 1);
    };
    const motionChanged = (event) => {
      if (event.detail?.paused) setIsPlaying(false);
    };
    window.addEventListener("frontwing-auth-changed", authChanged);
    window.addEventListener("frontwing-motion-changed", motionChanged);
    return () => {
      window.removeEventListener("frontwing-auth-changed", authChanged);
      window.removeEventListener("frontwing-motion-changed", motionChanged);
    };
  }, []);

useEffect(() => {
    const refresh = () => { if (!document.hidden) setRefreshTick(n => n + 1); };
    const timer = setInterval(refresh, 5 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    fetchGhostBattleYears().then(data => {
      if (active) setYears(data.years);
    }).catch(() => {
      if (active) setBattleError("The season calendar could not be refreshed.");
    }).finally(() => { if (active) setIsLoadingYears(false); });
    return () => { active = false; };
  }, [authRevision, refreshTick]);

  useEffect(() => {
    if (!selectedYear) return;
    let active = true;
    setIsLoadingGPs(true);
    fetchGhostBattleGPs(selectedYear).then(data => {
      if (active) setCalendar({ year: selectedYear, gps: data.gps });
    }).catch(() => {
      if (active) setBattleError("The race calendar could not be refreshed.");
    }).finally(() => { if (active) setIsLoadingGPs(false); });
    return () => { active = false; };
  }, [selectedYear, refreshTick, authRevision]);

  useEffect(() => {
    setRoster(null);
    setBattleData(null);
    setIsPlaying(false);
    setSelectedDriverCodes([]);
    setBattleError("");
    requestGeneration.current++;
    setIsLoadingBattle(false);
  }, [selectedSessionId, authRevision]);

  useEffect(() => {
    if (!selectedSessionId) return;
    let active = true;
    setIsLoadingRoster(true);
    fetchGhostBattleRoster(selectedSessionId).then(data => {
      if (!active) return;
      setRoster(data);
      const eligible = new Set(data.drivers.map(d => d.code));
      const context = [selectedSessionId, queryDrivers, authRevision].join(":");
      const restore = selectionContext.current !== context;
      selectionContext.current = context;
      setSelectedDriverCodes(previous => {
        const fromLink = queryDrivers?.split(",").map(code => code.trim().toUpperCase());
        const defaults = data.drivers.slice(0, 2).map(d => d.code);
        return (restore ? fromLink || defaults : previous).filter(code => eligible.has(code));
      });
    }).catch(() => {
      if (active) setBattleError("The race entry list could not be refreshed.");
    }).finally(() => { if (active) setIsLoadingRoster(false); });
    return () => { active = false; };
  }, [selectedSessionId, queryDrivers, refreshTick, authRevision]);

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

  // Step 4: Generate 3D Ghost Battle
  const handleGenerateBattle = async () => {
    const generation = ++requestGeneration.current;
    if (!selectedSessionId) {
      setBattleError("Please select a completed Grand Prix session.");
      return;
    }
    if (selectedDriverCodes.length < 2) {
      setBattleError(
        "Please select at least 2 drivers (maximum 22) for the ghost battle.",
      );
      return;
    }

    try {
      setIsLoadingBattle(true);
      setBattleError("");
      setIsPlaying(false);
      setCurrentTime(0);

      const data = await fetchGhostBattleData(
        selectedSessionId,
        selectedDriverCodes,
      );
      if (generation === requestGeneration.current && data?.drivers?.length >= 2) {
        setBattleData(data);
        setIsPlaying(document.documentElement.dataset.motion !== "paused");
        setSearchParams({
          session: selectedSessionId,
          drivers: selectedDriverCodes.join(","),
        });
        setTimeout(() => {
          battleSectionRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        }, 150);
      }
    } catch (err) {
      console.error("[GhostBattle3D] Battle load error:", err);
      if (generation === requestGeneration.current) setBattleError(err.message || "Failed to generate 3D ghost battle.");
    } finally {
      if (generation === requestGeneration.current) setIsLoadingBattle(false);
    }
  };

  // Playback Animation Loop
  const maxLapTime = battleData
    ? Math.max(...battleData.drivers.map((d) => d.lap_time_s)) + 1.5
    : 100;

  useEffect(() => {
    if (!isPlaying) {
      lastTimestampRef.current = null;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }

    const animate = (timestamp) => {
      if (lastTimestampRef.current !== null) {
        const deltaSec = (timestamp - lastTimestampRef.current) / 1000;
        setCurrentTime((prev) => {
          const next = prev + deltaSec * playbackSpeed;
          if (next >= maxLapTime) {
            setIsPlaying(false);
            return maxLapTime;
          }
          return next;
        });
      }
      lastTimestampRef.current = timestamp;
      animFrameRef.current = requestAnimationFrame(animate);
    };

    animFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlaying, playbackSpeed, maxLapTime]);

  const handleTogglePlay = () => {
    if (currentTime >= maxLapTime) {
      setCurrentTime(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const handleReset = () => {
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const handleSeek = (newTime) => {
    setCurrentTime(newTime);
  };

  return (
    <div className="workspace-page min-h-screen bg-canvas text-text-secondary flex flex-col font-sans selection:bg-accent-primary/20 selection:text-accent-primary">
      {/* Header */}
      <BriefingHeader
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Ghost Battle 3D", href: "/ghost-battle" },
        ]}
        sessionState="idle"
        onLogoClick={() => navigate("/")}
      />

      {/* Main Container */}
      <main className="flex-1 w-full max-w-[1500px] mx-auto px-4 py-6 flex flex-col gap-8">
        <section className="workspace-banner" aria-labelledby="battle-heading">
          <div>
            <div className="eyebrow">03 / THE GHOST BATTLE</div>
            <h1 id="battle-heading">
              SAME TRACK.
              <br />
              <em>DIFFERENT LIMITS.</em>
            </h1>
            <p>
              One circuit. Up to 22 drivers. Compare authentic fastest laps in
              3D, synchronised to the same clock. Every braking point tells a
              story.
            </p>
          </div>
          <div className="banner-actions">
            <span className="banner-index" aria-hidden="true">
              03
            </span>
            <span className="eyebrow">AUTHENTIC TELEMETRY / 3D REPLAY</span>
          </div>
        </section>

        {/* 4-Step Selection Control Deck */}
        <div className="battle-setup flex flex-col gap-6 p-5 rounded-card border border-border-subtle bg-surface-base/80 backdrop-blur-md shadow-card">
          <div className="flex items-center justify-between border-b border-border-subtle pb-3">
            <span className="text-mono-meta font-mono text-text-muted uppercase tracking-wider">
              Configure Ghost Battle • Setup
            </span>
            <span className="text-mono-meta font-mono text-accent-primary font-semibold type-tabular">
              {selectedDriverCodes.length}/22 Drivers Selected
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Step 1: Season Dropdown */}
            <div className="flex flex-col gap-1.5 relative z-30">
              <label
                htmlFor="year-select"
                className="text-badge font-mono uppercase text-text-muted flex items-center justify-between"
              >
                <span>Step 1: Select Season</span>
              </label>
              <F1Dropdown
                id="year-select"
                value={selectedYear}
                onChange={(val) => setSearchParams({ year: String(val) })}
                disabled={isLoadingYears || isLoadingBattle}
                placeholder="Select Season..."
                accentColor="red"
                options={years.map((y) => ({
                  value: y,
                  label: `${y} Season`,
                }))}
              />
            </div>

            {/* Step 2: Completed GP Dropdown */}
            <div className="flex flex-col gap-1.5 relative z-20">
              <label
                htmlFor="gp-select"
                className="text-badge font-mono uppercase text-text-muted flex items-center justify-between"
              >
                <span>Step 2: Select Grand Prix ({gps.length} Completed)</span>
                {selectedGpName && (
                  <span className="text-[9px] text-text-muted truncate max-w-[140px]">
                    {selectedGpName}
                  </span>
                )}
              </label>
              <F1Dropdown
                id="gp-select"
                value={selectedSessionId}
                onChange={(val) => {
                  setSearchParams({ session: val });
                }}
                disabled={isLoadingGPs || gps.length === 0 || isLoadingBattle}
                placeholder={
                  isLoadingGPs
                    ? "Loading Grand Prix..."
                    : "Select Grand Prix..."
                }
                accentColor="red"
                options={gps.map((gp) => ({
                  value: gp.session_id,
                  label: `Round ${gp.round}: ${gp.name}`,
                  sublabel: `${gp.location}, ${gp.country} • ${gp.event_date}`,
                }))}
              />
            </div>

            {/* Step 4: Action Generate Button */}
            <div className="flex flex-col justify-end relative z-10">
              <button
                id="btn-generate-battle"
                onClick={handleGenerateBattle}
                disabled={
                  isLoadingBattle ||
                  isLoadingRoster ||
                  selectedDriverCodes.length < 2 ||
                  selectedDriverCodes.length > 22
                }
                className="w-full btn-f1-primary text-xs uppercase tracking-wider py-2.5 px-4 flex items-center justify-center gap-2 cursor-pointer shadow-md"
              >
                {isLoadingBattle ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Extracting 3D telemetry...</span>
                  </>
                ) : (
                  <span>
                    Generate 3D Ghost Battle ({selectedDriverCodes.length}{" "}
                    Drivers) →
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Error Banner if any */}
          {battleData && <p className="text-sm" role="status">
            Recorded lap data from {[...new Set(battleData.drivers.map(d => d.source).filter(Boolean))].join(" and ")}.
            {battleData.published_at && ` Updated ${new Date(battleData.published_at).toLocaleString()}.`}
            {battleData.unavailable_drivers?.length > 0 && ` No complete position trace for ${battleData.unavailable_drivers.join(", ")}.`}
          </p>}
          {battleError && (
            <div className="p-3 rounded-card bg-accent-danger/10 border border-accent-danger/40 text-accent-danger text-xs font-mono">
              {battleError}
            </div>
          )}

          {/* Step 3: F1 Broadcast Style Team & Driver Multi-Select */}
          {roster && (
            <div className="flex flex-col gap-4 pt-4 border-t border-border-subtle">
              <div className="flex items-center justify-between">
                <span className="text-badge font-mono text-text-muted uppercase tracking-wider">
                  Step 3: Select Teams & Drivers (
                  {selectedGpName || "Grand Prix"} race entries)
                </span>
                <div className="flex gap-2">
                  <button
                    id="btn-select-all-drivers"
                    onClick={() =>
                      setSelectedDriverCodes(
                        roster.drivers.slice(0, 22).map((d) => d.code),
                      )
                    }
                    className="text-badge font-mono text-accent-primary  cursor-pointer"
                  >
                    Select All ({roster.drivers.length})
                  </button>
                  <span className="text-text-muted text-[10px]">•</span>
                  <button
                    id="btn-clear-drivers"
                    onClick={() => setSelectedDriverCodes([])}
                    className="text-badge font-mono text-text-muted  cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {/* Team 3D & Geometric Badged Cards (Auto-select both drivers) */}
              <div className="battle-team-grid grid gap-3.5">
                {roster.teams.map((team) => {
                  const teamCodes = team.drivers.map((d) => d.code);
                  const isTeamSelected =
                    teamCodes.length > 0 &&
                    teamCodes.every((c) => selectedDriverCodes.includes(c));
                  const isPartiallySelected =
                    !isTeamSelected &&
                    teamCodes.some((c) => selectedDriverCodes.includes(c));
                  const teamName = team.name || team.team_name || "Unknown";
                  const teamColor = team.color || team.team_color || "#E10600";
                  const teamSlug = teamName
                    .toLowerCase()
                    .replace(/[^a-z0-9]/g, "-");

                  return (
                    <div
                      key={team.id}
                      id={`team-card-${teamSlug}`}
                      onClick={() => handleToggleTeam(team)}
                      role="button"
                      tabIndex={0}
                      aria-label={`Select ${teamName} drivers`}
                      aria-pressed={isTeamSelected}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          handleToggleTeam(team);
                        }
                      }}
                      className={`cursor-pointer p-3.5 rounded-card border transition-all duration-200 flex flex-col justify-between relative overflow-hidden select-none group ${
                        isTeamSelected
                          ? "border-accent-primary bg-surface-raised shadow-[0_0_16px_rgba(225,6,0,0.2)] ring-1 ring-accent-primary/40"
                          : isPartiallySelected
                            ? "border-border-strong bg-surface-raised/90 shadow-card"
                            : "border-border-subtle bg-surface-base/80   shadow-card"
                      }`}
                    >
                      {/* Header: Geometric Badge, Team Name, and Selection Status */}
                      <div className="flex items-center justify-between gap-2 mb-2 relative z-10">
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamBadge
                            teamName={teamName}
                            teamColor={teamColor}
                            size={28}
                          />
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-mono font-bold text-text-primary truncate  transition-colors">
                              {teamName}
                            </span>
                            <span className="text-[10px] font-mono text-text-muted truncate">
                              {team.drivers.map((d) => d.code).join(" / ")}
                            </span>
                          </div>
                        </div>

                        <span
                          className={`w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-[10px] border transition-colors ${
                            isTeamSelected
                              ? "bg-accent-primary text-white border-accent-primary font-bold"
                              : isPartiallySelected
                                ? "border-accent-primary text-accent-primary"
                                : "border-border-subtle text-transparent"
                          }`}
                        >
                          {isTeamSelected ? "" : isPartiallySelected ? "•" : ""}
                        </span>
                      </div>

                      {/* Middle: 3D Low-Poly Car Silhouette */}
                      <div className="py-1 my-0.5 border-y border-border-subtle/50 bg-black/20 rounded relative z-10">
                        <TeamCar3D
                          teamName={teamName}
                          primaryColor={teamColor}
                        />
                      </div>

                      {/* Bottom: Driver Pills */}
                      <div className="flex items-center gap-1.5 pt-2 relative z-10">
                        {team.drivers.map((drv) => {
                          const isDriverSelected = selectedDriverCodes.includes(
                            drv.code,
                          );
                          return (
                            <div
                              key={drv.code}
                              className={`flex-1 flex items-center justify-between px-2 py-1 rounded text-[10px] font-mono border transition-all ${
                                isDriverSelected
                                  ? "bg-accent-primary/15 text-accent-primary font-bold border-accent-primary/40 shadow-sm"
                                  : "bg-surface-base text-text-muted border-border-subtle "
                              }`}
                            >
                              <span>{drv.code}</span>
                              <span className="text-[9px] font-sans text-text-muted truncate max-w-[48px]">
                                {drv.last_name || drv.name}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Individual Driver Multi-Select Cards with Stylized Vector Avatars */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-11 gap-2.5 pt-2">
                {roster.drivers.map((drv) => {
                  const isSelected = selectedDriverCodes.includes(drv.code);
                  return (
                    <div
                      key={drv.code}
                      id={`driver-card-${drv.code.toLowerCase()}`}
                      onClick={() => handleToggleDriver(drv.code)}
                      role="button"
                      tabIndex={0}
                      aria-label={`Select ${drv.name || drv.code}`}
                      aria-pressed={isSelected}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          handleToggleDriver(drv.code);
                        }
                      }}
                      className={`cursor-pointer p-2.5 rounded-card border transition-all select-none flex flex-col items-center justify-between text-center relative group ${
                        isSelected
                          ? "border-accent-primary bg-accent-primary/10 shadow-[0_0_12px_rgba(225,6,0,0.25)] ring-1 ring-accent-primary/30"
                          : "border-border-subtle bg-surface-base/80  "
                      }`}
                    >
                      {/* Top Header: Number and Status indicator */}
                      <div className="w-full flex items-center justify-between text-[10px] font-mono text-text-muted mb-1">
                        <span className="font-bold type-tabular">
                          #{drv.number}
                        </span>
                        <span
                          className={`w-3 h-3 rounded-full flex items-center justify-center text-[8px] border ${
                            isSelected
                              ? "bg-accent-primary text-white border-accent-primary font-bold"
                              : "border-border-subtle text-transparent"
                          }`}
                        >
                          {isSelected ? "" : ""}
                        </span>
                      </div>

                      {/* Driver Avatar Silhouette */}
                      <div className="py-1">
                        <DriverAvatar
                          teamColor={drv.team_color}
                          size={38}
                          isSelected={isSelected}
                          className=" transition-transform"
                        />
                      </div>

                      {/* Driver Info */}
                      <div className="w-full mt-1.5 pt-1 border-t border-border-subtle">
                        <h4
                          className={`text-xs font-mono font-bold leading-tight ${
                            isSelected
                              ? "text-accent-primary"
                              : "text-text-primary"
                          }`}
                        >
                          {drv.code}
                        </h4>
                        <p className="text-[10px] font-sans text-text-muted truncate mt-0.5">
                          {drv.last_name || drv.name}
                        </p>
                        <p className="text-[9px] font-mono text-text-muted/80 truncate">
                          {drv.team_name}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 3D Scene Viewport & Controls */}
        {battleData && (
          <div
            ref={battleSectionRef}
            id="ghost-battle-view"
            className="flex flex-col gap-6 animate-slide-up"
          >
            {/* 3D Canvas */}
            <CircuitCanvas3D
              circuit={battleData.circuit}
              drivers={battleData.drivers}
              currentTime={currentTime}
            />

            {/* Playback Controls */}
            <GhostBattleControls
              isPlaying={isPlaying}
              onTogglePlay={handleTogglePlay}
              currentTime={currentTime}
              maxTime={maxLapTime}
              onSeek={handleSeek}
              playbackSpeed={playbackSpeed}
              onChangeSpeed={(s) => setPlaybackSpeed(s)}
              onReset={handleReset}
            />

            {/* Per-Driver Real Telemetry Scorecard */}
            <GhostBattleStatsTable
              drivers={battleData.drivers}
              currentTime={currentTime}
            />
          </div>
        )}
      </main>
    </div>
  );
}

export default GhostBattle3D;
