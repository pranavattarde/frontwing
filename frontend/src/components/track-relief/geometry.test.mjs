import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frame, resolveLayout } from "./geometry.js";

const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
test("the archive has a finite, framed diagram for every 2018 to 2026 race", () => {
  const sources = {
    ...read("../../lib/circuitTelemetryTracks.json"),
    ...read("outlines.json"),
    ...read("historical.json"),
  };
  const layouts = new Set();
  let count = 0;
  for (let year = 2018; year <= 2026; year++) {
    for (const race of read("../../../public/archive/" + year + ".json")) {
      const resolved = resolveLayout(race.circuit, race.name, year);
      assert.ok(resolved && sources[resolved.key]?.trackPath, race.id);
      const { path, start } = frame(sources[resolved.key].trackPath);
      assert.ok(Number.isFinite(start.angle));
      assert.match(path, /^M[\d. ,]+Z$/);
      const numbers = path.match(/[\d.]+/g).map(Number);
      numbers.forEach((n, i) =>
        assert.ok(n >= 0 && n <= (i % 2 ? 208 : 440), race.id),
      );
      layouts.add(resolved.key);
      count++;
    }
  }
  assert.ok(count >= 196);
  assert.equal(layouts.size, 38);
});
test("same venue, revised layout and co-hosted races use their own seasons", () => {
  const key = (name, year, venue = "") => resolveLayout(venue, name, year)?.key;
  assert.equal(key("Bahrain Grand Prix", 2020, "Sakhir"), "Bahrain");
  assert.equal(key("Sakhir Grand Prix", 2020, "Sakhir"), "bahrain-3");
  assert.equal(key("Singapore Grand Prix", 2022), "marina-bay-3");
  assert.equal(key("Singapore Grand Prix", 2023), "marina-bay-4");
  assert.equal(key("Spanish Grand Prix", 2025), "Spanish");
  assert.equal(key("Spanish Grand Prix", 2026), "madrid");
  assert.equal(key("Barcelona Grand Prix", 2026), "Spanish");
  assert.equal(key("70th Anniversary Grand Prix", 2020), "silverstone");
  assert.equal(key("Dutch Grand Prix", 2018), undefined);
  assert.equal(key("Unknown Grand Prix", 2026), undefined);
});
