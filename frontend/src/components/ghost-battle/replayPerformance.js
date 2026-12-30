import { prepareMotion } from "./replayMath.js";
import { prepareCircuit, indexRoute } from "./replayCircuit.js";
import { prepareKinematics } from "./replayKinematics.js";

// Serialize only public sample channels, never driver callbacks or scene state.
export function prepareField({ circuit, drivers }) {
  const runs = drivers.map(({ telemetry, car_samples }) =>
    prepareMotion(telemetry, car_samples),
  );
  const track = prepareCircuit(
    { racingLine: true, ...circuit },
    runs.map((points) => ({ points })),
  );
  if (!track) return null;
  const { route, scale, closed, name, key } = track;
  const traces = runs.map((points, i) => ({
    points,
    kinematics: prepareKinematics(drivers[i], points, scale),
  }));
  return { route, scale, closed, name, key, traces };
}

export function hydrateField(data, drivers, raceMode) {
  if (!data) return { track: null, motions: [] };
  const { traces, ...road } = data;
  const race = raceMode || drivers.some((d) => d.start_offset_s > 0);
  return {
    track: { ...road, ...indexRoute(road.route, road.scale) },
    motions: traces
      .map((run, i) => ({ ...run, driver: drivers[i], race }))
      .filter((m) => m.points.length),
  };
}

// Count sustained slow/fast frames. Exclude interruptions and paused redraws.
// Quality changes affect resolution only, never the timing or sampling clock.
export function resolutionGovernor() {
  let slow = 0,
    fast = 0,
    level = 0;
  return (ms) => {
    if (ms <= 0 || ms > 1000) return level;
    slow = ms > 34 ? slow + 1 : Math.max(0, slow - 2);
    fast = ms < 21 ? fast + 1 : 0;
    if (slow >= 18 && level < 3) {
      level++;
      slow = fast = 0;
    }
    if (fast >= 120 && level > 0) {
      level--;
      fast = slow = 0;
    }
    return level;
  };
}
export function pixelRatio(level, width, height, device, split, pack) {
  const ceiling = Math.min(device, split || pack ? 1.25 : 1.5);
  const budget = pack ? 1050000 : 1650000;
  const base = Math.min(
    ceiling,
    Math.sqrt(budget / Math.max(1, width * height)),
  );
  return Math.max(0.55, base * [1, 0.86, 0.72, 0.58][level]);
}
