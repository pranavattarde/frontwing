import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { readRecording } from "../race-clock/useRaceStream";
import { raceUrl } from "../race-clock/raceTime";
import {
  compounds,
  decisionBoard,
  parseScores,
  revealCall,
  scoreCall,
} from "./prediction.js";
import "./strategyChallenge.css";

const tyreName = (c) => (c ? c[0] + c.slice(1).toLowerCase() : "Unrecorded");
const pitNames = ["Stay out", "Pit now"];
const flagNames = ["No safety car", "Safety car"];
function choice(name, value) {
  if (value == null) return "Unscored";
  if (typeof value === "string") return tyreName(value);
  return (name === "Pit lane" ? pitNames : flagNames)[Number(value)];
}
function Pick({ label, options, value, onChange }) {
  return (
    <fieldset className="call-choice">
      <legend>{label}</legend>
      {options.map((option, i) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === Boolean(i)}
          onClick={() => onChange(Boolean(i))}
        >
          {option}
        </button>
      ))}
    </fieldset>
  );
}

function Guess({ board, onSubmit }) {
  const [pit, setPit] = useState(null);
  const [compound, setCompound] = useState("");
  const [safety, setSafety] = useState(null);
  return (
    <form
      className="call-guess"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ pit, compound, safety });
      }}
    >
      <Pick
        label={
          "Will " + board.code + " enter the pits on lap " + board.lap + "?"
        }
        options={pitNames}
        value={pit}
        onChange={setPit}
      />
      <label>
        If they pit, which tyre on the out-lap?
        <select
          required
          value={compound}
          onChange={(e) => setCompound(e.target.value)}
        >
          <option value="">Choose a compound</option>
          {compounds.map((c) => (
            <option key={c} value={c}>
              {tyreName(c)}
            </option>
          ))}
        </select>
      </label>
      {board.safety != null ? (
        <Pick
          label="Will a safety car run during this lap?"
          options={flagNames}
          value={safety}
          onChange={setSafety}
        />
      ) : (
        <small>
          No confirmed safety car flag for the previous lap. This round skips
          that call.
        </small>
      )}
      <button
        className="call-action"
        type="submit"
        disabled={
          pit === null || !compound || (board.safety != null && safety === null)
        }
      >
        Lock in and reveal
      </button>
    </form>
  );
}

function Outcome({ manifest, board, result, retry, next }) {
  return (
    <div>
      <h3 role="status">
        {result.total
          ? result.points + " of " + result.total + " matched"
          : "No verifiable calls"}
        {result.practice && " · Practice"}
      </h3>
      <table>
        <thead>
          <tr>
            <th>Decision</th>
            <th>Your call</th>
            <th>Recorded</th>
          </tr>
        </thead>
        <tbody>
          {result.results.map(({ name, actual, guess }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{choice(name, guess)}</td>
              <td>{choice(name, actual)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>
        A tyre counts only after a recorded pit entry with a known out-lap
        compound. Missing or conflicting readings earn no score.
      </small>
      <div className="call-actions">
        <button type="button" onClick={retry}>
          Try again
        </button>
        <button className="call-action" type="button" onClick={next}>
          Next lap
        </button>
        {result.replay != null && (
          <Link
            to={raceUrl(
              manifest.session_id,
              result.replay,
              board.code,
              "follow",
            )}
          >
            Watch the finish of lap {board.lap}
          </Link>
        )}
      </div>
    </div>
  );
}

function Play({ manifest }) {
  const laps = manifest.laps;
  const key =
    "frontwing.calls.v1." + manifest.session_id + "." + manifest.revision;
  const [scores, setScores] = useState(() => {
    try {
      return parseScores(localStorage.getItem(key));
    } catch {
      return {};
    }
  });
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [lap, setLap] = useState(12);
  const [driver, setDriver] = useState("");
  const [result, setResult] = useState(null);
  const board = decisionBoard(laps, lap, driver);
  function move(n) {
    setResult(null);
    if (board) setDriver(board.code);
    setLap(n);
  }
  function submit(call) {
    const reveal = revealCall(laps, board, call);
    const tally = scoreCall(scores, board.id, reveal);
    setResult({ ...reveal, practice: Object.hasOwn(scores, board.id) });
    if (scores === tally) return;
    setScores(tally);
    try {
      localStorage.setItem(key, JSON.stringify(tally));
    } catch {
      setMemoryOnly(true);
    }
  }
  const total = Object.values(scores).reduce(
    (a, r) => ({ points: a.points + r.points, total: a.total + r.total }),
    { points: 0, total: 0 },
  );
  return (
    <div className="call-panel">
      <div>
        <div className="call-actions">
          <button
            disabled={lap <= 2}
            type="button"
            onClick={() => move(lap - 1)}
          >
            Rewind 1 lap
          </button>
          <label>
            Predict lap
            <input
              type="number"
              min={2}
              max={200}
              value={lap}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                move(Number.isInteger(n) ? n : "");
              }}
            />
          </label>
          {board && (
            <label>
              Driver
              <select
                value={board.code}
                onChange={(e) => {
                  setDriver(e.target.value);
                  setResult(null);
                }}
              >
                {board.drivers.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {board && (
          <>
            <h3>
              {board.code} after lap {lap - 1}
            </h3>
            <table>
              <thead>
                <tr>
                  <th>Lap</th>
                  <th>Place</th>
                  <th>Time</th>
                  <th>Tyre</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {board.recent.map((r) => (
                  <tr key={r.lap}>
                    <th scope="row">{r.lap}</th>
                    <td>{r.position ? "P" + r.position : "n/a"}</td>
                    <td>{r.duration ? r.duration.toFixed(3) + " s" : "n/a"}</td>
                    <td>{r.compound ? tyreName(r.compound) : "n/a"}</td>
                    <td>{r.age ?? "n/a"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {board.safety != null && (
              <small>Last lap · {choice("Safety car", board.safety)}</small>
            )}
          </>
        )}
        <p className="desk-rubric">
          Race score · {total.points} / {total.total}
        </p>
        <small>
          {memoryOnly
            ? "Score lasts until you leave this round."
            : "Score stays in this browser."}{" "}
          Only the first attempt for each driver and lap counts. Each match is
          worth one point.
        </small>
      </div>
      {!board ? (
        <p role="status">
          Choose a lap with a recorded previous crossing. Try lap 3 for this
          race.
        </p>
      ) : result ? (
        <Outcome
          {...{ manifest, board, result }}
          retry={() => setResult(null)}
          next={() => move(lap + 1)}
        />
      ) : (
        <Guess key={board.id} board={board} onSubmit={submit} />
      )}
    </div>
  );
}

export function StrategyChallenge({ session, active, onActiveChange }) {
  const [race, setRace] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const ready = race?.session_id === session.id;
  useEffect(() => {
    if (!active || ready) return;
    const request = new AbortController();
    readRecording(session.id, request.signal)
      .then((manifest) => {
        if (!manifest.laps?.length)
          throw Error("This race has no lap crossings yet.");
        if (!request.signal.aborted) setRace(manifest);
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(e.message);
      });
    return () => request.abort();
  }, [active, ready, session.id, attempt]);
  return (
    <section className="strategy-challenge" aria-label="Pit wall challenge">
      <div className="call-intro">
        <div>
          <h2>Pit wall challenge</h2>
          <p>
            Predict a team’s next call, then check it against{" "}
            {active && ready ? race.source : "the race archive"}.
          </p>
        </div>
        <button
          className="call-action"
          type="button"
          aria-expanded={active}
          onClick={() => {
            setError("");
            onActiveChange?.(!active);
          }}
        >
          {active ? "Close challenge" : "Play challenge"}
        </button>
      </div>
      {active &&
        (ready ? (
          <Play key={session.id} manifest={race} />
        ) : error ? (
          <p role="status">
            {error}{" "}
            <button
              type="button"
              onClick={() => {
                setAttempt(attempt + 1);
                setError("");
              }}
            >
              Retry
            </button>
          </p>
        ) : (
          <p role="status">Loading archived crossings…</p>
        ))}
    </section>
  );
}
