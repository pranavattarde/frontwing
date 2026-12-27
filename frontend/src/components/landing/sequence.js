// Chapter centres are integral scroll positions. The camera moves throughout
// the reading interval and the copy changes only during the handoff.
export const stations = [
  "Start",
  "Briefing",
  "Ghost Battle",
  "Strategy",
  "Engineer",
  "Paddock",
];
export const finish = stations.length - 1;
export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const mix = (a, b, t) => a + (b - a) * t;
export function ramp(t, start = 0, end = 1) {
  const u = clamp((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}

export function chapterAt(t) {
  return clamp(Math.round(t), 0, finish);
}

// yaw, elevation, camera bank, centre x/y, max width/height in the stage.
// The narrow composition sets the model above the text and keeps it within
// reach on phones. The view presets are also used for the image fallback.
const cameras = [
  [-0.53, 0.236, -0.05, 0.5, 0.55, 0.72, 0.565],
  [-0.22, 1.37, 0.58, 0.712, 0.49, 0.5, 0.71],
  [-0.76, 0.56, -0.095, 0.316, 0.515, 0.56, 0.76],
  [-1.03, 0.5, 0.12, 0.704, 0.5, 0.546, 0.73],
  [1.31, 0.14, -0.08, 0.304, 0.49, 0.49, 0.57],
  [2.76, 0.2, 0.022, 0.705, 0.51, 0.55, 0.61],
];
const narrow = [
  [0.5, 0.465, 0.945, 0.36],
  [0.5, 0.23, 0.84, 0.375],
  [0.5, 0.215, 0.9, 0.38],
  [0.5, 0.22, 0.89, 0.385],
  [0.5, 0.22, 0.8, 0.36],
  [0.5, 0.218, 0.92, 0.36],
];
export function shotAt(position, mobile = false, start = 1) {
  const p = clamp(position, 0, finish),
    i = Math.min(Math.floor(p), finish - 1),
    f = p - i;
  const k = mix(f, ramp(f), 0.78);
  const axis = (index) => mix(cameras[i][index], cameras[i + 1][index], k);
  // Keep the car beside the copy until the outgoing text begins to fade.
  // Its orientation and wheels still track the first part of each scroll.
  const frame = mix(f, ramp(f, 0.155, 0.845), 0.94);
  const area = (index) =>
    mobile
      ? mix(narrow[i][index], narrow[i + 1][index], frame)
      : mix(cameras[i][index + 3], cameras[i + 1][index + 3], frame);
  const launch = (1 - start) * (1 - ramp(p, 0, 0.48));
  const portrait = mobile ? 1 - ramp(p, 0, 0.9) : 0;
  const ghost = ramp(p, 1.31, 1.92) * (1 - ramp(p, 2.1, 2.68));
  const exploded = ramp(p, 2.25, 2.93) * (1 - ramp(p, 4.04, 4.92));
  const cockpit = ramp(p, 3.42, 3.86) * (1 - ramp(p, 4.16, 4.65));
  return {
    yaw:
      axis(0) -
      launch * 1.04 -
      portrait * 0.27 +
      Math.sin(f * Math.PI * 2) * 0.066,
    pitch: axis(1) - launch * 0.115 + portrait * 0.105,
    bank: axis(2),
    x: area(0),
    y: area(1),
    w: area(2),
    h: area(3),
    ghost,
    exploded,
    cockpit,
    lift: ramp(p, 3.04, 3.72) * (1 - ramp(p, 4.38, 4.94)),
    roll: p * 15.2 - launch * 6,
  };
}
export function storyPoint(scrollTop, start, extent) {
  return extent > 0 ? clamp((scrollTop - start) / extent) * finish : 0;
}

// Rest on a readable composition if the visitor pauses during a cut.
// This only moves the camera, never the scroll position or focus.
export function restingPoint(position) {
  const center = chapterAt(position);
  return center + clamp(position - center, -0.135, 0.135);
}
