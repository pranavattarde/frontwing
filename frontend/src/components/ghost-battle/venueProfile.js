// Scenic motifs only. The recorded centreline, road widths and race clock
// remain the source of truth. Fractional lap anchors are art direction, not
// GPS positions. Prefer a specific venue to a country or series event name.
const profiles = [
  ["madrid", /madrid|madring|ifema/, "town", "#cd5c41", ["wing", 0.06]],
  [
    "barcelona",
    /barcelona|catalunya|montmelo/,
    "ochre",
    "#b23737",
    ["stadium", 0.92],
  ],
  ["imola", /imola|emilia romagna/, "grove", "#c44630", ["village", 0.46]],
  ["mugello", /tuscan|mugello/, "ochre", "#c44630", ["village", 0.66]],
  [
    "spielberg",
    /austria|styrian|spielberg|red bull ring/,
    "alpine",
    "#c8433a",
    ["wing", 0.05],
  ],
  ["monza", /italian|italy|monza/, "grove", "#c12826", ["stadium", 0.97]],
  [
    "silverstone",
    /silverstone|british|great britain|70th anniversary/,
    "park",
    "#a01f2d",
    ["wing", 0.03],
    ["wheel", 0.88],
  ],
  [
    "spa",
    /\bspa\b|francorchamps|belgi/,
    "alpine",
    "#c64633",
    ["village", 0.12],
  ],
  ["nurburgring", /nurburgring|eifel/, "alpine", "#821f25", ["fortress", 0.61]],
  ["hockenheim", /german|hockenheim/, "grove", "#3067a2", ["stadium", 0.87]],
  [
    "hungaroring",
    /hungar|budapest|mogyorod/,
    "grove",
    "#326a91",
    ["village", 0.55],
  ],
  ["istanbul", /turk|istanbul/, "ochre", "#af3723", ["wing", 0.95]],
  [
    "portimao",
    /portimao|portug|algarve/,
    "ochre",
    "#b33c31",
    ["village", 0.45],
  ],
  [
    "ricard",
    /paul ricard|le castellet|french|france/,
    "ochre",
    "#296993",
    ["wing", 0.07],
  ],
  [
    "zandvoort",
    /zandvoort|dutch|netherlands/,
    "dunes",
    "#da682c",
    ["wind", 0.42],
    ["wheel", 0.87],
  ],
  [
    "monaco",
    /monaco|monte carlo/,
    "riviera",
    "#ce4338",
    ["harbour", 0.68],
    ["harbour", 0.8],
    ["village", 0.22],
  ],
  [
    "baku",
    /baku|azerbaijan/,
    "town",
    "#99714d",
    ["fortress", 0.35],
    ["spires", 0.85],
  ],
  ["sochi", /sochi|russia/, "town", "#5093b9", ["stadium", 0.2]],
  ["bahrain", /bahrain|sakhir/, "desert", "#c34239", ["tiers", 0.04]],
  [
    "jeddah",
    /jeddah|saudi/,
    "coast",
    "#30a897",
    ["harbour", 0.23],
    ["spires", 0.57],
  ],
  [
    "yas",
    /yas marina|abu dhabi/,
    "coast",
    "#36b2c5",
    ["harbour", 0.64],
    ["lattice", 0.77],
  ],
  [
    "lusail",
    /lusail|losail|qatar/,
    "desert",
    "#a64062",
    ["stadium", 0.07],
    ["spires", 0.81],
  ],
  [
    "melbourne",
    /australia|melbourne|albert park/,
    "park",
    "#358298",
    ["harbour", 0.44],
    ["skyline", 0.2],
  ],
  [
    "shanghai",
    /china|chinese|shanghai/,
    "town",
    "#b94539",
    ["wing", 0.03],
    ["spires", 0.67],
  ],
  ["suzuka", /suzuka|japan/, "grove", "#df4339", ["wheel", 0.055]],
  [
    "singapore",
    /singapore|marina bay/,
    "city",
    "#cd8951",
    ["skypark", 0.12],
    ["wheel", 0.92],
  ],
  ["las vegas", /vegas/, "city", "#c59257", ["sphere", 0.3], ["wheel", 0.44]],
  ["miami", /miami/, "coast", "#29b6b0", ["stadium", 0.97], ["harbour", 0.31]],
  [
    "austin",
    /austin|texas|cota|united states|circuit of the americas/,
    "ochre",
    "#d7332e",
    ["tower", 0.72],
  ],
  [
    "montreal",
    /montreal|canad|villeneuve/,
    "park",
    "#cf403b",
    ["sphere", 0.26],
    ["skyline", 0.83],
  ],
  ["mexico", /mexic|rodriguez/, "town", "#246d55", ["stadium", 0.9]],
  [
    "interlagos",
    /paulo|interlagos|brazil|brasil|carlos pace/,
    "town",
    "#c6a33a",
    ["skyline", 0.12],
  ],
  ["neutral", /(?:)/, "park", "#9c3c33"],
];
const normalize = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");

export function venueProfile(track, sessionId) {
  const event = normalize(sessionId);
  const circuit = normalize([track.name, track.key].join(" "));
  const find = (source) => profiles.find(([, pattern]) => pattern.test(source));
  let result = find(circuit);
  if (result[0] === "neutral") result = find(event);
  if (result[0] === "neutral" && /spanish|spain/.test(circuit + " " + event)) {
    const year = Number((event + " " + circuit).match(/\b20\d\d\b/)?.[0]);
    if (year) result = find(year >= 2026 ? "madrid" : "barcelona");
  }
  const [id, , land, accent, ...features] = result;
  return { id, land, accent, features };
}

export function venueRandom(seed) {
  let n = 17;
  for (const c of seed) n = Math.imul(n, 31) + c.charCodeAt(0);
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Bounding discs include the full outer radius of the architecture. Check
// every nearby segment, including the opposite end of a hairpin. A nearest
// road lookup alone can miss a return leg outside the 40 m wheel index.
const radius = {
  wheel: 34,
  harbour: 46,
  wind: 34,
  wing: 47,
  skypark: 49,
  spires: 41,
  tiers: 19,
  sphere: 37,
  tower: 21,
  stadium: 50,
  village: 32,
  fortress: 38,
  lattice: 42,
  skyline: 38,
  building: 19,
  hill: 58,
  trees: 19,
};

export function venueSites(track, profile) {
  const { route, scale, length, extent } = track;
  const metres = length / scale;
  if (route.length < 2 || !Number.isFinite(metres) || metres < 150) return [];
  const segments = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i],
      dx = b.x - a.x,
      dz = b.z - a.z;
    const width = Math.max(a.left, a.right, b.left, b.right) + 32 * scale;
    segments.push({
      a,
      dx,
      dz,
      d2: dx * dx + dz * dz || 1,
      width,
      left: Math.min(a.x, b.x) - width,
      right: Math.max(a.x, b.x) + width,
      near: Math.min(a.z, b.z) - width,
      far: Math.max(a.z, b.z) + width,
    });
  }
  const sites = [];
  function clear(x, z, r) {
    for (const other of sites)
      if ((x - other.x) ** 2 + (z - other.z) ** 2 < (r + other.r) ** 2)
        return false;
    for (const s of segments) {
      if (x + r < s.left || x - r > s.right || z + r < s.near || z - r > s.far)
        continue;
      const px = x - s.a.x,
        pz = z - s.a.z;
      const t = Math.min(1, Math.max(0, (px * s.dx + pz * s.dz) / s.d2));
      if ((px - t * s.dx) ** 2 + (pz - t * s.dz) ** 2 < (s.width + r) ** 2)
        return false;
    }
    return true;
  }
  const random = venueRandom(profile.id);
  function place(kind, fraction, side, extra = 0) {
    let lo = 0,
      hi = route.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (route[mid].offset < length * fraction) lo = mid;
      else hi = mid;
    }
    const p = route[lo];
    const r = radius[kind] * scale;
    const distance =
      (r + Math.max(p.left, p.right) + (36 + extra) * scale) * side;
    const x = p.x + p.nx * distance,
      z = p.z + p.nz * distance;
    if (!clear(x, z, r)) return false;
    sites.push({
      kind,
      x,
      z,
      r,
      y: p.y,
      nx: p.nx * side,
      nz: p.nz * side,
      floor: (extent.min.y - p.y) / scale - 0.85,
    });
    return true;
  }
  for (const [kind, f] of profile.features) {
    for (const delta of [
      0, 0.018, -0.018, 0.045, -0.045, 0.09, -0.09, 0.18, -0.18,
    ]) {
      const u = (f + delta + 1) % 1;
      if (place(kind, u, -1, 16) || place(kind, u, 1, 16)) break;
    }
  }
  const urban = ["city", "town", "riviera", "coast"].includes(profile.land);
  const bare = ["desert", "dunes"].includes(profile.land);
  const count = Math.min(84, Math.ceil(metres / 85));
  for (let i = 0; i < count; i++) {
    for (const side of [-1, 1]) {
      const f = (i + random() * 0.72) / count;
      const kind =
        urban && random() < 0.76
          ? "building"
          : bare || (!urban && random() < 0.52)
            ? "hill"
            : "trees";
      place(kind, f, side, random() * (kind === "hill" ? 86 : 44));
    }
  }
  return sites;
}
