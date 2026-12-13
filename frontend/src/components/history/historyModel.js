export const metrics = {
  pace_pct: {
    label: "Race pace",
    lower: true,
    description:
      "Median lap time difference from the field on the same lap. Negative values are faster. Zero is the field median.",
  },
  consistency_pct: {
    label: "Consistency",
    lower: true,
    description:
      "Median absolute deviation of relative lap pace. Smaller values mean the driver ran a steadier pace against the field.",
  },
  full_throttle_pct: {
    label: "Full throttle",
    description:
      "Share of sampled intervals averaging at least 95% throttle. Circuit layout and traffic affect the result.",
  },
  brake_pct: {
    label: "Braking",
    description:
      "Share of sampled intervals containing a brake application. A brief tap counts as braking for the interval.",
  },
  peak_kmh: {
    label: "Top speed",
    description:
      "Highest average speed in a sampled interval. A tow, setup and conditions can all affect this reading.",
  },
  points: {
    label: "Race points",
    description:
      "Points earned by both drivers in each recorded Grand Prix. Sprint results and championship adjustments are excluded.",
  },
};
export const metricKeys = (teams) =>
  teams
    ? ["pace_pct", "points"]
    : Object.keys(metrics).filter((k) => k !== "points");
export function formatMetric(value, key) {
  if (!Number.isFinite(value)) return "N/A";
  if (key === "points") return String(value);
  if (key === "peak_kmh") return Math.round(value) + " km/h";
  return (
    (key === "pace_pct" && value > 0 ? "+" : "") +
    value.toFixed(key === "pace_pct" || key === "consistency_pct" ? 2 : 1) +
    "%"
  );
}

// Match venues even when a calendar changes order. Keep double-headers separate.
export function eventsFor(series, teams) {
  const events = new Map();
  series.forEach((line, i) => {
    const counts = new Map();
    for (const round of [...line.rounds].sort((a, b) => a.round - b.round)) {
      const venue =
        round.circuit_id || round.circuit || round.name || round.session_id;
      const nth = (counts.get(venue) || 0) + 1;
      counts.set(venue, nth);
      const id = teams ? String(round.session_id) : venue + "-" + nth;
      if (!events.has(id))
        events.set(id, {
          id,
          event: round,
          rows: Array(series.length).fill(null),
        });
      events.get(id).rows[i] = round;
    }
  });
  const result = [...events.values()];
  return teams ? result.sort((a, b) => a.event.round - b.event.round) : result;
}

export function scaleFor(events, key) {
  const values = events
    .flatMap((slot) => slot.rows.map((v) => v?.[key]))
    .filter(Number.isFinite);
  if (!values.length) return null;
  const min = Math.min(...values),
    max = Math.max(...values);
  const includeZero = key === "pace_pct" || key === "points";
  const low = includeZero ? Math.min(0, min) : min;
  const high = includeZero ? Math.max(0, max) : max;
  const span = Math.max(
    high - low,
    key === "peak_kmh" || key === "points" ? 4 : 0.08,
  );
  const step = 10 ** Math.floor(Math.log10(span / 4));
  const tick =
    [1, 2, 2.5, 5, 10].map((v) => v * step).find((v) => v >= span / 4) ??
    step * 10;
  const floor = Math.floor(low / tick);
  const ceiling = Math.max(floor + 2, Math.ceil(high / tick));
  const ticks = Array.from({ length: ceiling - floor + 1 }, (_, i) =>
    Number(((floor + i) * tick).toPrecision(8)),
  );
  function y(v) {
    const ratio = (v - floor * tick) / ((ceiling - floor) * tick);
    return metrics[key].lower ? ratio : 1 - ratio;
  }
  return { ticks, y };
}

export function paceChange(rounds) {
  const valid = rounds
    .filter((r) => Number.isFinite(r.pace_pct))
    .sort((a, b) => a.round - b.round);
  const count = Math.min(3, Math.floor(valid.length / 2));
  if (count < 2) return null;
  const average = (rows) =>
    rows.reduce((sum, r) => sum + r.pace_pct, 0) / count;
  return {
    count,
    change: average(valid.slice(-count)) - average(valid.slice(0, count)),
  };
}
