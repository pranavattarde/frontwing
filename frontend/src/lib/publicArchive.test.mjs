import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { archivedRace, withArchive } from "./publicArchive.js";
import { analyticsPage } from "./analytics.js";

const data = new Map();
async function file(key) {
  if (!data.has(key)) data.set(key, JSON.parse(readFileSync(
    new URL("../../public/archive/" + key + ".json", import.meta.url), "utf8")));
  return data.get(key);
}
const read = path => archivedRace(path, file);

test("every saved race has a unique roster, a winner and matching timed laps", async () => {
  const { years, latest } = await file("index");
  let races = 0, times = 0;
  for (const year of years) {
    const { gps } = await read("ghost-battle/available-gps?year=" + year);
    assert.equal(new Set(gps.map(r => r.session_id)).size, gps.length);
    for (const race of gps) {
      const id = encodeURIComponent(race.session_id);
      const result = await read("sessions/" + id + "/briefing");
      const entries = await read("ghost-battle/drivers-teams?session_id=" + id);
      assert.equal(entries.total_drivers, result.drivers.length);
      assert.equal(new Set(entries.drivers.map(d => d.code)).size, result.drivers.length);
      assert.equal(result.drivers[0].position, 1);
      assert.ok(result.stale && result.archiveThrough);
      const catalog = await read("sessions/" + id + "/evidence");
      assert.ok(catalog.laps.every(l => l.timing_only && !l.car && !l.position && l.duration > 0));
      assert.equal(catalog.lap_count, result.drivers.reduce((n, d) => n + d.timed_laps, 0));
      assert.equal((await read("sessions/" + encodeURIComponent(race.alias) + "/briefing")).id, result.id);
      races++;
      times += catalog.laps.length;
    }
  }
  assert.equal((await read("sessions/latest/briefing")).id, latest);
  assert.equal((await read("sessions/aut-2024/briefing")).year, 2024);
  assert.ok(races >= 196 && times >= 215666);
});

test("prefer current data and never substitute archived records for private or denied requests", async () => {
  const path = "sessions/latest/briefing";
  const request = fn => withArchive(path, fn, undefined, read);
  assert.equal((await request(async () => ({id:"fresh"}))).id, "fresh");
  assert.ok((await request(async () => { throw new TypeError("offline"); })).stale);
  for (const status of [401, 403, 404, 429]) {
    await assert.rejects(request(async () => { throw Object.assign(new Error("stop"), {status}); }), /stop/);
  }
  assert.equal(await read("history"), null);
  assert.equal(await read("sessions/latest/laps/VER/1"), null);
  assert.equal(await read("sessions/2018_unknown/briefing"), null);
  assert.equal(await read("sessions/2037_example_gp_race/briefing"), null);
});

test("analytics counts only sanitized production page views", () => {
  const sanitize = url => analyticsPage({url, type:"pageview"});
  for (const domain of ["frontwing.pancred.space","frontwing.pranavattarde.in"]) {
    const root = "https://" + domain;
    assert.equal(sanitize(root + "/investigate/private?prompt=hello#token").url, root + "/investigate");
    assert.equal(sanitize(root + "/ghost-battle/latest/laps?a=HAM&la=1").url, root + "/ghost-battle/laps");
    assert.equal(sanitize(root + "/?question=secret").url, root + "/");
    assert.equal(sanitize(root + "/briefing?q=secret#race-engineer").url, root + "/briefing");
    assert.equal(sanitize(root + "/unknown/123"), null);
  }
  assert.equal(sanitize("http://localhost:5173/"), null);
  assert.equal(analyticsPage({type:"event",url:"https://frontwing.pancred.space/"}), null);
});
