import { CIRCUITS } from "../../lib/circuitTracks";
import outlines from "./outlines.json";
import historical from "./historical.json";

import { frame, resolveLayout } from "./geometry";

const diagrams = new Map();
export function raceOutline(venue, name, year) {
  const resolved = resolveLayout(venue, name, year);
  if (!resolved) return null;
  const { key, label } = resolved;
  const record = CIRCUITS[key] || outlines[key] || historical[key];
  if (!record?.trackPath) return null;
  if (!diagrams.has(key))
    diagrams.set(key, {
      name: label || record.name,
      ...frame(record.trackPath),
      // An illustration's first vertex is not necessarily a timing line.
      hasTimingLine: Boolean(
        record.startFinish || record.source?.startsWith("FastF1 "),
      ),
      layout: key,
    });
  return diagrams.get(key);
}
