import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Original constructor studies. Profiles set the engine cover, sidepod width,
// wing sweep and secondary paint independently of the session's team accent.
const constructors = [
  [/mercedes|brawn/i, "#b6c2c4", "#193334", 0.92, 0.97, 0.14],
  [/mclaren/i, "#e46f13", "#171e26", 0.99, 1.04, 0.23],
  [/red bull|rbr/i, "#192641", "#f3b948", 1.07, 0.93, 0.3],
  [/ferrari/i, "#b71424", "#eee6d5", 0.95, 1.06, 0.12],
  [
    /racing bulls|alpha.?tauri|toro rosso|^rb\b/i,
    "#e1e2d8",
    "#3b519b",
    1.03,
    0.98,
    0.22,
  ],
  [/audi|sauber/i, "#b7b8b1", "#4b5559", 1.1, 0.96, 0.16],
  [/haas/i, "#d7d8d4", "#8f1823", 0.9, 1.08, 0.2],
  [/alpine|renault/i, "#19578e", "#da97b9", 1.11, 1.01, 0.27],
  [/williams/i, "#193363", "#cee1ea", 0.91, 0.94, 0.29],
  [/cadillac/i, "#37383d", "#bbac8b", 1.03, 1.07, 0.14],
  [
    /aston martin|force india|racing point/i,
    "#145745",
    "#cfcc86",
    0.96,
    1,
    0.25,
  ],
];
function seedOf(text) {
  return Array.from(String(text)).reduce(
    (n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0,
    5381,
  );
}
export function garageSpec(team, color) {
  const seed = seedOf(team);
  const [, base, detail, spine, pod, sweep] = constructors.find(([match]) =>
    match.test(team),
  ) || [
    null,
    color,
    "#c4ccca",
    0.9 + (seed % 19) / 100,
    0.96 + (seed % 12) / 100,
    0.12 + (seed % 16) / 100,
  ];
  return {
    base,
    detail,
    accent: color || base || "#c34c37",
    spine,
    pod,
    sweep,
    seed,
  };
}
const mat = (color, metalness = 0.2, roughness = 0.34) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness });
function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function oval(parent, material, at, scale) {
  const m = part(parent, new THREE.SphereGeometry(1, 28, 18), material, ...at);
  m.scale.set(...scale);
  return m;
}
function bar(parent, material, from, to, radius) {
  const a = new THREE.Vector3(...from),
    b = new THREE.Vector3(...to);
  const m = part(
    parent,
    new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), 10),
    material,
  );
  m.position.copy(a).lerp(b, 0.5);
  m.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    b.sub(a).normalize(),
  );
}
function tube(parent, material, points, radius) {
  const path = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
  );
  return part(
    parent,
    new THREE.TubeGeometry(path, 36, radius, 10, false),
    material,
  );
}
// Elliptical cross sections along the longitudinal axis, front towards +Z.
function shell(parent, material, stations, x = 0) {
  const pos = [],
    uv = [],
    idx = [],
    slices = 32;
  for (const [z, width, low, high] of stations) {
    for (let n = 0; n < slices; n++) {
      const t = (n / slices) * Math.PI * 2;
      uv.push(
        (z - stations[0][0]) / (stations.at(-1)[0] - stations[0][0]),
        (1 + Math.sin(t)) / 2,
      );
      pos.push(
        width * Math.cos(t),
        (high + low + (high - low) * Math.sin(t)) / 2,
        z,
      );
    }
  }
  for (let i = 0; i < stations.length - 1; i++)
    for (let j = 0; j < slices; j++) {
      const a = i * slices + j,
        b = i * slices + ((j + 1) % slices);
      idx.push(a, b, b + slices, a, b + slices, a + slices);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return part(parent, geo, material, x);
}
function foil(parent, material, span, z, y, chord, sweep) {
  const verts = [],
    inds = [];
  for (let i = 0; i <= 16; i++) {
    const u = i / 8 - 1,
      bend = u * u;
    for (const [edge, lift] of [
      [0, 0],
      [0.24, 0.054],
      [1, 0.025],
      [0.24, -0.014],
    ]) {
      verts.push(
        u * span,
        y + 0.05 * bend + lift,
        z - edge * chord - bend * sweep,
      );
    }
    if (i)
      for (let j = 0; j < 4; j++) {
        const a = (i - 1) * 4 + j,
          b = (i - 1) * 4 + ((j + 1) % 4);
        inds.push(a, b, a + 4, b, b + 4, a + 4);
      }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(inds);
  geo.computeVertexNormals();
  material.side = THREE.DoubleSide;
  return part(parent, geo, material);
}
function finishBatch(group) {
  const batches = new Map();
  for (const mesh of [...group.children]) {
    if (!mesh.isMesh) continue;
    mesh.updateMatrix();
    const geo = mesh.geometry.index
      ? mesh.geometry.toNonIndexed()
      : mesh.geometry.clone();
    if (!mesh.material.map) geo.deleteAttribute("uv");
    geo.applyMatrix4(mesh.matrix);
    if (!batches.has(mesh.material)) batches.set(mesh.material, []);
    batches.get(mesh.material).push(geo);
    mesh.geometry.dispose();
    group.remove(mesh);
  }
  for (const [material, geometries] of batches) {
    const merged = mergeGeometries(geometries);
    part(group, merged, material);
    geometries.forEach((g) => g.dispose());
  }
}
function bodyPaint(spec) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = spec.base;
  ctx.fillRect(0, 0, 512, 128);
  const sweep = spec.sweep * 170,
    cut = 105 + (spec.seed % 145);
  function panel(color, path) {
    ctx.fillStyle = color;
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
  }
  panel("#202429", [
    [0, 128],
    [0, 38],
    [cut, 63],
    [404, 90 - sweep / 3],
    [512, 46],
    [512, 128],
  ]);
  panel(spec.accent, [
    [0, 32],
    [cut, 56],
    [417, 73 - sweep / 3],
    [512, 30],
    [512, 42],
    [411, 82 - sweep / 3],
    [cut, 64],
    [0, 39],
  ]);
  panel(spec.detail, [
    [0, 19],
    [cut + 36, 47],
    [356, 51],
    [cut + 12, 51],
    [0, 24],
  ]);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({
    map,
    metalness: 0.54,
    roughness: 0.29,
    clearcoat: 0.85,
    clearcoatRoughness: 0.19,
  });
}
export function buildCar(spec) {
  const model = new THREE.Group();
  const paint = bodyPaint(spec),
    accent = mat(spec.accent, 0.42, 0.28),
    trim = mat(spec.detail, 0.4);
  const carbon = mat("#20262a", 0.44, 0.37),
    dark = mat("#101317", 0.14, 0.6),
    rubber = mat("#151617", 0.025, 0.86);
  const alloy = mat("#8d9396", 0.8, 0.27),
    rim = mat("#44494e", 0.71),
    glass = mat("#314353", 0.83, 0.17);
  const { pod, spine, sweep } = spec;
  shell(model, carbon, [
    [-2.12, 0.03, 0.12, 0.17],
    [-1.9, 0.62, 0.08, 0.2],
    [-0.95, 0.8, 0.075, 0.18],
    [0.45, 0.83, 0.075, 0.155],
    [1.06, 0.45, 0.085, 0.14],
    [1.38, 0.1, 0.1, 0.15],
  ]);
  shell(model, paint, [
    [-1.97, 0.035, 0.15, 0.29],
    [-1.6, 0.22, 0.16, 0.46],
    [-0.83, 0.38, 0.15, 0.58],
    [-0.1, 0.36, 0.15, 0.65],
    [0.53, 0.31, 0.19, 0.66],
    [1.12, 0.225, 0.25, 0.52],
    [1.83, 0.13, 0.2, 0.36],
    [2.13, 0.09, 0.16, 0.24],
    [2.18, 0.012, 0.18, 0.2],
  ]);
  shell(model, paint, [
    [-1.77, 0.015, 0.25, 0.31],
    [-1.33, 0.17, 0.27, 0.55 * spine],
    [-0.79, 0.265, 0.34, 0.83 * spine],
    [-0.48, 0.22, 0.43, 0.99 * spine],
    [-0.38, 0.14, 0.54, 0.98 * spine],
    [-0.3, 0.12, 0.55, 0.74],
  ]);
  oval(model, dark, [0, 0.84 * spine, -0.345], [0.123, 0.111, 0.05]);
  oval(model, dark, [0, 0.614, 0.13], [0.238, 0.056, 0.39]);
  oval(model, trim, [0, 0.662, 0.094], [0.126, 0.144, 0.13]);
  oval(model, glass, [0, 0.681, 0.158], [0.125, 0.066, 0.089]);
  tube(
    model,
    carbon,
    [
      [-0.24, 0.57, -0.16],
      [-0.285, 0.72, 0.08],
      [-0.22, 0.766, 0.31],
      [0, 0.783, 0.43],
      [0.22, 0.766, 0.31],
      [0.285, 0.72, 0.08],
      [0.24, 0.57, -0.16],
    ],
    0.035,
  );
  bar(model, carbon, [0, 0.6, 0.51], [0, 0.78, 0.43], 0.026);
  for (const side of [-1, 1]) {
    shell(
      model,
      paint,
      [
        [-1.59, 0.015, 0.16, 0.22],
        [-1.25, 0.16, 0.18, 0.33],
        [-0.86, 0.278 * pod, 0.22, 0.5],
        [-0.37, 0.31 * pod, 0.21, 0.575],
        [0.08, 0.3 * pod, 0.24, 0.59],
        [0.28, 0.26 * pod, 0.3, 0.58],
        [0.35, 0.06, 0.38, 0.48],
      ],
      side * 0.423,
    );
    oval(model, dark, [side * 0.49, 0.453, 0.24], [0.215, 0.074, 0.11]);
    tube(
      model,
      accent,
      [
        [side * 0.69, 0.45, 0.23],
        [side * 0.72, 0.466, -0.03],
        [side * 0.69, 0.39, -0.56],
        [side * 0.54, 0.3, -1.02],
        [side * 0.34, 0.25, -1.39],
      ],
      0.032,
    );
    tube(
      model,
      trim,
      [
        [side * 0.47, 0.555, 0.18],
        [side * 0.55, 0.57, -0.14],
        [side * 0.48, 0.493, -0.6],
        [side * 0.32, 0.38, -1.06],
      ],
      0.015,
    );
    for (let i = 0; i < 4; i++)
      bar(
        model,
        carbon,
        [side * 0.49, 0.56 - i * 0.011, -0.2 - i * 0.082],
        [side * 0.64, 0.511 - i * 0.011, -0.24 - i * 0.082],
        0.009,
      );
    for (const z of [1.36, -1.43]) {
      for (const y of [0.24, 0.39])
        for (const dz of [-0.27, 0.2])
          bar(
            model,
            carbon,
            [side * 0.26, y + 0.03, z + dz],
            [side * 0.81, y, z],
            0.021,
          );
    }
    bar(
      model,
      carbon,
      [side * 0.27, 0.54, 0.5],
      [side * 0.47, 0.65, 0.45],
      0.02,
    );
    oval(model, accent, [side * 0.49, 0.65, 0.45], [0.096, 0.045, 0.063]);
    shell(
      model,
      accent,
      [
        [1.73, 0.012, 0.1, 0.15],
        [1.82, 0.022, 0.1, 0.29],
        [2.18, 0.023, 0.088, 0.22],
        [2.23, 0.008, 0.095, 0.16],
      ],
      side * 0.95,
    );
    shell(
      model,
      paint,
      [
        [-2.14, 0.014, 0.43, 0.82],
        [-2.08, 0.022, 0.41, 0.9],
        [-1.76, 0.023, 0.51, 0.91],
        [-1.7, 0.012, 0.56, 0.83],
      ],
      side * 0.755,
    );
    bar(
      model,
      carbon,
      [side * 0.18, 0.26, -1.72],
      [side * 0.25, 0.75, -1.92],
      0.035,
    );
  }
  for (let n = 0; n < 3; n++)
    foil(
      model,
      n === 2 ? accent : carbon,
      0.94,
      2.27 - 0.095 * n,
      0.095 + 0.051 * n,
      0.205,
      sweep,
    );
  foil(model, carbon, 0.75, -1.74, 0.75, 0.35, -0.045);
  foil(model, accent, 0.75, -1.81, 0.874, 0.255, -0.036);
  const wheels = [];
  for (const side of [-1, 1])
    for (const front of [true, false]) {
      const wheel = new THREE.Group();
      const depth = front ? 0.27 : 0.36,
        r = front ? 0.315 : 0.334;
      wheel.position.set(side * 0.825, r, front ? 1.36 : -1.43);
      model.add(wheel);
      const profile = [
        [0.17, -0.51],
        [0.88, -0.51],
        [0.97, -0.45],
        [1, -0.32],
        [1, 0.32],
        [0.97, 0.45],
        [0.88, 0.51],
        [0.17, 0.51],
      ];
      const tyre = part(
        wheel,
        new THREE.LatheGeometry(
          profile.map(([rad, w]) => new THREE.Vector2(rad * r, w * depth)),
          48,
        ),
        rubber,
      );
      tyre.rotation.z = -Math.PI / 2;
      const outer = side * (depth * 0.515);
      const hub = part(
        wheel,
        new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.024, 36),
        rim,
        outer,
        0,
        0,
      );
      hub.rotation.z = Math.PI / 2;
      for (let i = 0; i < 9; i++) {
        const phi = (i * Math.PI * 2) / 9;
        bar(
          wheel,
          alloy,
          [outer + side * 0.017, 0.042 * Math.sin(phi), 0.042 * Math.cos(phi)],
          [
            outer + side * 0.021,
            r * 0.55 * Math.sin(phi + 0.17),
            r * 0.55 * Math.cos(phi + 0.17),
          ],
          0.0095,
        );
      }
      for (const [radius, material, arc] of [
        [r * 0.63, alloy, Math.PI * 2],
        [r * 0.81, trim, 1.03],
      ]) {
        const ring = part(
          wheel,
          new THREE.TorusGeometry(radius, 0.005, 6, 40, arc),
          material,
          outer + side * 0.023,
          0,
          0,
        );
        ring.rotation.y = Math.PI / 2;
      }
      oval(wheel, alloy, [outer + side * 0.028, 0, 0], [0.026, 0.037, 0.037]);
      finishBatch(wheel);
      wheels.push(wheel);
    }
  finishBatch(model);
  model.userData.wheels = wheels;
  return model;
}
