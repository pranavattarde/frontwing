import { Link } from "react-router-dom";
import "./battle-modes.css";

// Keep the same track and the same control order when changing replay modes.
export function BattleModes({ sessionId, current }) {
  const id = encodeURIComponent(sessionId || "");
  const replay = id ? "/ghost-battle/" + id : "/ghost-battle";
  const modes = [
    ["Fastest laps", replay],
    ["Full race replay", replay + "/race"],
    ["Compare recorded laps", replay + "/laps"],
    ["Race briefing", "/race/" + id],
    ["My paddock", "/paddock"],
  ];
  return (
    <nav className="battle-modes" aria-label="Ghost Battle views">
      {modes.map(([name, href], i) => {
        const label = (
          <>
            <small aria-hidden="true">0{i + 1}</small>
            {name}
          </>
        );
        if (current === name)
          return (
            <span key={name} aria-current="page">
              {label}
            </span>
          );
        if (!id && i !== 4) return null;
        return (
          <Link key={name} to={href}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
