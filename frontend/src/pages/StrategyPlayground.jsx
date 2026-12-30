import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { readPlan } from "@/components/strategy-scenarios/planLink";
import { SessionWorkspace } from "@/components/SessionWorkspace";
import { getBackendUrl } from "@/lib/api";

import { StrategyRecord } from "@/components/RaceEvidence";
import { ScenarioLab } from "@/components/strategy-scenarios/ScenarioLab";
import { Lettering } from "@/components/studio/Lettering";
import "./pit-wall.css";

function PitModel({ session, search }) {
  const drivers = session.drivers.filter(
    (row) =>
      row.position && row.timed_laps && row.stints.length && row.last_lap > 1,
  );
  const [shared, setShared] = useState(() => readPlan(search, drivers));
  const [driverId, setDriverId] = useState(
    drivers.find((row) => row.code === shared?.driver)?.id ||
      drivers[0]?.id ||
      "",
  );
  const driver = drivers.find((row) => row.id === driverId);
  const [lap, setLap] = useState(
    shared?.pit || drivers[0]?.stints[0]?.last || 1,
  );
  const [compound, setCompound] = useState(shared?.target || "");
  const [outcome, setOutcome] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef();
  useEffect(() => {
    if (shared)
      document
        .getElementById("scenario-lab")
        ?.scrollIntoView({ block: "start" });
  }, [shared]);
  useEffect(() => () => request.current?.abort(), []);
  if (!driver)
    return (
      <p>
        The archive has insufficient lap and stint timing for a pit stop
        projection.
      </p>
    );
  const pitLap = Math.max(1, Math.min(lap, driver.last_lap - 1));
  function resetProjection() {
    request.current?.abort();
    setBusy(false);
    setOutcome(null);
  }
  async function simulate(event) {
    event.preventDefault();
    const token = localStorage.getItem("frontwing_token");
    if (!token) {
      window.dispatchEvent(new CustomEvent("frontwing-open-auth-modal"));
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setOutcome(null);
    try {
      const response = await fetch(
        getBackendUrl() +
          "/sessions/" +
          encodeURIComponent(session.id) +
          "/simulate",
        {
          signal: controller.signal,
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            driver_id: driverId,
            simulated_pit_lap: pitLap,
            target_compound: compound || undefined,
          }),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Simulation unavailable.");
      if (!controller.signal.aborted) setOutcome({ data });
    } catch (error) {
      if (!controller.signal.aborted) setOutcome({ error: error.message });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      {new URLSearchParams(search).has("plan") && shared === null && (
        <p role="status">
          This plan no longer matches the archived session. Showing default
          controls.
        </p>
      )}
      <div className="pit-board pit-model">
        <form onSubmit={simulate} className="pit-input">
          <fieldset disabled={busy}>
            <legend className="desk-heading">
              <Lettering>Pit stop scenario</Lettering>
            </legend>
            <label className="flex flex-col gap-2">
              Driver
              <select
                className="p-2 bg-surface-base"
                value={driverId}
                onChange={(e) => {
                  const next = drivers.find(
                    (row) => String(row.id) === e.target.value,
                  );
                  if (!next) return;
                  setDriverId(next.id);
                  setShared(undefined);
                  setLap(next.stints[0].last || 1);
                  setCompound("");
                  setOutcome(null);
                }}
              >
                {drivers.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              <span className="pit-range-label">
                Pit on lap{" "}
                <output>
                  {pitLap} <small>/ {driver.last_lap}</small>
                </output>
              </span>
              <input
                type="range"
                min="1"
                max={driver.last_lap - 1}
                value={pitLap}
                onChange={(e) => {
                  setLap(Number(e.target.value));
                  setOutcome(null);
                }}
              />
            </label>
            <label className="flex flex-col gap-2">
              Next compound
              <select
                className="p-2 bg-surface-base"
                value={compound}
                onChange={(e) => {
                  setCompound(e.target.value);
                  setOutcome(null);
                }}
              >
                <option value="">Recorded strategy</option>
                {["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  ),
                )}
              </select>
            </label>
            <button className="desk-primary self-start">
              {busy ? "Running simulation…" : "Run simulation"}
            </button>
          </fieldset>
        </form>
        <section className="pit-output" aria-live="polite">
          <p className="desk-rubric">{driver.code} / Race model</p>
          <h2 className="desk-heading">
            <Lettering>Strategy projection</Lettering>
          </h2>
          <p className="mt-3">
            {driver.name} completed {driver.timed_laps} timed laps in the
            archive.
          </p>
          <div className="pit-stints">
            <p className="desk-meta">Recorded stint plan</p>
            <div
              aria-hidden="true"
              className="stint-ribbon"
              style={{ "--pit-at": (100 * pitLap) / driver.last_lap + "%" }}
            >
              {driver.stints.map((stint, i) => (
                <span
                  key={i}
                  data-compound={stint.compound}
                  style={{
                    left: (100 * (stint.first - 1)) / driver.last_lap + "%",
                    width:
                      (100 *
                        ((stint.last ?? driver.last_lap) - stint.first + 1)) /
                        driver.last_lap +
                      "%",
                  }}
                />
              ))}
            </div>
            <ol>
              {driver.stints.map((stint, i) => (
                <li key={i} data-compound={stint.compound}>
                  <i aria-hidden="true" />
                  {stint.compound || "Unrecorded"} L{stint.first}–
                  {stint.last ?? "?"}
                </li>
              ))}
            </ol>
            {driver.stints.length > 1 && (
              <div className="pit-model-stops">
                <span>Use recorded stop</span>
                {driver.stints.slice(0, -1).map(
                  ({ last }, i) =>
                    last > 0 &&
                    last < driver.last_lap && (
                      <button
                        key={i}
                        type="button"
                        aria-pressed={last === pitLap}
                        disabled={busy}
                        onClick={() => {
                          resetProjection();
                          setLap(last);
                        }}
                      >
                        Lap {last}
                      </button>
                    ),
                )}
              </div>
            )}
          </div>
          {!outcome && (
            <p className="desk-caption">
              {busy
                ? "Calculating the timing difference…"
                : "Run this scenario to compare the recorded finish with the projection."}
            </p>
          )}
          {outcome?.error && (
            <p role="alert" className="mt-5">
              {outcome.error}
            </p>
          )}
          {outcome?.data && (
            <dl className="pit-metrics">
              <dt>Classified position</dt>
              <dd>P{outcome.data.actual_finishing_position}</dd>
              <dt>Projected position</dt>
              <dd>P{outcome.data.projected_finishing_position}</dd>
              <dt>Projected time gain</dt>
              <dd>
                {Number.isFinite(outcome.data.simulated_net_time_gain_ms)
                  ? (outcome.data.simulated_net_time_gain_ms / 1000).toFixed(
                      3,
                    ) + " s"
                  : "Unavailable"}
              </dd>
            </dl>
          )}
        </section>
      </div>
      <ScenarioLab
        key={driver.id}
        initial={shared}
        session={session}
        driver={driver}
        pit={pitLap}
        target={compound}
        setPit={(value) => {
          resetProjection();
          setLap(value);
        }}
        setTarget={(value) => {
          resetProjection();
          setCompound(value);
        }}
      />
      <StrategyRecord session={session} driver={driver.code} pit={pitLap} />
    </>
  );
}

const StrategyChallenge = lazy(() =>
  import("@/components/strategy-scenarios/StrategyChallenge").then(
    (module) => ({ default: module.StrategyChallenge }),
  ),
);

function StrategySession({ session, search }) {
  const [playing, setPlaying] = useState(
    new URLSearchParams(search).get("challenge") === "1",
  );
  return (
    <>
      <Suspense fallback={<p role="status">Opening pit wall challenge…</p>}>
        <StrategyChallenge
          session={session}
          active={playing}
          onActiveChange={setPlaying}
        />
      </Suspense>
      {!playing && <PitModel session={session} search={search} />}
    </>
  );
}

export function StrategyPlayground() {
  const { search } = useLocation();
  return (
    <SessionWorkspace title="Strategy playground">
      {(session) => (
        <StrategySession key={search} session={session} search={search} />
      )}
    </SessionWorkspace>
  );
}
