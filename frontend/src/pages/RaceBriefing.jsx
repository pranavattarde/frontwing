import { useState } from "react";
import { Link } from "react-router-dom";
import { SessionWorkspace } from "@/components/SessionWorkspace";

import { RaceMoments } from "@/components/RaceEvidence";
import { Lettering } from "@/components/studio/Lettering";

function Classification({ session }) {
  const [team, setTeam] = useState("");
  const teams = [...new Set(session.drivers.map(driver => driver.team).filter(Boolean))].sort();
  const drivers = session.drivers.filter(driver => !team || driver.team === team);
  return <>
    <RaceMoments session={session}/>
    <div className="classification-head">
      <div><p className="desk-rubric">Official result</p><h2 className="desk-heading"><Lettering>Classification</Lettering></h2>
        <p className="text-sm mt-1">{session.drivers.length} drivers in the session archive</p></div>
      <Link className="desk-secondary" to={"/strategy/" + encodeURIComponent(session.id)}>Model a pit stop</Link>
    </div>
    {session.telemetry && <details className="coverage-details"><summary>Telemetry coverage</summary>
      <p className="mt-2">{session.telemetry.shared_laps} shared lap traces · {session.telemetry.bundled?.laps ?? 0} bundled lap traces</p>
      {session.telemetry.last_capture && <p>Latest capture {new Date(session.telemetry.last_capture).toLocaleDateString()}</p>}
    </details>}
    {teams.length > 0 && <label className="desk-filter">Constructor
      <select className="bg-surface-base p-2 max-w-full min-w-0" value={team} onChange={e => setTeam(e.target.value)}><option value="">All teams</option>
        {teams.map(name => <option key={name}>{name}</option>)}</select></label>}
    {drivers.length ? <div className="classification-scroll" role="region" aria-label="Race classification" tabIndex={0}><table className="classification-table">
      <thead className="font-mono text-text-muted"><tr>{["Pos", "Driver", "Grid", "Result", "Points", "Tyre stints"].map(label => <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
      <tbody>{drivers.map(driver => <tr key={driver.id} className="border-t border-border-subtle">
        <td className="p-2 font-mono">{driver.position ?? "N/A"}</td><th scope="row" className="p-2 text-text-primary"><Link title="Open driver history" to={"/history?"+new URLSearchParams({tab:"dna",year:session.year,driver:driver.code})}>{driver.name}</Link><small className="block text-text-muted font-normal">{driver.team}</small></th>
        <td className="p-2">{driver.grid_position ?? "N/A"}</td><td className="p-2">{driver.status || "Unclassified"}</td><td className="p-2">{driver.points ?? "N/A"}</td>
        <td className="p-2"><div className="classification-stints">{driver.stints.length ? driver.stints.map((stint,i)=><span key={i}><i data-compound={stint.compound} />{stint.compound} {stint.first}–{stint.last ?? "?"}</span>) : "Unavailable"}</div></td>
      </tr>)}</tbody></table></div> : <p>Classification has not been published for this session.</p>}
  </>;
}

export function RaceBriefing() {
  return <SessionWorkspace title="Race briefing">{session => <Classification session={session} />}</SessionWorkspace>;
}
