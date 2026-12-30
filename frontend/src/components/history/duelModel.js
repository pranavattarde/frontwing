import { venueProfile } from "../ghost-battle/venueProfile.js";

const isTime = (n) => Number.isFinite(n) && n > 0;
const onSameTeam = (a, b) =>
  Boolean(
    a &&
    b &&
    (a.team_id && b.team_id
      ? a.team_id === b.team_id
      : a.team && a.team === b.team),
  );
const idOf = (r) => r.session_id || r.id;
const driverAt = (race, code) => race.drivers.find((d) => d.code === code);
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};

export function duelRoster(races) {
  const all = new Map();
  for (const event of races) {
    for (const d of event.drivers) {
      const row = all.get(d.code) || {
        code: d.code,
        teams: new Set(),
        starts: 0,
      };
      if (d.team) row.teams.add(d.team);
      row.starts++;
      row.name =
        [d.first_name, d.last_name].filter(Boolean).join(" ") ||
        d.name ||
        d.code;
      all.set(d.code, row);
    }
  }
  return [...all.values()].sort(
    (a, b) => b.starts - a.starts || a.code.localeCompare(b.code),
  );
}

// Prefer an explicitly selected driver, then saved drivers or teams.
// Choose a season teammate by actual shared team entries, never by the
// present-day roster. Substitutes remain available in both pickers.
export function duelPair(races, roster, prefs, selected, against) {
  const follows = prefs?.drivers || [];
  const known = (code) => roster.some((d) => d.code === code);
  const driver = known(selected)
    ? selected
    : follows.find(known) ||
      roster.find((d) => prefs?.teams?.some((t) => d.teams.has(t)))?.code ||
      roster[0]?.code;
  const others = roster
    .filter((d) => d.code !== driver)
    .map((row) => {
      let together = 0,
        team = 0;
      for (const race of races) {
        const a = driverAt(race, driver),
          b = driverAt(race, row.code);
        if (a && b) together++;
        if (onSameTeam(a, b)) team++;
      }
      return { ...row, together, team };
    })
    .sort((a, b) => b.team - a.team || b.together - a.together);
  const rival =
    others.find((d) => d.code === against) ||
    others.find((d) => d.together && follows.includes(d.code)) ||
    others[0];
  return { driver, rival, others };
}

function eligible(driver, i) {
  const t = driver.times?.[i];
  if (!isTime(t) || i === 0) return null;
  const lap = i + 1,
    stints = driver.stints || [];
  const stint = stints.find((s) => s.first <= lap && s.last >= lap);
  if (
    stint &&
    (/WET|INTER/i.test(stint.compound) ||
      lap === stint.first ||
      (lap === stint.last && stints.some((s) => s.first === lap + 1)))
  )
    return null;
  return t;
}

function raceDuel(race, driver, rival) {
  const a = driverAt(race, driver),
    b = driverAt(race, rival);
  const laps = [];
  if (a && b) {
    const count = Math.min(a.times?.length || 0, b.times?.length || 0);
    for (let i = 1; i < count; i++) {
      const x = eligible(a, i),
        y = eligible(b, i);
      if (!x || !y) continue;
      const field = race.drivers.map((d) => eligible(d, i)).filter(isTime);
      if (field.length < 5) continue;
      const base = median(field);
      if (Math.max(Math.abs(x - base), Math.abs(y - base)) > 0.07 * base)
        continue;
      laps.push({ lap: i + 1, a: x, b: y, delta: y - x });
    }
  }
  // Positive is an advantage for the selected driver, measured in ms.
  const delta = laps.length >= 5 ? median(laps.map((l) => l.delta)) : null;
  const example =
    delta == null
      ? null
      : laps.reduce((best, l) =>
          Math.abs(l.delta - delta) < Math.abs(best.delta - delta) ? l : best,
        );
  return {
    id: idOf(race),
    name: race.name.replace(/ Grand Prix$/i, " GP"),
    year: race.year,
    round: race.round,
    team: onSameTeam(a, b),
    both: Boolean(a && b),
    venue: venueProfile({ name: race.circuit || race.name }, idOf(race)).id,
    count: laps.length,
    delta,
    example,
    wins: laps.filter((l) => l.delta > 0).length,
    ties: laps.filter((l) => l.delta === 0).length,
  };
}

export function comparePace(races, driver, rival) {
  const rows = races
    .map((r) => raceDuel(r, driver, rival))
    .sort((a, b) => a.year - b.year || a.round - b.round);
  const usable = rows.filter((r) => r.delta != null);
  const deltas = usable.map((r) => r.delta);
  const recent = deltas.slice(-3);
  const previous = deltas.slice(-6, -3);
  const trend = previous.length < 3 ? null : median(recent) - median(previous);
  const strongest = [...usable].sort((a, b) => b.delta - a.delta)[0];
  return {
    rows,
    count: usable.length,
    total: usable.reduce((sum, r) => sum + r.count, 0),
    wins: usable.filter((r) => r.delta > 0).length,
    ties: usable.filter((r) => r.delta === 0).length,
    delta: median(deltas),
    trend,
    strongest: strongest?.delta > 0 ? strongest : null,
    latest: usable.at(-1) || rows.at(-1),
  };
}

export function venueHistory(seasons, active, driver, rival) {
  if (!active || active.venue === "neutral") return [];
  const records = seasons
    .flat()
    .filter(
      (r) =>
        venueProfile({ name: r.circuit || r.name }, idOf(r)).id ===
        active.venue,
    );
  return comparePace(records, driver, rival).rows;
}
