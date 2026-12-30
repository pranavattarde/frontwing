// Static racing records fill missing public fields and unavailable reads.
// No tokens, personalization or telemetry channels are copied to these files.
const files = new Map();
export { loadFile as loadArchiveFile };
function loadFile(key) {
  if (!files.has(key)) {
    if (files.size >= 4) files.delete(files.keys().next().value);
    const pending = fetch("/archive/" + key + ".json", {
      credentials: "omit", cache: "no-cache",
    }).then(response => {
      if (!response.ok) throw new Error("Archive file unavailable.");
      return response.json();
    }).catch(error => {
      files.delete(key);
      throw error;
    });
    files.set(key, pending);
  }
  return files.get(key);
}

function roster(event) {
  const teams = new Map();
  const drivers = event.drivers.map(entry => {
    const { id, first_name, last_name, team_id, team, color, code, number, grid_position, position, stints } = entry;
    const driver = { id, first_name, last_name, team_id, code, number, grid_position, position,
      name: first_name + " " + last_name, team_name: team, team_color: color, archivedStints: stints };
    if (!teams.has(team_id)) teams.set(team_id, { id: team_id, name: team, color, drivers: [] });
    teams.get(team_id).drivers.push(driver);
    return driver;
  });
  return { drivers, teams: [...teams.values()], total_drivers: drivers.length,
    session_id: event.session_id, grand_prix: event.name, year: event.year };
}

// A valid live classification may lack historical race numbers and tyres.
// Use the static season file only to complete existing entries. A correction,
// withdrawal or substitute from the live roster must always win.
export async function completeRoster(live, signal, file = loadFile) {
  if (live?.stale || !live?.drivers?.length || !live?.teams?.length) return live;
  const year = /^(\d{4})_/.exec(live.session_id)?.[1];
  if (!year || live.drivers.every(d => d.number && d.stints?.length)) return live;
  // An optional archive lookup must not stall a working timing service.
  let timer;
  const races = await Promise.race([
    file(Number(year)).catch(() => null),
    new Promise(resolve => { timer = setTimeout(() => resolve(null), 2000); }),
  ]).finally(() => clearTimeout(timer));
  signal?.throwIfAborted();
  const race = Array.isArray(races) && races.find(r => r.session_id === live.session_id);
  if (!race) return live;
  const drivers = live.drivers.map(d => {
    const entry = race.drivers?.find(e => e.code === d.code);
    if (!entry || (d.id && entry.id && d.id !== entry.id && d.id !== d.code.toLowerCase())) return d;
    const number = d.number || d.driver_number || entry.number;
    if (entry.number && Number(number) !== entry.number) return d;
    return { ...d, number, archivedStints: entry.stints };
  });
  const entries = new Map(drivers.map(d => [d.code, d]));
  const teams = live.teams.map(team => ({
    ...team, drivers: team.drivers.map(d => entries.get(d.code) || d),
  }));
  return { ...live, drivers, teams };
}

function briefing(event) {
  return { ...event, id: event.session_id, type: "Race", status: "completed",
    drivers: event.drivers.map(({ times, ...driver }) => ({
      ...driver, name: driver.first_name + " " + driver.last_name,
      timed_laps: times.length, last_lap: times.length,
    })) };
}

function evidence(event) {
  const laps = event.drivers.flatMap(({ code, times, stints }) =>
    times.map((ms, i) => ({
      driver: code, lap: i + 1, duration: ms / 1000,
      compound: stints.find(s => s.first <= i + 1 && s.last >= i + 1)?.compound || null,
      car: false, position: false, timing_only: true,
    })));
  return { laps, lap_count: laps.length, source: event.timing_source, timing_only: true,
    revision: 0, checked_at: null, moments: [], decisions: [] };
}

export async function archivedRace(path, file = loadFile) {
  const [resource, query] = path.split("?");
  const params = new URLSearchParams(query);
  const session = /^sessions\/([^/]+)\/(briefing|evidence)$/.exec(resource);
  if (!session && !/^ghost-battle\/(available-years|available-gps|drivers-teams)$/.test(resource)) return null;
  const { years, latest, through } = await file("index");
  const saved = { stale: true, archiveThrough: through, freshness: "stale", status: "success" };
  if (resource === "ghost-battle/available-years") return { ...saved, years };
  let id = session ? decodeURIComponent(session[1]) : params.get("session_id");
  if (id === "latest") id = latest;
  if (id === "aut-2024") id = "2024_austrian_gp_race";
  const year = Number(id ? id.split("_")[0] : params.get("year"));
  if (!years.includes(year)) return null;
  const events = await file(year);
  if (resource === "ghost-battle/available-gps") return { ...saved, year,
    gps: events.map(r => ({ year, round: r.round, name: r.name, session_id: r.session_id,
      alias: r.id, country: r.country, location: r.circuit, event_date: r.date, status: "completed" })) };
  const race = events.find(r => r.session_id === id || r.id === id);
  if (!race) return null;
  const data = !session ? roster(race) : session[2] === "briefing" ? briefing(race) : evidence(race);
  return { ...saved, ...data };
}

// A denied, cancelled or rate-limited request must retain its original meaning.
export async function withArchive(path, request, signal, fallback = archivedRace) {
  try {
    return await request();
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError" ||
        !(error.status >= 500 || error instanceof TypeError || error.name === "TimeoutError")) throw error;
    const saved = await fallback(path).catch(() => null);
    signal?.throwIfAborted();
    if (!saved) throw error;
    return saved;
  }
}
