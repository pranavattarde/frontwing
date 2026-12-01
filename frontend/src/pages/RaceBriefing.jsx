import { useState } from "react";
import { Link } from "react-router-dom";
import { SessionWorkspace } from "@/components/SessionWorkspace";

import { RaceMoments } from "@/components/RaceEvidence";

function Classification({ session }) {
  const [team, setTeam] = useState("");
  const teams = [...new Set(session.drivers.map(driver => driver.team).filter(Boolean))].sort();
  const drivers = session.drivers.filter(driver => !team || driver.team === team);
  return <>
    <RaceMoments session={session}/>
    <div className="flex flex-wrap justify-between items-end gap-4 mb-5">
      <div><h2 className="text-2xl text-text-primary font-semibold">Classification</h2>
        <p className="text-sm mt-1">{session.drivers.length} drivers in the session archive</p></div>
      <Link className="border border-accent-primary px-4 py-2 text-accent-primary" to={"/strategy/" + encodeURIComponent(session.id)}>Model a pit stop</Link>
    </div>
    {session.telemetry && <details className="mb-5 text-sm"><summary>Telemetry coverage</summary>
      <p className="mt-2">{session.telemetry.shared_laps} shared lap traces · {session.telemetry.bundled?.laps ?? 0} bundled lap traces</p>
      {session.telemetry.last_capture && <p>Latest capture {new Date(session.telemetry.last_capture).toLocaleDateString()}</p>}
    </details>}
    {teams.length > 0 && <label className="flex flex-wrap items-center gap-3 mb-4">Constructor
      <select className="bg-surface-base p-2 max-w-full min-w-0" value={team} onChange={e => setTeam(e.target.value)}><option value="">All teams</option>
        {teams.map(name => <option key={name}>{name}</option>)}</select></label>}
    {drivers.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="font-mono text-text-muted"><tr>{["Pos", "Driver", "Grid", "Result", "Points", "Tyre stints"].map(label => <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
      <tbody>{drivers.map(driver => <tr key={driver.id} className="border-t border-border-subtle">
        <td className="p-2 font-mono">{driver.position ?? "N/A"}</td><th scope="row" className="p-2 text-text-primary">{driver.name}<small className="block text-text-muted font-normal">{driver.team}</small></th>
        <td className="p-2">{driver.grid_position ?? "N/A"}</td><td className="p-2">{driver.status || "Unclassified"}</td><td className="p-2">{driver.points ?? "N/A"}</td>
        <td className="p-2 text-xs">{driver.stints.map(stint => stint.compound + " " + stint.first + "–" + (stint.last ?? "?")).join(" / ") || "Unavailable"}</td>
      </tr>)}</tbody></table></div> : <p>Classification has not been published for this session.</p>}
  </>;
}

export function RaceBriefing() {
  return <SessionWorkspace title="Race briefing">{session => <Classification session={session} />}</SessionWorkspace>;
}
