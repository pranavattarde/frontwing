import { tyres } from "./model.js";

export function planLink(sessionId, plan) {
  const query = new URLSearchParams({ plan: "1" });
  for (const [key, value] of Object.entries(plan))
    if (value != null) query.set(key, String(value));
  return (
    "/strategy/" + encodeURIComponent(sessionId) + "?" + query + "#scenario-lab"
  );
}

export function readPlan(search, drivers) {
  const p = new URLSearchParams(search);
  if (p.get("plan") !== "1") return null;
  const driver = drivers.find((d) => d.code === p.get("driver"));
  if (!driver) return null;
  const n = (key, min, max, step = 1) => {
    const raw = p.get(key);
    const value = Number(raw);
    return raw?.trim() &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      Math.abs(value / step - Math.round(value / step)) < 1e-8
      ? value
      : undefined;
  };
  const option = (key, values) =>
    values.includes(p.get(key)) ? p.get(key) : undefined;
  const last = driver.last_lap;
  const plan = {
    driver: driver.code,
    pit: n("pit", 1, last - 1),
    alt: n("alt", 1, last - 1),
    target: option("target", Object.keys(tyres)),
    altTyre: option("altTyre", Object.keys(tyres)),
    weather: option("weather", ["dry", "damp", "wet"]),
    rain: n("rain", 1, last),
    neutral: option("neutral", ["none", "sc", "vsc"]),
    neutralLap: n("neutralLap", 1, last),
    gap: n("gap", 0, 12, 0.1),
    wearScale: n("wearScale", 50, 175, 5),
  };
  if (p.has("loss")) plan.loss = n("loss", 8, 48, 0.5);
  return Object.values(plan).includes(undefined) ? null : plan;
}
