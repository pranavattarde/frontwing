import { cornerDNA } from "../ghost-battle/cornerDNA.js";
import { carRows } from "../ghost-battle/traceMetrics.js";
import { stamp } from "./evidence.js";

const finite = Number.isFinite;
const offset = (d) => d.start_offset_s || 0;
const normalize = (text) =>
  String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']s\b/g, "")
    .replace(/[-_]/g, " ")
    .replace(/[^a-z0-9:. ]+/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const smallNumbers = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
function numberWords(text) {
  return text
    .replace(
      /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (one|two|three|four|five|six|seven|eight|nine))?\b/g,
      (_, ten, n) =>
        10 *
          (2 +
            [
              "twenty",
              "thirty",
              "forty",
              "fifty",
              "sixty",
              "seventy",
              "eighty",
              "ninety",
            ].indexOf(ten)) +
        (n ? smallNumbers.indexOf(n) : 0),
    )
    .replace(/\b[a-z]+\b/g, (w) =>
      smallNumbers.includes(w) ? String(smallNumbers.indexOf(w)) : w,
    );
}
const miss = (error) => ({ error });
const firstBy = (rows, key) =>
  rows.reduce(
    (best, row) => (!best || key(row) < key(best) ? row : best),
    null,
  );
const split = (value) => {
  const s = Number(
    String(value ?? "")
      .trim()
      .replace(/s$/, ""),
  );
  return finite(s) && s > 0 ? s : null;
};

function samples(d) {
  const rows = carRows(d),
    brakes = [];
  let peak = null;
  const gaps = d.quality?.gaps || [];
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i],
      prev = rows[i - 1];
    const time = p.t + offset(d);
    if (!finite(p.t) || time < 0 || gaps.some(([a, b]) => p.t > a && p.t < b))
      continue;
    if (finite(p.s) && p.s > 0 && (!peak || peak.s < p.s))
      peak = { s: p.s, time };
    if (
      (p.br === true || p.br === 1) &&
      (prev?.br === 0 || prev?.br === false) &&
      finite(prev.t) &&
      p.t > prev.t &&
      p.t - prev.t <= 1 &&
      !gaps.some(([a, b]) => p.t > a && prev.t < b)
    )
      brakes.push({ time, s: p.s });
  }
  return { brakes, peak };
}

// Only use participants in this session. Keep first names that match more
// than one participant ambiguous instead of picking the first result.
function names(entries) {
  const aliases = new Map();
  for (const [code, d] of entries) {
    const name = normalize(d.name);
    for (const alias of [
      code,
      d.driver_code,
      d.first_name,
      d.last_name,
      name,
      ...name.split(" "),
      normalize(d.driver_id),
    ]) {
      const word = normalize(alias);
      if (!word || word.length < 2) continue;
      if (!aliases.has(word)) aliases.set(word, new Set());
      aliases.get(word).add(code);
    }
  }
  return [...aliases].sort((a, b) => b[0].length - a[0].length);
}

function raceLaps(drivers) {
  const result = new Map();
  for (const d of drivers) {
    if (d.segment) continue;
    result.set(d.code, [
      {
        driver: d.code,
        lap: d.lap_number,
        start: offset(d),
        duration: d.lap_time_s,
        sectors: [d.sector_1, d.sector_2, d.sector_3],
      },
    ]);
  }
  return result;
}

export function getDirectorCues(data, focus, against) {
  const { index, drivers = [], moments = [] } = data;
  if (
    index?.manifest?.session_id &&
    index.manifest.session_id !== data.session_id
  )
    return {
      error: "This timing index belongs to another session.",
      suggestions: [],
    };
  const entries = new Map(index?.entries);
  const readings = new Map();
  let end = index?.manifest?.duration_s || 0;
  for (const d of drivers) {
    entries.set(d.code, { ...entries.get(d.code), ...d });
    readings.set(d.code, samples(d));
    if (!index)
      end = Math.max(
        end,
        (d.lap_time_s || carRows(d).at(-1)?.t || 0) + offset(d),
      );
  }
  const laps = index?.byDriver || raceLaps(drivers);
  const race = Boolean(index || drivers.some((d) => d.segment));
  const primary =
    entries.get(focus) || drivers[0] || entries.values().next().value;
  const other =
    entries.get(against) || drivers.find((d) => d.code !== primary?.code);
  const zones = race ? [] : cornerDNA(primary, other);
  const suggestions = [];
  if (zones.some((z) => Math.abs(z.delta) >= 0.0005))
    suggestions.push("Biggest gain");
  if (readings.get(primary?.code)?.peak) suggestions.push("Top speed");
  if (readings.get(primary?.code)?.brakes.length)
    suggestions.push("Next braking point");
  if (index && moments?.length) suggestions.push("Race moment 1");
  if (
    [...laps.values()].some((rows) => rows.some((l) => split(l.sectors?.[0])))
  )
    suggestions.push("Fastest sector 1");
  if (race && laps.get(primary?.code)?.length)
    suggestions.push("Lap " + laps.get(primary.code)[0].lap);
  return {
    entries,
    aliases: names(entries),
    laps,
    readings,
    race,
    primary: primary?.code,
    against: other?.code,
    zones,
    moments: index ? moments || [] : [],
    end,
    suggestions,
  };
}

const vocabulary = new Set(
  (
    "show watch see tell go jump take skip seek find play replay bring switch where when what which who how " +
    "did does was is has have can you me my please i want the a an this here there to at by of from for on in over " +
    "against vs versus and compared with between their his our reach he she her ahead quick faster hit start " +
    "starting point points zone zones get do it run car driver drivers more most biggest largest greatest time " +
    "gain gained lost lose loss change changed lead leader pit stop stops cycle swap swapped moment race key " +
    "highlight fastest best sector lap brake brakes braking braked next last first previous top speed peak highest " +
    "maximum km h second seconds sec secs s minute minutes min mins onboard board chase follow trackside split view camera map"
  ).split(" "),
);

function resolve(text, cues) {
  const found = [];
  let rest = " " + text.replace(/\bmax speed\b/g, "peak speed") + " ";
  for (const [name, drivers] of cues.aliases) {
    const token = " " + name + " ";
    const index = rest.indexOf(token);
    if (index < 0) continue;
    if (drivers.size !== 1)
      return miss("Ambiguous driver. Use a code from this replay.");
    found.push({ code: [...drivers][0], index });
    rest = rest.replaceAll(token, " ".repeat(token.length));
  }
  const codes = [
    ...new Set(found.sort((a, b) => a.index - b.index).map((d) => d.code)),
  ];
  // Unknown names or constraints must never silently select the focus car.
  const extra = rest
    .split(/\s+/)
    .some(
      (word) =>
        word &&
        !vocabulary.has(word) &&
        !/^(?:s[123]|l\d+|\d+(?:[.:]\d+)*)$/.test(word),
    );
  if (extra || codes.length > 2)
    return miss(
      "Use a driver from this replay and a recorded cue, such as top speed or a sector.",
    );
  return { codes, command: rest.trim() };
}

function gain(cues, codes, command) {
  const code = codes[0] || cues.primary;
  const rival =
    codes[1] || (code === cues.primary ? cues.against : cues.primary);
  const loss = /\b(?:lost|lose|loss)\b/.test(command);
  if (cues.race) {
    const rivals = new Map((cues.laps.get(rival) || []).map((l) => [l.lap, l]));
    const pairs = [];
    for (const l of cues.laps.get(code) || []) {
      const other = rivals.get(l.lap);
      const a = split(l.duration),
        b = split(other?.duration);
      if (!a || !b || !finite(l.start) || !finite(other.start)) continue;
      const delta = a - b;
      if (
        Math.abs(delta) >= 0.0005 &&
        (!codes.length || (loss ? delta > 0 : delta < 0))
      )
        pairs.push({ time: l.start, lap: l.lap, delta });
    }
    const best = firstBy(pairs, (p) => -Math.abs(p.delta));
    if (!best)
      return miss("No matching lap-time gain for this pair in the recording.");
    const winner = best.delta < 0 ? code : rival;
    const other = winner === code ? rival : code;
    return {
      code,
      rival,
      time: best.time,
      camera: "split",
      label: "Lap-time difference",
      text:
        winner +
        " set a lap time " +
        Math.abs(best.delta).toFixed(3) +
        " s quicker than " +
        other +
        " on lap " +
        best.lap +
        ".",
    };
  }
  const zones =
    code === cues.primary && rival === cues.against
      ? cues.zones
      : cornerDNA(cues.entries.get(code), cues.entries.get(rival));
  const zone = firstBy(
    zones.filter(
      (z) =>
        Math.abs(z.delta) >= 0.0005 &&
        (!codes.length || (loss ? z.delta > 0 : z.delta < 0)),
    ),
    (z) => -Math.abs(z.delta),
  );
  if (!zone)
    return miss(
      "No matching gain on a paired braking zone. Compare two laps with continuous speed and brake traces.",
    );
  const winner = zone.delta < 0 ? code : rival;
  const other = zone.delta < 0 ? rival : code;
  return {
    code,
    rival,
    time: zone.start,
    end: zone.end,
    camera: "split",
    label: "Braking zone",
    text:
      winner +
      " gained " +
      Math.abs(zone.delta).toFixed(3) +
      " s on " +
      other +
      " from " +
      Math.round(zone.from) +
      " to " +
      Math.round(zone.to) +
      " m.",
  };
}

function moment(cues, codes, command) {
  const n = Number(command.match(/\b(?:moment|highlight) (\d+)/)?.[1] || 1);
  const matches = cues.moments.filter(
    (m) =>
      codes.every((c) => c === m.a || c === m.b) &&
      (!/\bpit\b/.test(command) || m.kind === "pit") &&
      (!/\blead\b/.test(command) || m.kind === "lead"),
  );
  const m = matches[n - 1];
  const time = m && cues.laps.get(m.a)?.find((l) => l.lap === m.first)?.start;
  if (!finite(time))
    return miss("No matching timing-line change is recorded for this race.");
  return {
    time,
    code: m.a,
    rival: m.b,
    camera: "split",
    label: m.kind === "pit" ? "Pit-cycle swap" : "Lead change",
    text:
      m.a +
      " moved ahead of " +
      m.b +
      " between the timing lines on laps " +
      m.first +
      " and " +
      m.last +
      ".",
  };
}

function timed(cues, codes, command, lap) {
  const sector = command.match(/\b(?:sector ?|s)(\d+)\b/);
  const best = /\b(?:fastest|best)\b/.test(command);
  if (!sector && lap == null && !best)
    return miss("Choose a lap number, sector number or the fastest lap.");
  if (!sector && /\bsector\b/.test(command))
    return miss("Choose sector 1, 2 or 3.");
  const targets = codes.length
    ? codes
    : best
      ? [...cues.laps.keys()]
      : [cues.primary];
  const records = [];
  for (const code of targets) {
    for (const row of cues.laps.get(code) || []) {
      if (lap != null && lap !== row.lap) continue;
      let time = row.start;
      const n = Number(sector?.[1]);
      if (sector) {
        if (!(n >= 1 && n <= 3)) continue;
        const parts = Array.from({ length: n }, (_, i) =>
          split(row.sectors?.[i]),
        );
        if (!parts.every(finite)) continue;
        const duration = parts.pop();
        time += parts.reduce((a, b) => a + b, 0);
        records.push({ time, code, n, duration, lap: row.lap });
      } else if (row.lap && (!best || split(row.duration)))
        records.push({
          time,
          code,
          duration: split(row.duration),
          lap: row.lap,
        });
    }
  }
  if (records.length > 1 && !best)
    return miss("Choose a driver and lap, or ask for the fastest sector.");
  if (
    best &&
    codes.length > 1 &&
    codes.some((code) => !records.some((r) => r.code === code))
  )
    return miss("No matching timing records for both drivers.");
  const record = firstBy(records, (r) => r.duration);
  if (!record) return miss("No matching lap or sector start was recorded.");
  const label = record.n ? "Sector " + record.n : "Lap " + record.lap;
  const suffix = record.n && record.lap ? " on lap " + record.lap : "";
  return {
    time: record.time,
    code: record.code,
    camera: "follow",
    label,
    text:
      record.code +
      " · " +
      label +
      suffix +
      (record.duration ? " · " + record.duration.toFixed(3) + " s" : ""),
  };
}

function channel(cues, code, command, current) {
  const readings = cues.readings.get(code);
  const scope = cues.race ? " in the loaded race window" : " on this lap";
  if (/\b(?:brake|brakes|braked|braking)\b/.test(command)) {
    const points = readings?.brakes || [];
    const point = /\bnext\b/.test(command)
      ? points.find((p) => p.time > current + 0.001)
      : /\bprevious\b/.test(command)
        ? points.findLast((p) => p.time < current - 0.001)
        : /\blast\b/.test(command)
          ? points.at(-1)
          : points[0];
    if (!point) return miss("No matching brake onset" + scope + ".");
    return {
      time: point.time,
      code,
      camera: "onboard",
      label: "Brake onset",
      text:
        code +
        " started braking at " +
        stamp(point.time) +
        (finite(point.s) ? " at " + Math.round(point.s) + " km/h" : "") +
        ".",
    };
  }
  const peak = readings?.peak;
  if (!peak) return miss("No usable speed samples for " + code + scope + ".");
  return {
    time: peak.time,
    code,
    camera: "trackside",
    label: "Peak speed",
    text: code + " reached " + peak.s.toFixed(1) + " km/h" + scope + ".",
  };
}

function clock(command) {
  const stamp = command.match(/\b(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)\b/);
  if (stamp) {
    const [, h, m, s] = stamp;
    return Number(s) < 60 && (!h || Number(m) < 60)
      ? Number(h || 0) * 3600 + Number(m) * 60 + Number(s)
      : null;
  }
  const seconds = command.match(/\b(\d+(?:\.\d+)?) *(?:s|seconds?|secs?)\b/);
  const minutes = command.match(/\b(\d+) *(?:minutes?|mins?)\b/);
  if (seconds || minutes)
    return Number(minutes?.[1] || 0) * 60 + Number(seconds?.[1] || 0);
  return null;
}

export function directReplay(question, cues, current = 0) {
  if (cues.error) return miss(cues.error);
  if (!cues.primary) return miss("Load a recorded replay first.");
  if (/-\s*\d+/.test(question))
    return miss("Choose a positive replay time or lap number.");
  const text = numberWords(normalize(question)).replace(/\b(\d+)s\b/g, "$1 s");
  const parsed = resolve(text, cues);
  if (parsed.error) return parsed;
  const { codes, command } = parsed;
  const code = codes[0] || cues.primary;
  if (
    /\b(?:brakes?|braking|braked|speed)\b/.test(command) &&
    /\d/.test(command)
  )
    return miss("Ask for one speed or braking cue within the loaded window.");
  const lap = command.match(/\b(?:lap ?|l)(\d+)\b/);
  const number = lap && Number(lap[1]);
  if (
    /\b20\d\d\b/.test(command) &&
    !/20\d\d *(?:s|seconds?|secs?)\b/.test(command)
  )
    return miss("Only the loaded session can be directed.");
  if (
    lap &&
    /\b(?:gain|gained|lost|lose|loss|moment|lead|pit|highlight)\b/.test(command)
  )
    return miss("Use a lap number or a recorded comparison separately.");
  let action;
  if (/\b(?:moment|highlight|pit|lead)\b/.test(command)) {
    action = moment(cues, codes, command);
  } else if (/\b(?:gain|gained|lost|lose|loss)\b/.test(command)) {
    action = gain(cues, codes, command);
  } else if (/\b(?:speed|braking|brakes?|braked)\b/.test(command)) {
    if (codes.length > 1 || lap || /\bsector\b/.test(command))
      return miss(
        "Choose one driver and ask for a reading in the loaded replay.",
      );
    action = channel(cues, code, command, current);
  } else if (lap || /\b(?:sector|s\d+|lap)\b/.test(command)) {
    action = timed(cues, codes, command, number);
  } else {
    const time = clock(command);
    if (!finite(time))
      return miss(
        "Try a braking point, a sector, or a replay time like 1:04.2.",
      );
    action = {
      time,
      code,
      rival: codes[1],
      label: "Replay clock",
      text: code + " at " + stamp(time) + ".",
      camera: "follow",
    };
  }
  if (action.error) return action;
  if (!finite(action.time) || action.time < 0 || action.time > cues.end)
    return miss("That time is outside this recording.");
  if (/\bon ?board\b/.test(command)) action.camera = "onboard";
  else if (/\btrackside\b/.test(command)) action.camera = "trackside";
  else if (/\b(?:chase|follow)\b/.test(command)) action.camera = "follow";
  else if (/\bmap\b/.test(command)) action.camera = "map";
  else if (/\bsplit\b/.test(command)) {
    action.rival ||= action.code === cues.primary ? cues.against : cues.primary;
    if (!action.rival) return miss("Choose two drivers for a split view.");
    action.camera = "split";
  }
  return action;
}
