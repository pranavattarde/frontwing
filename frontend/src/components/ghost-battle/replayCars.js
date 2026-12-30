import * as THREE from "three";
import { garageSpec } from "./garageModels.js";
import { bodyBatch, chassis } from "./replayBody.js";

export const compoundColors = {
  SOFT: "#e73d38",
  MEDIUM: "#f6c541",
  HARD: "#f7f5e9",
  INTERMEDIATE: "#57b465",
  WET: "#508bd7",
};

function wheelGeometry(side, radius, depth, stripe, detailed) {
  const { strip, tube, geometry } = bodyBatch(detailed);
  const steps = detailed ? 52 : 20;
  function ring(profile, color, offset = 0, arc = Math.PI * 2) {
    const whole = arc === Math.PI * 2;
    const n = Math.ceil((steps * arc) / (Math.PI * 2));
    strip(
      profile.map(([x, r]) =>
        Array.from({ length: n + (whole ? 0 : 1) }, (_, i) => {
          const angle = offset + (i * arc) / n;
          return [
            x * side * depth,
            r * radius * Math.cos(angle),
            r * radius * Math.sin(angle),
          ];
        }),
      ),
      color,
      whole,
    );
  }
  ring(
    [
      [-0.483, 0.016],
      [-0.505, 0.724],
      [-0.485, 0.881],
      [-0.453, 0.965],
      [-0.381, 0.996],
      [-0.25, 1],
      [0.25, 1],
      [0.381, 0.996],
      [0.453, 0.965],
      [0.485, 0.881],
      [0.505, 0.74],
      [0.491, 0.614],
    ],
    "#191b1e",
  );
  ring(
    [
      [0.492, 0.615],
      [0.528, 0.601],
      [0.532, 0.557],
      [0.499, 0.514],
      [0.492, 0.015],
    ],
    "#424854",
  );
  ring(
    [
      [0.535, 0.591],
      [0.533, 0.56],
    ],
    "#abb4bf",
  );
  ring(
    [
      [0.533, 0.164],
      [0.566, 0.141],
      [0.574, 0.009],
    ],
    "#b79a68",
  );
  // The tyre markings rotate with distance. Neutral sidewalls indicate that
  // the recorded lap has no tyre information.
  ring(
    [
      [0.501, 0.84],
      [0.505, 0.807],
    ],
    stripe,
  );
  for (const theta of [0.35, Math.PI + 0.35]) {
    ring(
      [
        [0.512, 0.78],
        [0.516, 0.707],
      ],
      stripe,
      theta,
      0.944,
    );
    ring(
      [
        [0.513, 0.78],
        [0.516, 0.707],
      ],
      stripe,
      theta + 1,
      0.082,
    );
    if (detailed) {
      for (let i = 0; i < 7; i++)
        ring(
          [
            [0.501, 0.868],
            [0.503, 0.84],
          ],
          "#a9abaa",
          theta + 1.42 + i * 0.086,
          0.039,
        );
    }
  }
  if (detailed) {
    for (let i = 0; i < 11; i++) {
      const a = (i * Math.PI * 2) / 11;
      tube(
        [side * depth * 0.54, 0.042 * Math.cos(a), 0.042 * Math.sin(a)],
        [
          side * depth * 0.534,
          0.167 * Math.cos(a + 0.218),
          0.167 * Math.sin(a + 0.218),
        ],
        0.008,
        "#858a92",
      );
    }
  }
  return geometry();
}

function paintDecals(driver, spec, detailed) {
  // One paint atlas for the rear flap, nose, endplates and LED panel.
  const canvas = document.createElement("canvas");
  const factor = detailed ? 2 : 0.5;
  canvas.width = 512 * factor;
  canvas.height = 256 * factor;
  const ctx = canvas.getContext("2d");
  ctx.scale(factor, factor);
  const code = driver.driver_code || driver.code || "";
  const number = String(driver.number || driver.driver_number || "");
  const ink = new THREE.Color(spec.base);
  const light = ink.r * 0.213 + ink.g * 0.715 + ink.b * 0.072 > 0.35;
  ctx.fillStyle = spec.base;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = "#11151b";
  ctx.beginPath();
  ctx.moveTo(60, 0);
  ctx.lineTo(490, 0);
  ctx.lineTo(447, 80);
  ctx.lineTo(17, 80);
  ctx.fill();
  ctx.fillStyle = spec.accent;
  ctx.fillRect(0, 72, 512, 8);
  ctx.fillStyle = spec.detail;
  ctx.fillRect(0, 68, 512, 3);
  ctx.fillStyle = "#f7f7ef";
  ctx.font = "italic 900 68px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText([code, number].filter(Boolean).join("   "), 256, 59, 370);
  ctx.fillStyle = light ? "#151719" : "#f7f7ef";
  ctx.font = "italic 900 114px Arial, sans-serif";
  ctx.fillText(number || code, 82, 208, 147);
  ctx.fillStyle = "#131418";
  ctx.fillRect(180, 86, 80, 164);
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 8; k++) {
      ctx.fillStyle = "#ce1b22";
      ctx.beginPath();
      ctx.arc(193 + i * 18, 100 + k * 19, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const points = [],
    uv = [],
    idx = [];
  function patch(rows, [left, top, right, bottom]) {
    const start = points.length / 3;
    const cols = rows[0].length;
    rows.forEach((row, i) =>
      row.forEach((p, j) => {
        points.push(...p);
        uv.push(
          (left + ((right - left) * j) / (cols - 1)) / 512,
          1 - (top + ((bottom - top) * i) / (rows.length - 1)) / 256,
        );
        if (i && j) {
          const n = start + i * cols + j;
          idx.push(n - cols - 1, n - 1, n, n - cols - 1, n, n - cols);
        }
      }),
    );
  }
  // The chase camera looks along +Z, so the first column is on +X.
  patch(
    [0, 1].map((v) =>
      Array.from({ length: 13 }, (_, k) => {
        const u = 1 - k / 6;
        return [
          u * 0.713,
          0.94 + 0.052 * u * u - 0.173 * v,
          -2.145 + 0.03 * u * u + 0.089 * v,
        ];
      }),
    ),
    [0, 0, 512, 80],
  );
  patch(
    [
      [
        [0.058, 0.288, -2.129],
        [-0.058, 0.288, -2.129],
      ],
      [
        [0.058, 0.097, -2.13],
        [-0.058, 0.097, -2.13],
      ],
    ],
    [180, 86, 260, 250],
  );
  if (detailed) {
    // The nose number faces the onboard camera and conforms to its curvature.
    patch(
      [0, 1].map((v) =>
        Array.from({ length: 9 }, (_, i) => {
          const a = 0.73 * (1 - i / 4);
          const z = 1.316 - 0.337 * v;
          const t = (z - 0.937) / 0.433;
          return [
            (0.272 - 0.102 * t + 0.005) * Math.sin(a),
            0.3985 - 0.0485 * t + (0.1825 - 0.0495 * t) * Math.cos(a),
            z,
          ];
        }),
      ),
      [0, 96, 164, 228],
    );
    for (const side of [-1, 1]) {
      patch(
        [0.776, 0.547].map((y) =>
          [-1, 1].map((v) => [side * 0.766, y, -1.959 - v * 0.14 * side]),
        ),
        [0, 96, 164, 228],
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({
      map: atlas,
      side: THREE.DoubleSide,
      roughness: 0.46,
      metalness: 0.08,
    }),
  );
}

function contactPatch(wheels) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.translate(64, 128);
  ctx.scale(128 / 3, 256 / 5.6);
  function contact(x, z, w, h, opacity) {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, h);
    const falloff = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    falloff.addColorStop(0, "rgba(0,0,0," + opacity + ")");
    falloff.addColorStop(0.52, "rgba(0,0,0," + opacity * 0.81 + ")");
    falloff.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = falloff;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  contact(0, -0.25, 1.18, 2.18, 0.91);
  contact(0, 0.73, 0.563, 1.824, 0.73);
  contact(0, 1.968, 1.216, 0.536, 0.74);
  contact(0, -1.872, 0.831, 0.632, 0.58);
  for (const wheel of wheels)
    contact(wheel.position.x, wheel.position.z, 0.378, 0.547, 0.92);
  const patch = new THREE.Mesh(
    new THREE.PlaneGeometry(3, 5.6),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  patch.rotation.x = -Math.PI / 2;
  patch.position.y = 0.009;
  patch.raycast = () => {};
  return patch;
}

export function raceCar(driver, detailed) {
  const spec = garageSpec(
    driver.team_name || driver.code,
    driver.team_color || "#6a7888",
  );
  const model = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.285,
    roughness: 0.305,
    side: THREE.DoubleSide,
  });
  const rubber = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.09,
    roughness: 0.675,
    side: THREE.DoubleSide,
  });
  const stripe =
    compoundColors[String(driver.compound || "").toUpperCase()] || "#818487";
  const helmetColors = ["#fed750", "#f2f3f1", "#4689cc", "#ed632d", "#e84543"];
  const seed = Array.from(driver.driver_code || driver.code || "").reduce(
    (n, c) => n * 31 + c.charCodeAt(0),
    spec.seed,
  );
  model.add(
    new THREE.Mesh(
      chassis(spec, helmetColors[seed % helmetColors.length], detailed),
      paint,
    ),
  );
  const wheels = [];
  for (const side of [-1, 1]) {
    for (const front of [true, false]) {
      const r = front ? 0.315 : 0.334;
      const wheel = new THREE.Mesh(
        wheelGeometry(side, r, front ? 0.27 : 0.36, stripe, detailed),
        rubber,
      );
      wheel.position.set(side * 0.825, r, front ? 1.36 : -1.43);
      // Keep steering independent of tyre spin at any elapsed distance.
      wheel.rotation.order = "YXZ";
      model.add(wheel);
      wheels.push(wheel);
    }
  }
  model.userData.wheels = wheels;
  model.add(paintDecals(driver, spec, detailed), contactPatch(wheels));
  return model;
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
