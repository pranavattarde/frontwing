import archive from "./archivedWeather.js";

function observedRange(pair) {
  return Array.isArray(pair) && pair.length === 2 &&
    pair.every(Number.isFinite) && pair[0] <= pair[1] ? pair : null;
}

function observation(value) {
  if (!Number.isSafeInteger(value?.samples) || value.samples < 1) return null;
  const air = observedRange(value.air);
  const track = observedRange(value.track);
  const rain = typeof value.rain === "boolean" ? value.rain : null;
  return air || track || rain !== null ? { samples: value.samples, rain, air, track } : null;
}

// Every field in one reading belongs to the same publication. Mixing a corrected
// live summary with an older archive could reintroduce a superseded observation.
export function sessionWeather(sessionId, published) {
  if (!sessionId) return null;
  return observation(published) ??
    (Object.hasOwn(archive, sessionId) ? observation(archive[sessionId]) : null);
}

function temperature([low, high]) {
  return (low === high ? String(low) : low + "–" + high) + "°C";
}

export function weatherLabel(weather) {
  if (!weather) return null;
  const labels = ["Session"];
  if (weather.air) labels.push("Air " + temperature(weather.air));
  if (weather.track) labels.push("Track " + temperature(weather.track));
  if (weather.rain === true) labels.push("Rain recorded");
  if (weather.rain === false) labels.push("No rain recorded");
  return labels.join(" · ");
}
