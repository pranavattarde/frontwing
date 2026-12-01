import * as THREE from "three";

// Each row describes height, half-width, depth and forward displacement.
// The visor and paint follow the same shell surface, including the chin projection.
const helmet = [
  [0.69, 0.2, 0.24, 0.05],
  [0.73, 0.286, 0.33, 0.065],
  [0.81, 0.334, 0.372, 0.05],
  [0.9, 0.354, 0.372, 0.018],
  [1, 0.369, 0.365, 0.001],
  [1.1, 0.367, 0.365, -0.013],
  [1.2, 0.354, 0.35, -0.021],
  [1.3, 0.31, 0.314, -0.022],
  [1.38, 0.225, 0.24, -0.018],
  [1.426, 0.119, 0.133, -0.015],
  [1.443, 0.006, 0.008, -0.014],
];
const kit = [
  [0.0, 0.42, 0.207, -0.015],
  [0.1, 0.488, 0.23, -0.02],
  [0.25, 0.522, 0.235, -0.025],
  [0.393, 0.488, 0.228, -0.022],
  [0.47, 0.34, 0.197, -0.018],
  [0.56, 0.196, 0.173, -0.008],
  [0.62, 0.159, 0.145, 0],
];
const schemes = {
  ANT: ["#cce27b", "#245789"],
  RUS: ["#537eb7", "#e9e7dc"],
  PIA: ["#daba42", "#365883"],
  NOR: ["#abc141", "#353941"],
  VER: ["#efe6cf", "#a94134"],
  HAD: ["#c67336", "#e2c275"],
  HAM: ["#dec83e", "#674762"],
  LEC: ["#c2373f", "#ede8dd"],
  LAW: ["#d1d2ca", "#ad413c"],
  LIN: ["#a35133", "#d5b463"],
  BOR: ["#c4b453", "#467752"],
  HUL: ["#749358", "#c8ceca"],
  BEA: ["#ae493c", "#3a465a"],
  OCO: ["#a63937", "#aeafb3"],
  GAS: ["#5e81ae", "#bc4e42"],
  COL: ["#6897b5", "#ede4cd"],
  ALB: ["#b28438", "#53698a"],
  SAI: ["#a33b34", "#d6a849"],
  BOT: ["#a4b7c8", "#384b6a"],
  PER: ["#cfb64c", "#658472"],
  ALO: ["#397399", "#cbb04d"],
  STR: ["#3b715e", "#b5bbad"],
  TSU: ["#b34133", "#e4ded2"],
};
function surface(rows, y, angle, extra = 0) {
  let j = 1;
  while (j < rows.length - 1 && y > rows[j][0]) j++;
  const a = rows[j - 1],
    b = rows[j],
    k = THREE.MathUtils.clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
  const lerp = (n) => THREE.MathUtils.lerp(a[n], b[n], k);
  return new THREE.Vector3(
    Math.sin(angle) * (lerp(1) + extra),
    y,
    Math.cos(angle) * (lerp(2) + extra) + lerp(3),
  );
}
function skin(
  rows,
  start,
  end,
  lower,
  upper,
  steps = 72,
  layers = 22,
  offset = 0,
) {
  const pts = [],
    uv = [],
    idx = [];
  for (let v = 0; v <= layers; v++)
    for (let u = 0; u <= steps; u++) {
      const ang = start + ((end - start) * u) / steps;
      const p = surface(
        rows,
        THREE.MathUtils.lerp(lower(ang), upper(ang), v / layers),
        ang,
        offset,
      );
      pts.push(p.x, p.y, p.z);
      uv.push(u / steps, v / layers);
      if (v && u) {
        const d = v * (steps + 1) + u,
          a = d - steps - 2;
        idx.push(a, a + 1, d, a, d, d - 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function labelMaterial(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 100;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#efece2";
  ctx.textAlign = "center";
  ctx.font = "italic 800 75px Arial";
  ctx.fillText(text, 128, 76, 242);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}
export function buildDriver(spec, code, number) {
  const model = new THREE.Group();
  const put = (geom, mat) => {
    const mesh = new THREE.Mesh(geom, mat);
    model.add(mesh);
    return mesh;
  };
  const paint = (color, roughness = 0.27, metalness = 0.33) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      side: THREE.DoubleSide,
    });
  const id =
    Array.from(code).reduce(
      (n, ch) => n * 31 + ch.charCodeAt(0),
      Number(number) || 0,
    ) >>> 0;
  const [color, secondary] = schemes[code] || [spec.accent, spec.detail];
  const shell = paint(color),
    stripe = paint(secondary),
    edge = paint("#c3c4bf", 0.32, 0.65);
  const rubber = paint("#1b2024", 0.67, 0.05),
    fabric = paint(spec.base, 0.78, 0.04),
    strap = paint("#30353a", 0.8, 0.06);
  const full = (rows, mat) =>
    put(
      skin(
        rows,
        -Math.PI,
        Math.PI,
        () => rows[0][0],
        () => rows.at(-1)[0],
      ),
      mat,
    );
  full(kit, fabric);
  full(helmet, shell);
  const neck = put(new THREE.CylinderGeometry(0.15, 0.135, 0.2, 24), rubber);
  neck.position.y = 0.65;
  const band = (
    rows,
    mat,
    lo,
    hi,
    off = 0.004,
    from = -Math.PI,
    to = Math.PI,
  ) => put(skin(rows, from, to, lo, hi, 64, 4, off), mat);
  const paintLine = (a) =>
    1.12 +
    0.16 * Math.cos(a * (1 + (id % 3)) + 0.45 * (id % 7)) +
    0.022 * Math.cos(a * 4);
  band(
    helmet,
    stripe,
    paintLine,
    (a) => paintLine(a) + 0.052 + (id % 4) * 0.014,
  );
  band(
    helmet,
    edge,
    (a) => paintLine(a) - 0.025,
    (a) => paintLine(a) - 0.014,
  );
  band(
    helmet,
    rubber,
    () => 0.712,
    (a) => 0.754 + 0.016 * Math.cos(a),
  );
  for (const side of [-1, 1]) {
    band(
      kit,
      strap,
      () => 0.07,
      () => 0.54,
      0.008,
      side * 0.65 - 0.12,
      side * 0.65 + 0.12,
    );
    band(
      kit,
      stripe,
      () => 0.17,
      () => 0.432,
      0.005,
      side * 1.5 - 0.35,
      side * 1.5 + 0.35,
    );
  }
  band(
    kit,
    rubber,
    () => 0.515,
    () => 0.617,
    0.016,
  );
  const visorLow = (a) => 0.922 + 0.066 * Math.pow(Math.abs(a) / 1.54, 2);
  const visorHigh = (a) => 1.115 + 0.044 * Math.cos(a);
  band(
    helmet,
    rubber,
    (a) => visorLow(a) - 0.018,
    (a) => visorHigh(a) + 0.018,
    0.012,
    -1.57,
    1.57,
  );
  band(
    helmet,
    paint(["#293e4c", "#403d37", "#443b4c", "#344548"][id % 4], 0.12, 0.88),
    visorLow,
    visorHigh,
    0.021,
    -1.54,
    1.54,
  );
  for (const side of [-1, 1]) {
    const bolt = put(new THREE.CylinderGeometry(0.035, 0.035, 0.025, 18), edge);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.copy(surface(helmet, 1.016, side * 1.52, 0.029));
    for (let n = 0; n < 3; n++) {
      const angle = side * (0.32 + n * 0.14);
      band(
        helmet,
        rubber,
        () => 0.809,
        () => 0.853,
        0.007,
        angle - 0.035,
        angle + 0.035,
      );
    }
  }
  band(
    kit,
    labelMaterial(String(number || code)),
    () => 0.19,
    () => 0.337,
    0.012,
    -0.54,
    0.54,
  );
  band(
    kit,
    labelMaterial(code),
    () => 0.24,
    () => 0.37,
    0.012,
    Math.PI - 0.76,
    Math.PI + 0.76,
  );
  band(
    helmet,
    labelMaterial(String(number || code)),
    () => 0.97,
    () => 1.13,
    0.011,
    Math.PI - 0.57,
    Math.PI + 0.57,
  );
  return model;
}
