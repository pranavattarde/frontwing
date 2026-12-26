// Circuit diagrams are venue references, never lap or sector measurements.
// Limit each one to the layout represented by its recorded lap.
const layouts = [
  [/austin|united states|circuit of the americas/i, 2018, "austin-1"],
  [/sakhir grand prix/i, 2020, "bahrain-3", "Bahrain outer circuit", 2020],
  [/hockenheim|german grand prix/i, 2018, "hockenheimring-4", null, 2019],
  [/imola|emilia romagna|enzo e dino/i, 2020, "imola-3", "Imola"],
  [/istanbul|turkish grand prix/i, 2020, "istanbul-1", null, 2021],
  [/jeddah|saudi arabian/i, 2021, "jeddah-1"],
  [/las vegas/i, 2023, "las-vegas-1"],
  [/singapore|marina bay/i, 2018, "marina-bay-3", null, 2022],
  [/singapore|marina bay/i, 2023, "marina-bay-4"],
  [/melbourne|australian|albert park/i, 2018, "melbourne-1", null, 2019],
  [/melbourne|australian|albert park/i, 2022, "melbourne-2"],
  [/mexic|hermanos rodr/i, 2018, "mexico-city-3"],
  [/tuscan|mugello/i, 2020, "mugello-1", "Mugello", 2020],
  [/eifel|n[uü]rburg/i, 2020, "nurburgring-4", null, 2020],
  [
    /paul ricard|le castellet|french grand prix/i,
    2018,
    "paul-ricard-3",
    null,
    2022,
  ],
  [
    /portim[aã]o|algarve|portuguese grand prix/i,
    2020,
    "portimao-1",
    null,
    2021,
  ],
  [/sochi|russian grand prix/i, 2018, "sochi-1", null, 2021],
  [/suzuka|japanese grand prix/i, 2018, "suzuka-2"],
  [/barcelona|catalunya|montmel[oó]/i, 2018, "catalunya-4", null, 2020],
  [/barcelona|catalunya|montmel[oó]/i, 2021, "catalunya-5", null, 2022],
  [/yas marina|abu dhabi/i, 2018, "yas-marina-1", null, 2020],
  [/yas marina|abu dhabi/i, 2021, "AbuDhabi", "Yas Marina Circuit"],
  [
    /barcelona|catalunya|montmel[oó]/i,
    2023,
    "Spanish",
    "Circuit de Barcelona-Catalunya",
  ],
  [/madring|madrid/i, 2026, "madrid"],
  [/monza|italian grand prix/i, 2018, "monza"],
  [/zandvoort|dutch grand prix/i, 2021, "zandvoort"],
  [/silverstone|british grand prix|70th anniversary/i, 2018, "silverstone"],
  [/monaco|monte carlo/i, 2018, "Monaco", "Circuit de Monaco"],
  [
    /canadian|gilles villeneuve|montr[eé]al/i,
    2018,
    "Canadian",
    "Circuit Gilles Villeneuve",
  ],
  [
    /red bull ring|austrian|styrian|spielberg/i,
    2018,
    "Austrian",
    "Red Bull Ring",
  ],
  [/hungar|budapest/i, 2018, "Hungarian", "Hungaroring"],
  [
    /belgian|francorchamps|\bspa\b/i,
    2018,
    "Belgian",
    "Circuit de Spa-Francorchamps",
  ],
  [
    /s[aã]o paulo|brazilian|interlagos|jos[eé] carlos pace/i,
    2018,
    "Brazilian",
    "Interlagos",
  ],
  [/qatar|l[ou]sail/i, 2021, "Qatar", "Lusail International Circuit"],
  [/bahrain|sakhir/i, 2018, "Bahrain", "Bahrain International Circuit"],
  [/chinese|shanghai/i, 2018, "Chinese", "Shanghai International Circuit"],
  [/miami/i, 2022, "Miami", "Miami International Autodrome"],
  [/baku|azerbaijan/i, 2018, "Baku", "Baku City Circuit"],
];

// Both sources are closed polylines. Rotate and uniformly fit their long axis
// to a common landscape frame, retaining the first sample for the line marker.
export function frame(trackPath) {
  const coordinates = trackPath.match(/-?[\d.]+/g).map(Number);
  const points = [];
  for (let i = 0; i < coordinates.length; i += 2)
    points.push([coordinates[i], coordinates[i + 1]]);
  const meanX = points.reduce((s, p) => s + p[0], 0) / points.length;
  const meanY = points.reduce((s, p) => s + p[1], 0) / points.length;
  let cross = 0,
    diff = 0;
  for (const [x, y] of points) {
    cross += 2 * (x - meanX) * (y - meanY);
    diff += (x - meanX) ** 2 - (y - meanY) ** 2;
  }
  const angle = Math.atan2(cross, diff) / 2;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const xs = points.map(([x, y]) => x * c + y * s);
  const ys = points.map(([x, y]) => y * c - x * s);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const scale = Math.min(354 / width, 166 / height);
  const tx = 220 - (Math.min(...xs) + width / 2) * scale;
  const ty = 104 - (Math.min(...ys) + height / 2) * scale;
  const pathPoints = xs.map((x, i) => [
    +(tx + x * scale).toFixed(1),
    +(ty + ys[i] * scale).toFixed(1),
  ]);
  const [x, y] = pathPoints[0];
  const [nx, ny] = pathPoints.find(([a, b]) => Math.hypot(a - x, b - y) > 4);
  return {
    path: "M" + pathPoints.join(" ") + "Z",
    viewBox: "0 0 440 208",
    start: { x, y, angle: (Math.atan2(ny - y, nx - x) * 180) / Math.PI },
  };
}

export function resolveLayout(venue, name, year) {
  const season = Number(year);
  const match = (value) =>
    value &&
    layouts.find(
      ([re, from, , , through = Infinity]) =>
        season >= from && season <= through && re.test(value),
    );
  // The two 2020 events at Sakhir used different layouts at one venue.
  let row = /sakhir grand prix/i.test(name)
    ? match(name)
    : match(venue) || match(name);
  if (!row && /spanish grand prix/i.test(name)) {
    if (+year === 2026) row = match("Madrid");
    else if (+year <= 2025) row = match("Barcelona");
  }
  if (!row) return null;
  return { key: row[2], label: row[3] };
}
