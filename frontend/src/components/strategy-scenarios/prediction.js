export const compounds = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"];
const finite = Number.isFinite;
const tyre = (p) => (compounds.includes(p?.compound) ? p.compound : null);
const flag = (value) => (typeof value === "boolean" ? value : null);

// Only completed crossings belong on the pit board. In particular, do not
// use final classification order, stint endpoints, the next lap's duration,
// or even whether the chosen driver will reach the next crossing.
export function decisionBoard(laps, lap, preferred) {
  if (!Number.isInteger(lap) || lap < 2 || lap > 200) return null;
  const previous = laps.filter(
    (r) => r.lap === lap - 1 && finite(r.end) && r.driver,
  );
  const drivers = [...new Set(previous.map((r) => r.driver))].sort();
  const code = drivers.includes(preferred) ? preferred : drivers[0];
  const last = previous.find((r) => r.driver === code);
  if (!last) return null;
  const recent = laps
    .filter(
      (r) =>
        r.driver === code &&
        r.lap < lap &&
        r.lap >= lap - 3 &&
        finite(r.end) &&
        r.end <= last.end,
    )
    .sort((a, b) => a.lap - b.lap)
    .map((r) => ({
      lap: r.lap,
      duration: r.duration > 0 && finite(r.duration) ? r.duration : null,
      compound: tyre(r),
      age: finite(r.age) && r.age >= 0 ? r.age : null,
      position: Number.isInteger(r.pos) && r.pos > 0 ? r.pos : null,
    }));
  return {
    drivers,
    code,
    lap,
    recent,
    safety: flag(last.safety_car),
    id: code + "/" + lap,
  };
}

// This path runs only after the player's choices have been locked.
export function revealCall(laps, board, call) {
  const row = (n) => laps.find((r) => r.driver === board.code && r.lap === n);
  const target = row(board.lap),
    following = row(board.lap + 1);
  const complete =
    finite(target?.start) && finite(target?.end) && target.end > target.start;
  const conflict = target?.in === false && following?.out === true;
  const pit = complete && !conflict ? flag(target.in) : null;
  // A pit entry alone does not tell us which set left the garage. Use only
  // the next numbered out-lap, including when the same compound was reused.
  const compound = pit && following?.out === true ? tyre(following) : null;
  const safety =
    complete && board.safety != null ? flag(target.safety_car) : null;
  const results = [
    { name: "Pit lane", guess: call.pit, actual: pit },
    { name: "Out-lap tyre", guess: call.compound, actual: compound },
  ];
  if (board.safety != null)
    results.push({ name: "Safety car", guess: call.safety, actual: safety });
  const counted = results.filter((r) => r.actual != null);
  return {
    results,
    points: counted.filter((r) => r.actual === r.guess).length,
    total: counted.length,
    replay: complete ? Math.max(target.start, target.end - 18) : null,
  };
}

// Store only the first score for a driver/lap in this race revision. No
// answers or personal identifiers are stored or sent to a service.
export function parseScores(raw) {
  try {
    const scores = JSON.parse(raw);
    return Object.fromEntries(
      Object.entries(scores).filter(
        ([id, v]) =>
          /^[A-Z0-9]{2,5}\/\d{1,3}$/.test(id) &&
          Number.isInteger(v?.points) &&
          Number.isInteger(v.total) &&
          v.total > 0 &&
          v.total <= 3 &&
          v.points >= 0 &&
          v.points <= v.total,
      ),
    );
  } catch {
    return {};
  }
}

export function scoreCall(scores, id, { points, total }) {
  return !total || Object.hasOwn(scores, id)
    ? scores
    : { ...scores, [id]: { points, total } };
}
