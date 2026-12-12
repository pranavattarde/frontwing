import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { buildCar, garageSpec } from "./garageModels.js";

// A single vertex-colour body and four wheels keep a full grid within a few
// draw calls per competitor. The followed driver uses the detailed garage car.
export function raceCar(driver, detailed) {
  const spec = garageSpec(driver.team_name || driver.code, driver.team_color);
  const model = detailed ? buildCar(spec) : fieldCar(spec);
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 48;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#151819";
  ctx.fillRect(0, 0, 160, 48);
  ctx.fillStyle = spec.accent;
  ctx.fillRect(0, 0, 17, 48);
  ctx.font = "bold 36px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f2f0e5";
  ctx.fillText(driver.code, 88, 26);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(1.28, 0.36),
    new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }),
  );
  plate.position.set(0, 0.87, -2.105);
  plate.rotation.y = Math.PI;
  plate.rotation.x = -0.22;
  model.add(plate);
  return model;
}

function fieldCar(spec) {
  const root = new THREE.Group();
  const body = [];
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.53,
    metalness: 0.24,
  });
  function item(geo, color, at, size, parts = body, roll = 0) {
    let g = geo;
    if (geo.index) {
      g = geo.toNonIndexed();
      geo.dispose();
    }
    g.deleteAttribute("uv");
    g.scale(...size);
    if (roll) g.rotateZ(roll);
    g.translate(...at);
    const rgb = new THREE.Color(color);
    const values = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < values.length; i += 3) {
      values[i] = rgb.r;
      values[i + 1] = rgb.g;
      values[i + 2] = rgb.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(values, 3));
    parts.push(g);
  }
  const box = (color, at, size) =>
    item(new THREE.BoxGeometry(1, 1, 1), color, at, size);
  function shell(color, stations, offset = 0) {
    const coords = [],
      idx = [];
    const segments = 10;
    stations.forEach(([z, width, height, centre], n) => {
      for (let i = 0; i < segments; i++) {
        const angle = (2 * Math.PI * i) / segments;
        coords.push(
          offset + Math.cos(angle) * width,
          centre + Math.sin(angle) * height,
          z,
        );
        if (n) {
          const a = (n - 1) * segments + i,
            b = (n - 1) * segments + ((i + 1) % segments);
          idx.push(a, b, b + segments, a, b + segments, a + segments);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    item(g, color, [0, 0, 0], [1, 1, 1]);
  }
  box("#282b2a", [0, 0.13, -0.24], [1.63, 0.14, 2.65]);
  shell(spec.base, [
    [-1.95, 0.12, 0.11, 0.21],
    [-1.18, 0.39, 0.23, 0.36],
    [0.17, 0.43, 0.26, 0.42],
    [0.76, 0.31, 0.18, 0.44],
    [1.92, 0.12, 0.12, 0.3],
    [2.16, 0.08, 0.06, 0.22],
  ]);
  shell(spec.accent, [
    [-1.78, 0.11, 0.08, 0.34],
    [-0.72, 0.19, 0.28, 0.48 * spec.spine],
    [-0.44, 0.16, 0.32, 0.62 * spec.spine],
    [-0.3, 0.13, 0.16, 0.65],
  ]);
  for (const side of [-1, 1]) {
    shell(
      spec.base,
      [
        [-1.45, 0.02, 0.04, 0.2],
        [-0.7, 0.22 * spec.pod, 0.17, 0.37],
        [0.08, 0.31 * spec.pod, 0.19, 0.4],
        [0.27, 0.21, 0.12, 0.44],
      ],
      side * 0.46,
    );
    box(spec.detail, [side * 0.58, 0.53, -0.24], [0.17, 0.026, 0.9]);
    box(spec.base, [side * 0.79, 0.7, -1.89], [0.045, 0.43, 0.45]);
    box(spec.accent, [side * 0.94, 0.18, 2.04], [0.05, 0.19, 0.41]);
  }
  item(
    new THREE.SphereGeometry(1, 12, 8),
    "#181d20",
    [0, 0.625, 0.1],
    [0.245, 0.055, 0.39],
  );
  item(
    new THREE.SphereGeometry(1, 12, 8),
    spec.detail,
    [0, 0.68, 0.11],
    [0.144, 0.15, 0.14],
  );
  item(
    new THREE.SphereGeometry(1, 10, 6),
    "#303b42",
    [0, 0.71, 0.18],
    [0.117, 0.064, 0.096],
  );
  const halo = new THREE.CatmullRomCurve3(
    [
      [-0.19, 0.61, -0.13],
      [-0.225, 0.75, 0.1],
      [0, 0.77, 0.4],
      [0.225, 0.75, 0.1],
      [0.19, 0.61, -0.13],
    ].map((p) => new THREE.Vector3(...p)),
  );
  item(
    new THREE.TubeGeometry(halo, 12, 0.031, 5, false),
    "#252927",
    [0, 0, 0],
    [1, 1, 1],
  );
  box("#242726", [0, 0.21, 1.36], [1.75, 0.08, 0.15]);
  box("#242726", [0, 0.24, -1.43], [1.75, 0.08, 0.15]);
  box("#292d2e", [0, 0.105, 2.04], [1.95, 0.065, 0.43]);
  box(spec.accent, [0, 0.2, 1.96], [1.8, 0.05, 0.22]);
  box("#292d2e", [0, 0.57, -1.91], [0.14, 0.62, 0.19]);
  box(spec.base, [0, 0.79, -1.93], [1.61, 0.12, 0.35]);
  const geometry = mergeGeometries(body);
  body.forEach((g) => g.dispose());
  root.add(new THREE.Mesh(geometry, material));
  const wheels = [];
  for (const side of [-1, 1]) {
    for (const front of [true, false]) {
      const parts = [];
      const r = front ? 0.315 : 0.334,
        depth = front ? 0.27 : 0.36;
      item(
        new THREE.CylinderGeometry(r, r, depth, 24),
        "#181b1c",
        [0, 0, 0],
        [1, 1, 1],
        parts,
        Math.PI / 2,
      );
      item(
        new THREE.CylinderGeometry(0.21, 0.21, 0.022, 16),
        "#555c60",
        [(side * depth) / 2, 0, 0],
        [1, 1, 1],
        parts,
        Math.PI / 2,
      );
      item(
        new THREE.BoxGeometry(0.018, 0.029, 0.33),
        spec.detail,
        [side * (depth / 2 + 0.014), 0, 0],
        [1, 1, 1],
        parts,
      );
      const wheel = new THREE.Mesh(mergeGeometries(parts), material);
      parts.forEach((g) => g.dispose());
      wheel.position.set(side * 0.825, r, front ? 1.36 : -1.43);
      root.add(wheel);
      wheels.push(wheel);
    }
  }
  root.userData.wheels = wheels;
  return root;
}

export function releaseCar(root) {
  const materials = new Set();
  root.traverse((part) => {
    if (part.isMesh) {
      part.geometry.dispose();
      materials.add(part.material);
    }
  });
  materials.forEach((m) => {
    m.map?.dispose();
    m.dispose();
  });
}
