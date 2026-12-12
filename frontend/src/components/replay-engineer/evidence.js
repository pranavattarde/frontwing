import { sampleAtTime } from "../ghost-battle/replayMath.js";

const finite = Number.isFinite;
const stream = (driver) =>
  driver.car_samples?.length ? driver.car_samples : driver.telemetry || [];
const offset = (driver) => driver.start_offset_s || 0;
const format = (value, places = 0) => value.toFixed(places);

export function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  return (
    [
      Math.floor(ms / 60000),
      String(Math.floor(ms / 1000) % 60).padStart(2, "0"),
    ].join(":") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}

// An absent channel is not a zero reading. Refuse to infer what happened
// during gaps longer than the archived position channel's tolerance.
function currentRecord(driver, current) {
  const rows = stream(driver);
  const local = current - offset(driver);
  const reading = sampleAtTime(rows, local);
  if (!reading?.measured) return null;
  const next = rows.findIndex((row) => row.t >= local);
  if (next > 0 && rows[next].t !== local && rows[next].t - rows[next - 1].t > 3)
    return null;
  return reading;
}

function snapshot(driver, current) {
  const value = currentRecord(driver, current);
  if (!value) return driver.code + " has no usable reading here.";
  const parts = [
    finite(value.s) && format(value.s) + " km/h",
    finite(value.th) && format(value.th) + "% throttle",
    value.br != null && (value.br ? "braking" : "off the brake"),
    finite(value.g) && "gear " + value.g,
    finite(value.rpm) && format(value.rpm) + " rpm",
    !driver.segment && finite(value.d) && format(value.d) + " m",
  ].filter(Boolean);
  return (
    driver.code +
    (parts.length
      ? " · " + parts.join(" · ") + "."
      : " has no car channels here.")
  );
}

function brakes(driver, current) {
  const rows = stream(driver);
  const starts = rows.filter(
    (p, i) =>
      i > 0 &&
      p.br &&
      rows[i - 1].br != null &&
      !rows[i - 1].br &&
      p.t - rows[i - 1].t <= 3,
  );
  const closest = starts.sort(
    (a, b) =>
      Math.abs(a.t + offset(driver) - current) -
      Math.abs(b.t + offset(driver) - current),
  )[0];
  if (!closest)
    return {
      text: driver.code + " has no brake onset in this loaded section.",
    };
  const start = rows.indexOf(closest);
  let end = start;
  while (
    end + 1 < rows.length &&
    rows[end].br &&
    rows[end + 1].br != null &&
    rows[end + 1].t - rows[end].t <= 3
  )
    end++;
  const last = rows[end];
  const time = closest.t + offset(driver);
  const startSpeed = finite(closest.s)
    ? " at " + format(closest.s) + " km/h"
    : "";
  const drop =
    finite(closest.s) && finite(last.s)
      ? " from " + format(closest.s) + " to " + format(last.s) + " km/h"
      : "";
  const sentence = last.br
    ? "The release was not captured."
    : "Braking lasted about " +
      format(last.t - closest.t, 2) +
      " s" +
      drop +
      ".";
  return {
    text:
      driver.code +
      " first shows braking at " +
      stamp(time) +
      startSpeed +
      ". " +
      sentence,
    time,
    label: driver.code + " brake onset",
  };
}

function split(driver, index) {
  const time = parseFloat(driver["sector_" + index]);
  return finite(time) && time > 0 ? time : null;
}

function sectors(a, b) {
  if (a.segment || b.segment)
    return [
      {
        text: "A rolling race window may contain partial laps. Use fastest laps to compare complete sectors.",
      },
    ];
  const pairs = [1, 2, 3]
    .map((n) => ({ n, x: split(a, n), y: split(b, n) }))
    .filter((p) => p.x && p.y);
  if (!pairs.length)
    return [{ text: "No matching sector times were recorded for this pair." }];
  pairs.sort((p, q) => Math.abs(q.x - q.y) - Math.abs(p.x - p.y));
  const { x, y, n } = pairs[0];
  const fastest = x < y ? a : b;
  const start = [1, 2].slice(0, n - 1).map((i) => split(fastest, i));
  return [
    {
      text:
        "Largest measured split difference in S" +
        n +
        ". " +
        (x === y
          ? "Both drivers set identical splits."
          : fastest.code +
            " was " +
            format(Math.abs(x - y), 3) +
            " s quicker.") +
        " " +
        pairs.length +
        " of 3 sectors available.",
      ...(start.every(finite)
        ? {
            time: offset(fastest) + start.reduce((s, t) => s + t, 0),
            label: "S" + n + " entry",
          }
        : {}),
    },
    ...pairs
      .sort((p, q) => p.n - q.n)
      .map((p) => ({
        text:
          "S" +
          p.n +
          " · " +
          a.code +
          " " +
          format(p.x, 3) +
          " s · " +
          b.code +
          " " +
          format(p.y, 3) +
          " s",
      })),
  ];
}

function crossing(driver, metres) {
  const rows = stream(driver);
  const i = rows.findIndex((p) => finite(p.d) && p.d >= metres);
  if (i < 0) return null;
  const r = rows[i],
    l = rows[i - 1];
  if (r.d === metres) return r.t;
  if (!l || !finite(l.d) || l.d >= r.d || r.t - l.t > 3 || r.t <= l.t)
    return null;
  return l.t + ((r.t - l.t) * (metres - l.d)) / (r.d - l.d);
}

function pace(a, b, current) {
  if (a.segment || b.segment)
    return [
      {
        text: "A rolling race clock may include different laps. Compare matching distances in fastest laps or use the lap picker.",
      },
    ];
  const end = currentRecord(a, current)?.d;
  const start = end - 200;
  const times = [
    crossing(a, start),
    crossing(a, end),
    crossing(b, start),
    crossing(b, end),
  ];
  if (!finite(end) || start < 0 || !times.every(finite))
    return [
      {
        text: "Seek further into the lap. Both drivers need a measured 200 m interval ending at the reference car’s current distance.",
      },
    ];
  const [a0, a1, b0, b1] = times;
  const delta = a1 - a0 - (b1 - b0);
  return [
    {
      text:
        "Across " +
        format(start) +
        " to " +
        format(end) +
        " m, " +
        (Math.abs(delta) < 0.0005
          ? "the times were level."
          : (delta < 0 ? a : b).code +
            " gained " +
            format(Math.abs(delta), 3) +
            " s.") +
        " Distances come from the recorded speed traces.",
    },
    {
      text: a.code + " · " + format(a1 - a0, 3) + " s",
      time: a0 + offset(a),
      label: a.code + " interval start",
    },
    {
      text: b.code + " · " + format(b1 - b0, 3) + " s",
      time: b0 + offset(b),
      label: b.code + " interval start",
    },
  ];
}

export function explain(kind, a, b, current) {
  if (kind === "braking") return [brakes(a, current), brakes(b, current)];
  if (kind === "sectors") return sectors(a, b);
  if (kind === "pace") return pace(a, b, current);
  return [a, b].map((driver) => ({ text: snapshot(driver, current) }));
}

export function engineerRequest(data, a, b, current, question, notes) {
  const driverId = (d) => d.driver_id || d.code;
  const pair = [a, b];
  const replay = pair.map((driver) => ({
    code: driver.code,
    lap: driver.lap_number ?? null,
    source: driver.source || null,
  }));
  const label = pair
    .map((d) =>
      [d.name || d.code, d.lap_number ? "lap " + d.lap_number : null]
        .filter(Boolean)
        .join(", "),
    )
    .join(" vs ");
  const facts = notes.map((row) => row.text).join(" ");
  const title = [data.year, data.grand_prix].filter(Boolean).join(" ");
  const prompt =
    title +
    ". " +
    label +
    ". " +
    question.trim() +
    "\nReplay " +
    stamp(current) +
    ". " +
    (a.segment ? "Loaded race window. " : "Independent lap clocks. ") +
    facts +
    " Explain what the available data supports. Flag anything unverified.";
  return {
    prompt,
    context: {
      session_id: data.session_id,
      season: data.year,
      grand_prix: data.grand_prix,
      driver_id: driverId(a),
      drivers: pair.map(driverId),
      replay,
      replay_time_s: Number(current.toFixed(3)),
    },
  };
}
