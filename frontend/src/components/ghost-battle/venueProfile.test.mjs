import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepareCircuit } from "./replayCircuit.js";
import { venueProfile, venueSites } from "./venueProfile.js";

test("venue selection covers the race archive and distinguishes repeated country events", () => {
  const venues = new Set();
  for (let year = 2018; year <= 2026; year++) {
    const events = JSON.parse(
      readFileSync(
        new URL("../../../public/archive/" + year + ".json", import.meta.url),
        "utf8",
      ),
    );
    for (const event of events) {
      const profile = venueProfile({ name: event.circuit }, event.id);
      assert.notEqual(profile.id, "neutral", event.id);
      venues.add(profile.id);
    }
  }
  assert.ok(venues.size >= 30);
  assert.equal(venueProfile({}, "2026_spanish_gp_race").id, "madrid");
  assert.equal(venueProfile({}, "2024_spanish_gp_race").id, "barcelona");
  assert.equal(
    venueProfile(
      { name: "Circuit de Barcelona-Catalunya" },
      "2026_spanish_gp_race",
    ).id,
    "barcelona",
  );
  assert.equal(venueProfile({ key: "spa" }).id, "spa");
  assert.equal(venueProfile({ key: "spanish" }).id, "neutral");
  assert.equal(venueProfile({}, "2025_são_paulo_gp_race").id, "interlagos");
  assert.equal(venueProfile({}, "2026_australian_gp_race").id, "melbourne");
  assert.equal(venueProfile({}, "2026_british_gp_race").id, "silverstone");
});

function course(scale) {
  return prepareCircuit(
    {
      units_per_metre: scale,
      centerline: [
        [0, 0, 0],
        [330, 4, 0],
        [680, 8, 0],
        [760, 8, 40],
        [680, 3, 73],
        [330, 2, 73],
        [0, 2, 73],
        [-50, 0, 40],
        [0, 0, 0],
      ].map((p) => p.map((x) => x * scale)),
    },
    [],
  );
}
test("placements are deterministic in metres and do not encroach on either leg of a hairpin", () => {
  const profile = venueProfile({ key: "suzuka" });
  for (const scale of [1, 0.12]) {
    const track = course(scale);
    const { route } = track;
    const snapshot = JSON.stringify(route);
    const sites = venueSites(track, profile);
    assert.ok(sites.some((site) => site.kind === "wheel"));
    assert.ok(sites.length > 5 && sites.length < 180);
    assert.deepEqual(venueSites(track, profile), sites);
    assert.equal(JSON.stringify(route), snapshot);
    for (const [i, site] of sites.entries()) {
      for (const p of route) {
        const distance = Math.hypot(site.x - p.x, site.z - p.z);
        assert.ok(
          distance >= site.r + Math.max(p.left, p.right) + 32 * scale - 1e-6,
        );
      }
      for (const other of sites.slice(i + 1))
        assert.ok(
          Math.hypot(site.x - other.x, site.z - other.z) >= site.r + other.r,
        );
    }
  }
});

test("short traces skip the scenery layer and large tracks have a fixed site cap", () => {
  const profile = venueProfile({}, "2026_las_vegas_gp_race");
  assert.deepEqual(venueSites({ route: [], length: 0, scale: 1 }, profile), []);
  const track = course(1);
  track.length = 100000;
  assert.ok(venueSites(track, profile).length <= 168 + profile.features.length);
});
