// Times are seconds. These priors are editable scenario assumptions or
// documented defaults, never measurements attributed to a specific circuit.
export const tyres = {
  SOFT: { wear: 0.091, pace: -0.55 },
  MEDIUM: { wear: 0.061, pace: 0 },
  HARD: { wear: 0.041, pace: 0.38 },
  INTERMEDIATE: { wear: 0.068, pace: 2.8 },
  WET: { wear: 0.081, pace: 5.3 },
};
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
const median = (array) => {
  const a = array.slice().sort((x, y) => x - y);
  return a.length
    ? (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
    : null;
};

// Fit adjacent lap changes separately within each known stint. Exclude
// opening, in and out laps, unusually slow laps and large pace interruptions.
// Only use laps with numbers below both candidates, even when tuning sliders.
export function raceFit(laps, drivers, cutoff) {
  const results = Object.fromEntries(
    Object.keys(tyres).map((key) => [key, []]),
  );
  const costs = [];
  const byCar = new Map();
  for (const lap of laps) {
    if (
      lap.lap >= cutoff ||
      !Number.isFinite(lap.duration) ||
      lap.duration <= 0
    )
      continue;
    if (!byCar.has(lap.driver)) byCar.set(lap.driver, new Map());
    byCar.get(lap.driver).set(lap.lap, lap);
  }
  for (const driver of drivers) {
    const rows = byCar.get(driver.code);
    if (!rows) continue;
    const stints = driver.stints || [];
    for (let index = 0; index < stints.length; index++) {
      const stint = stints[index];
      const compound = stint.compound;
      const stop = stint.last;
      if (!Number.isInteger(stop) || !Number.isInteger(stint.first)) continue;
      const clean = [];
      for (
        let n = Math.max(2, stint.first + 1);
        n < Math.min(cutoff, stop);
        n++
      ) {
        const value = rows.get(n);
        if (value?.compound === compound) clean.push(value);
      }
      const centre = median(clean.map((r) => r.duration));
      const typical = clean.filter((r) => Math.abs(r.duration - centre) < 3);
      if (Object.hasOwn(results, compound)) {
        for (let i = 1; i < typical.length; i++) {
          const change = typical[i].duration - typical[i - 1].duration;
          if (
            typical[i].lap === typical[i - 1].lap + 1 &&
            Math.abs(change) <= 1.3
          )
            results[compound].push(change + 0.035);
        }
      }
      const inside = rows.get(stop),
        outside = rows.get(stop + 1);
      const recent = typical.filter((row) => row.lap >= stop - 4);
      if (
        stints[index + 1]?.first === stop + 1 &&
        inside &&
        outside &&
        recent.length >= 2
      ) {
        const cost =
          inside.duration +
          outside.duration -
          2 * median(recent.map((r) => r.duration));
        if (cost >= 8 && cost <= 48) costs.push(cost);
      }
    }
  }
  const wear = {};
  for (const [code, values] of Object.entries(results)) {
    // Shrink small samples toward the prior. Fuel, traffic, changing weather
    // and track evolution prevent this from being a pure measure of tyre wear.
    const p = tyres[code].wear;
    const observed = median(values);
    const weight = values.length / (values.length + 30);
    wear[code] = {
      count: values.length,
      rate: p * (1 - weight) + clamp(observed ?? p, 0.01, 0.18) * weight,
    };
  }
  return {
    wear,
    loss: costs.length >= 3 ? median(costs) : 22,
    stops: costs.length,
    cutoff,
  };
}

export function accuracy(decisions) {
  const values = decisions.filter(
    (r) => Number.isFinite(r.predicted) && Number.isFinite(r.observed),
  );
  if (!values.length) return null;
  const errors = values.map((r) => Math.abs(r.observed - r.predicted));
  return {
    count: errors.length,
    mae: errors.reduce((n, x) => n + x, 0) / errors.length,
    median: median(errors),
    within: errors.filter((x) => x <= 2).length,
  };
}

function seedRandom(seed) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

// The gap is B's cumulative time minus A's. Within each paired trial the
// cars experience the same conditions and draws for a given tyre and lap.
// A vs A must yield exactly zero, including under a neutralisation.
export const trials = 1000;
export function comparePlans({
  a,
  b,
  first,
  end,
  fit,
  loss,
  weather,
  rainLap,
  neutral,
  neutralLap,
  gap,
  wearScale,
}) {
  if (
    ![a.tyre, b.tyre, first].every((key) => Object.hasOwn(tyres, key)) ||
    ![a.lap, b.lap, end].every(Number.isInteger) ||
    Math.min(a.lap, b.lap) < 1 ||
    end <= Math.max(a.lap, b.lap) ||
    end > 500
  )
    return null;
  const random = seedRandom(701938);
  const vary = () => random() + random() + random() - 1.5;
  const byLap = Array.from({ length: end }, () => new Float64Array(trials));
  const compounds = [...new Set([a.tyre, b.tyre, first])];
  const next = Math.max(a.lap, b.lap) + 1;
  const normalLoss = loss ?? fit.loss;
  const duration = neutral === "sc" ? 4 : neutral === "vsc" ? 2 : 0;
  const neutralFraction = neutral === "sc" ? 0.55 : 0.72;
  const wetCost = {
    dry: { SOFT: 0, MEDIUM: 0, HARD: 0, INTERMEDIATE: 2.8, WET: 5.3 },
    damp: { SOFT: 4, MEDIUM: 4, HARD: 4, INTERMEDIATE: 0, WET: 1.2 },
    wet: { SOFT: 11, MEDIUM: 11, HARD: 11, INTERMEDIATE: 3, WET: 0 },
  };
  const penalty = (tyre, rain) =>
    wetCost[rain][tyre] +
    (tyre === "WET" || tyre === "INTERMEDIATE" ? 0 : tyres[tyre].pace);
  let ahead = 0,
    quicker = 0;
  for (let index = 0; index < trials; index++) {
    const parameters = {};
    for (const tyre of compounds)
      parameters[tyre] = {
        rate: fit.wear[tyre].rate * wearScale * (1 + vary() * 0.35),
        pace: vary() * 0.25,
      };
    const onset = rainLap + Math.round(vary() * 2);
    const commonPit = normalLoss + vary() * 1.7;
    function pitTime(n) {
      const slowed = n >= neutralLap && n < neutralLap + duration;
      return (commonPit + vary() * 1.2) * (slowed ? neutralFraction : 1);
    }
    const costA = pitTime(a.lap),
      costB = a.lap === b.lap ? costA : pitTime(b.lap);
    function pace(plan, n, condition) {
      const fresh = n > plan.lap;
      const tyre = fresh ? plan.tyre : first;
      const age = fresh ? n - plan.lap - 1 : n - 1;
      const param = parameters[tyre];
      return param.pace + penalty(tyre, condition) + param.rate * age;
    }
    let delta = 0;
    for (let lap = 1; lap <= end; lap++) {
      const condition = lap >= onset ? weather : "dry";
      const paceFactor =
        lap >= neutralLap && lap < neutralLap + duration ? 0.2 : 1;
      const timing = pace(b, lap, condition) - pace(a, lap, condition);
      delta +=
        timing * paceFactor +
        (lap === b.lap ? costB : 0) -
        (lap === a.lap ? costA : 0);
      byLap[lap - 1][index] = delta;
      if (lap === next && delta > gap) ahead++;
    }
    if (delta > 0) quicker++;
  }
  const series = byLap.map((values, i) => {
    values.sort();
    return {
      lap: i + 1,
      low: values[100],
      median: (values[499] + values[500]) / 2,
      high: values[899],
    };
  });
  return {
    series,
    final: series.at(-1),
    ahead: ahead / trials,
    quicker: quicker / trials,
    next,
    normalLoss,
    duration,
  };
}
