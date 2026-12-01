import { useEffect, useRef, useState } from "react";
import { SessionWorkspace } from "@/components/SessionWorkspace";
import { getBackendUrl } from "@/lib/api";

import { StrategyRecord } from "@/components/RaceEvidence";

function PitModel({ session }) {
  const drivers = session.drivers.filter(row => row.position && row.timed_laps && row.stints.length && row.last_lap > 1);
  const [driverId, setDriverId] = useState(drivers[0]?.id || "");
  const driver = drivers.find(row => row.id === driverId);
  const [lap, setLap] = useState(drivers[0]?.stints[0]?.last || 1);
  const [compound, setCompound] = useState("");
  const [outcome, setOutcome] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef();
  useEffect(() => () => request.current?.abort(), []);
  if (!driver) return <p>The archive has insufficient lap and stint timing for a pit stop projection.</p>;
  const pitLap = Math.max(1, Math.min(lap, driver.last_lap - 1));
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
      const response = await fetch(getBackendUrl() + "/sessions/" + encodeURIComponent(session.id) + "/simulate", {
        signal: controller.signal, method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ driver_id: driverId, simulated_pit_lap: pitLap, target_compound: compound || undefined })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Simulation unavailable.");
      if (!controller.signal.aborted) setOutcome({ data });
    } catch (error) {
      if (!controller.signal.aborted) setOutcome({ error: error.message });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <><div className="grid md:grid-cols-2 gap-10">
    <form onSubmit={simulate}><fieldset disabled={busy} className="flex flex-col gap-5">
      <legend className="text-2xl text-text-primary mb-4">Pit stop scenario</legend>
      <label className="flex flex-col gap-2">Driver<select className="p-2 bg-surface-base" value={driverId} onChange={e => {
        const next = drivers.find(row => row.id === e.target.value);
        setDriverId(next.id); setLap(next.stints[0].last || 1); setOutcome(null);
      }}>{drivers.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className="flex flex-col gap-2">Pit on lap {pitLap}<input type="range" min="1" max={driver.last_lap - 1} value={pitLap}
        onChange={e => { setLap(Number(e.target.value)); setOutcome(null); }} /></label>
      <label className="flex flex-col gap-2">Next compound<select className="p-2 bg-surface-base" value={compound}
        onChange={e => { setCompound(e.target.value); setOutcome(null); }}><option value="">Recorded strategy</option>
        {["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"].map(value => <option key={value}>{value}</option>)}</select></label>
      <button className="self-start border border-accent-primary px-5 py-2 text-accent-primary">{busy ? "Running simulation…" : "Run simulation"}</button>
    </fieldset></form>
    <section className="border-t border-border-subtle pt-4" aria-live="polite"><h2 className="text-2xl text-text-primary">Strategy projection</h2>
      <p className="mt-3">{driver.name} completed {driver.timed_laps} timed laps in the archive.</p>
      {outcome?.error && <p role="alert" className="mt-5">{outcome.error}</p>}
      {outcome?.data && <dl className="mt-5 grid grid-cols-2 gap-3"><dt>Classified position</dt><dd>P{outcome.data.actual_finishing_position}</dd>
        <dt>Projected position</dt><dd>P{outcome.data.projected_finishing_position}</dd>
        <dt>Projected time gain</dt><dd>{(outcome.data.simulated_net_time_gain_ms / 1000).toFixed(3)} s</dd></dl>}
    </section>
  </div><StrategyRecord session={session} driver={driver.code} pit={pitLap}/></>;
}

export function StrategyPlayground() {
  return <SessionWorkspace title="Strategy playground">{session => <PitModel session={session} />}</SessionWorkspace>;
}
