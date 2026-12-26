import { Lettering } from "@/components/studio/Lettering";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useRaceData } from "@/lib/raceEvidence";
import { LoadStatus, ShareLink } from "@/components/RaceEvidence";
import {
  preferences,
  savePreferences,
  chooseField,
  toggleChoice,
  ghostUrl,
} from "@/components/paddock/preferences";
import "@/components/paddock/paddock.css";

function pace(ms) {
  if (!(ms > 0)) return "No lap";
  return (
    Math.floor(ms / 60000) +
    ":" +
    ((ms % 60000) / 1000).toFixed(3).padStart(6, "0")
  );
}
function Field({ race, prefs, update }) {
  const field = chooseField(race.drivers, prefs);
  const [editing, setEditing] = useState(!field.length);
  const teams = [
    ...new Set([
      ...race.drivers.map((d) => d.team).filter(Boolean),
      ...prefs.teams,
    ]),
  ];
  const codes = [
    ...new Set([...race.drivers.map((d) => d.code), ...prefs.drivers]),
  ];
  function choice(k, v, label) {
    return (
      <button
        key={v}
        type="button"
        aria-pressed={prefs[k].includes(v)}
        onClick={() => update({ [k]: toggleChoice(prefs[k], v) })}
      >
        {label}
      </button>
    );
  }
  return (
    <>
      <section className="pad-classification">
        <div className="pad-title">
          <div>
            <p className="desk-rubric">
              {race.year} / Round {race.round}
            </p>
            <h2>{race.name}</h2>
          </div>
          <Link to={"/race/" + race.id}>Open briefing</Link>
        </div>
        {field.length ? (
          <>
            <ul>
              {field.map((d) => (
                <li key={d.code}>
                  <b>{d.position ? "P" + d.position : d.status || "NC"}</b>
                  <div>
                    <strong>{d.name}</strong>
                    <small>{d.team}</small>
                  </div>
                  <div>
                    <small>Grid</small>
                    {d.grid_position > 0
                      ? "P" + d.grid_position
                      : "Pit / unknown"}
                  </div>
                  <div>
                    <small>Fastest lap</small>
                    {pace(d.best_lap_ms)}
                  </div>
                  <div>
                    <small>Points</small>
                    {d.points == null ? "N/A" : Number(d.points)}
                  </div>
                  <div className="pad-links">
                    <Link
                      to={"/ghost-battle/" + race.id + "/race?driver=" + d.code}
                    >
                      Follow {d.code}
                    </Link>
                    <Link
                      to={
                        "/history?tab=dna&driver=" +
                        d.code +
                        "&year=" +
                        race.year
                      }
                    >
                      Driver DNA
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            <nav>
              {field.length >= 2 && (
                <Link
                  to={ghostUrl(
                    race.id,
                    field.map((d) => d.code),
                  )}
                >
                  Compare fastest laps ({field.length})
                </Link>
              )}
              <Link to={"/ghost-battle/" + race.id + "/laps"}>
                Explore recorded laps
              </Link>
              <Link to={"/strategy/" + race.id}>Test a pit strategy</Link>
              <Link to={"/history?tab=teams&year=" + race.year}>
                Team development
              </Link>
            </nav>
          </>
        ) : (
          <p>
            {prefs.teams.length + prefs.drivers.length
              ? "Your favourites did not appear in this classification."
              : "Choose drivers or teams below to see their latest results and open their replays."}
          </p>
        )}
      </section>
      <details
        className="pad-picker"
        open={editing}
        onToggle={(e) => setEditing(e.currentTarget.open)}
      >
        <summary>
          Edit favourites · {prefs.drivers.length} drivers /{" "}
          {prefs.teams.length} teams
        </summary>
        <h3>Drivers</h3>
        <div>{codes.map((code) => choice("drivers", code, code))}</div>
        <h3>Teams</h3>
        <div>{teams.map((team) => choice("teams", team, team))}</div>
      </details>
    </>
  );
}
export default function Paddock() {
  const latest = useRaceData("latest/briefing", true);
  const [prefs, setPrefs] = useState(preferences);
  const [error, setError] = useState(false);
  function update(changes) {
    const next = { ...prefs, ...changes };
    setPrefs(next);
    setError(!savePreferences(next));
  }
  return (
    <main className="fw-pad">
      <header>
        <p className="desk-rubric">FrontWing / Personal dashboard</p>
        <h1><Lettering>My paddock</Lettering></h1>
        <p>
          Favourites and the last 25 saved moments stay in this browser on this
          site.
        </p>
        {error && (
          <p role="alert">
            Browser storage is unavailable. Changes will be lost when you leave.
          </p>
        )}
      </header>
      {latest.value && latest.error && <LoadStatus record={latest} />}
      {latest.value ? (
        <Field race={latest.value} prefs={prefs} update={update} />
      ) : (
        <LoadStatus record={latest}>
          Checking the latest classification…
        </LoadStatus>
      )}
      <section className="pad-saved">
        <h2><Lettering>Saved moments</Lettering></h2>
        {prefs.saved.length ? (
          <ul>
            {prefs.saved.map((x) => (
              <li key={x.url}>
                <Link to={x.url}>{x.label}</Link>
                <ShareLink href={x.url} />
                <button
                  onClick={() =>
                    update({
                      saved: prefs.saved.filter((s) => s.url !== x.url),
                    })
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            Use Save moment during a{" "}
            <Link to="/ghost-battle">Ghost Battle</Link> to return to the same
            driver, camera and time.
          </p>
        )}
      </section>
    </main>
  );
}
