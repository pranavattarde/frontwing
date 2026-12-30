import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
} from "three";

// Metres in the studio car's frame, facing -X. The seat narrows to x=-.51
// at shoulder height. Roll the chin forward and taper the rear into the pad.
// Each ring gives height, half depth, half width and forward displacement.
const shell = [
  [0.612, 0.082, 0.075, 0],
  [0.64, 0.121, 0.102, 0.017],
  [0.65, 0.144, 0.111, 0.027],
  [0.66, 0.149, 0.115, 0.028],
  [0.696, 0.152, 0.122, 0.024],
  [0.708, 0.15, 0.125, 0.02],
  [0.737, 0.149, 0.128, 0.01],
  [0.745, 0.15, 0.131, 0.009],
  [0.766, 0.15, 0.132, 0.006],
  [0.793, 0.148, 0.131, 0.004],
  [0.805, 0.146, 0.13, 0.003],
  [0.817, 0.144, 0.129, 0.003],
  [0.83, 0.143, 0.127, 0.002],
  [0.842, 0.14, 0.124, 0],
  [0.872, 0.129, 0.116, 0],
  [0.9, 0.106, 0.096, 0],
  [0.922, 0.076, 0.07, 0],
  [0.934, 0.04, 0.037, 0],
  [0.938, 0, 0, 0],
];

const enamel = new Color("#fff8e7");
const graphite = new Color("#111620");
const visor = new Color("#0a1725");
const horizon = new Color("#274259");
const trim = new Color("#b3bdc8");

export function replayHelmet(driver) {
  const code = driver.driver_code || driver.code || "";
  const seed = Array.from(code).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    Number(driver.number ?? driver.driver_number) || 0,
  );
  const tint = driver.team_color?.replace(/^#/, "");
  const team = new Color(/^[a-f\d]{6}$/i.test(tint) ? "#" + tint : "#566a84");
  const accent = new Color().setHSL((seed % 37) / 37, 0.88, 0.49);
  const paint = seed % 2 ? enamel : accent;
  const stripe = seed % 2 ? accent : enamel;
  const steps = 32;
  const coords = [],
    colours = [],
    indices = [];

  // Shape the lower visor seal around the cheeks and sweep each driver's
  // contrasting band up the temples. At the crown two stripes frame a spine.
  function ring(row, i) {
    const theta = (2 * Math.PI * i) / steps;
    const [y, depth, width, chin] = shell[row];
    let rise = 0;
    if (row === 6 || row === 7) rise = 0.014 * Math.sin(theta) ** 2;
    if (row >= 12 && row <= 14)
      rise = 0.008 * Math.cos(theta * (2 + (seed % 3)));
    coords.push(
      -0.66 - chin - depth * Math.cos(theta),
      y + rise,
      width * Math.sin(theta),
    );
  }

  function finish(row, i) {
    const arc = Math.min(i, steps - 1 - i);
    if (row < 3) return graphite;
    if (row === 4) return arc < 2 ? graphite : team;
    if (arc < 7 && row >= 6 && row <= 10) {
      if (row === 6 || row === 10) return graphite;
      return row === 9 ? horizon : visor;
    }
    if (arc === 7 && row === 8) return trim;
    if (row === 11) return team;
    if (row === 12) return stripe;
    if (row >= 13) {
      const width = Math.min(arc, 15 - arc);
      if (width === 0) return team;
      if (width === 1) return stripe;
      if (width === 2) return graphite;
    }
    return paint;
  }

  // Construct shared normals before splitting colour boundaries. The seal,
  // mirrored visor, crown and chin bar all render in one draw without decals.
  for (let row = 0; row < shell.length; row++) {
    for (let i = 0; i < steps; i++) {
      ring(row, i);
      if (row === shell.length - 1) continue;
      const a = row * steps + i,
        b = row * steps + ((i + 1) % steps);
      const color = finish(row, i);
      indices.push(a, b, a + steps);
      for (let k = 0; k < 3; k++) colours.push(color.r, color.g, color.b);
      if (row < shell.length - 2) {
        indices.push(a + steps, b, b + steps);
        for (let k = 0; k < 3; k++) colours.push(color.r, color.g, color.b);
      }
    }
  }
  const shellMesh = new BufferGeometry();
  shellMesh.setAttribute("position", new Float32BufferAttribute(coords, 3));
  shellMesh.setIndex(indices);
  shellMesh.computeVertexNormals();
  const geometry = shellMesh.toNonIndexed();
  shellMesh.dispose();
  geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  const helmet = new Mesh(
    geometry,
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.23,
      metalness: 0.31,
    }),
  );
  helmet.name = "Helmet " + code;
  return helmet;
}
