// Static racing records are a last resort for unavailable public reads. No
// tokens, personalization or telemetry channels are copied to these files.
const files = new Map();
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
    const { id, first_name, last_name, team_id, team, color, code, number, grid_position, position } = entry;
    const driver = { id, first_name, last_name, team_id, code, number, grid_position, position,
      name: first_name + " " + last_name, team_name: team, team_color: color };
    if (!teams.has(team_id)) teams.set(team_id, { id: team_id, name: team, color, drivers: [] });
    teams.get(team_id).drivers.push(driver);
    return driver;
  });
  return { drivers, teams: [...teams.values()], total_drivers: drivers.length,
    session_id: event.session_id, grand_prix: event.name, year: event.year };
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
