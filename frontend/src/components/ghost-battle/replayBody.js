import * as THREE from "three";

const carbon = "#1d2024",
  shadow = "#0d1014",
  alloy = "#98a2ab";
const tau = Math.PI * 2;

// Build indexed strips directly. The wishbones, ducts, fins and all the paint
// share the chassis draw call, even with every driver on the starting grid.
export function bodyBatch(detailed) {
  const xyz = [],
    rgb = [],
    indices = [],
    paints = new Map();
  function strip(rows, color, closed = false) {
    if (!paints.has(color)) paints.set(color, new THREE.Color(color).toArray());
    const tint = paints.get(color);
    const n = rows[0].length;
    for (let i = 0; i < rows.length; i++) {
      const offset = xyz.length / 3;
      for (let j = 0; j < n; j++) {
        xyz.push(...rows[i][j]);
        rgb.push(...tint);
        if (i && (closed || j + 1 < n)) {
          const a = offset + j,
            b = offset + ((j + 1) % n);
          indices.push(a - n, b - n, a, b - n, b, a);
        }
      }
    }
  }

  function tube(start, end, radius, color = carbon) {
    const a = new THREE.Vector3(...start);
    const b = new THREE.Vector3(...end);
    const axis = b.clone().sub(a).normalize();
    const side = Math.abs(axis.x) > 0.8
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(1, 0, 0);
    side.cross(axis).normalize();
    const up = new THREE.Vector3().crossVectors(axis, side);
    const n = detailed ? 8 : 4;
    strip(
      [a, b].map((p) =>
        Array.from({ length: n }, (_, i) => {
          const angle = (tau * i) / n;
          return p
            .clone()
            .addScaledVector(side, radius * Math.cos(angle))
            .addScaledVector(up, radius * Math.sin(angle))
            .toArray();
        }),
      ),
      color,
      true,
    );
  }

  function section(stations, color, lateral = 0, arc = [0, tau], edge = 0) {
    const full = arc[1] - arc[0] === tau;
    const n = Math.max(
      3,
      Math.ceil(((arc[1] - arc[0]) / tau) * (detailed ? 32 : 12)),
    );
    strip(
      stations.map(([z, width, low, high, x = lateral]) =>
        Array.from({ length: n + (full ? 0 : 1) }, (_, i) => {
          const angle = arc[0] + ((arc[1] - arc[0]) * i) / n;
          return [
            x + (width + edge) * Math.cos(angle),
            (high + low) * 0.5 + ((high - low) * 0.5 + edge) * Math.sin(angle),
            z,
          ];
        }),
      ),
      color,
      full,
    );
  }

  function geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(rgb, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }
  return { strip, tube, section, geometry };
}

function cockpit(batch, spec, helmet, detailed) {
  const { section, tube, strip } = batch;
  section(
    [
      [-0.25, 0.01, 0.6, 0.63],
      [-0.08, 0.24, 0.58, 0.68],
      [0.33, 0.244, 0.57, 0.68],
      [0.49, 0.04, 0.62, 0.67],
    ],
    shadow,
  );
  const cap = [
    [-0.09, 0.015, 0.655, 0.76],
    [-0.04, 0.109, 0.599, 0.825],
    [0.08, 0.139, 0.572, 0.852],
    [0.16, 0.133, 0.59, 0.829],
    [0.23, 0.11, 0.621, 0.795],
    [0.26, 0.045, 0.645, 0.756],
  ];
  section(cap, helmet);
  section(cap, spec.detail, 0, [1.28, 1.86], 0.002);
  section(cap, carbon, 0, [1.43, 1.71], 0.004);
  // Curved dark visor with metallic brow.
  const visor = Array.from({ length: 15 }, (_, n) => {
    const phi = (n / 14) * 2.92 - 1.46;
    const x = Math.sin(phi) * 0.144,
      z = 0.096 + Math.cos(phi) * 0.175;
    return [
      [x, 0.693, z],
      [x, 0.767, z],
      [x * 0.98, 0.779, z - 0.003],
    ];
  });
  strip(visor, "#233a49");
  strip(
    visor.map((row) => row.slice(1)),
    alloy,
  );
  tube([0, 0.6, 0.55], [0, 0.79, 0.445], 0.022);
  for (const s of [-1, 1]) {
    const halo = [
      [s * 0.245, 0.57, -0.155],
      [s * 0.263, 0.705, 0.011],
      [s * 0.247, 0.771, 0.26],
      [s * 0.15, 0.787, 0.4],
      [0, 0.79, 0.445],
    ];
    const path = new THREE.CatmullRomCurve3(
      halo.map((p) => new THREE.Vector3(...p)),
    );
    const pts = path.getPoints(detailed ? 14 : 5);
    for (let i = 1; i < pts.length; i++)
      tube(pts[i - 1].toArray(), pts[i].toArray(), 0.029, carbon);
    // Mirror housings and the reflective surface facing the driver.
    tube([s * 0.245, 0.551, 0.52], [s * 0.485, 0.674, 0.437], 0.012);
    tube([s * 0.44, 0.511, 0.29], [s * 0.56, 0.678, 0.461], 0.01);
    section(
      [
        [0.4, 0.108, 0.625, 0.704],
        [0.49, 0.103, 0.633, 0.705],
        [0.523, 0.035, 0.658, 0.682],
      ],
      spec.accent,
      s * 0.515,
    );
    section(
      [
        [0.394, 0.002, 0.659, 0.667],
        [0.399, 0.102, 0.63, 0.696],
      ],
      "#8ca5b4",
      s * 0.515,
    );
  }
}

function wings(batch, spec, detailed) {
  const { strip, section, tube } = batch;
  const foil = (span, z, y, chord, lift, sweep, color) => {
    const steps = detailed ? 30 : 10;
    strip(
      Array.from({ length: steps + 1 }, (_, i) => {
        const u = (i / steps) * 2 - 1;
        const dz = z - u * u * sweep,
          dy = y + u * u * 0.052;
        return [
          [0, 0],
          [0.27, -0.016],
          [1, lift],
          [0.58, lift * 0.68 + 0.012],
          [0.23, 0.018],
        ].map(([v, h]) => [u * span, dy + h, dz - v * chord]);
      }),
      color,
      true,
    );
  };
  for (let k = 0; k < 4; k++) {
    foil(
      0.964,
      2.265 - k * 0.096,
      0.078 + k * 0.055,
      0.205,
      0.046,
      spec.sweep,
      k === 3 ? spec.accent : carbon,
    );
  }
  foil(0.706, -1.778, 0.649, 0.292, 0.114, -0.03, spec.base);
  foil(0.712, -1.98, 0.758, 0.157, 0.18, -0.03, carbon);
  foil(0.611, -1.83, 0.34, 0.217, 0.089, 0, carbon);
  foil(0.622, -1.88, 0.431, 0.144, 0.055, 0, spec.detail);
  for (const side of [-1, 1]) {
    const frontEnd = [
      [1.48, 0.007, 0.108, 0.215],
      [1.62, 0.019, 0.084, 0.327],
      [1.824, 0.023, 0.072, 0.293],
      [2.22 - spec.sweep, 0.017, 0.081, 0.148],
      [2.27 - spec.sweep, 0.009, 0.092, 0.112],
    ];
    section(frontEnd, spec.base, side * 0.962);
    const rearEnd = [
      [-2.15, 0.005, 0.57, 0.85],
      [-2.114, 0.022, 0.391, 0.941],
      [-2.06, 0.024, 0.344, 0.959],
      [-1.898, 0.026, 0.327, 0.905],
      [-1.781, 0.017, 0.49, 0.806],
      [-1.757, 0.007, 0.53, 0.731],
    ];
    section(rearEnd, spec.base, side * 0.737);
    section(rearEnd, spec.accent, side * 0.737, [0.4, 1.5], 0.004);
    tube([side * 0.122, 0.202, -1.7], [side * 0.178, 0.675, -1.94], 0.028);
    tube([side * 0.737, 0.381, -1.86], [side * 0.632, 0.28, -1.791], 0.033);
    if (detailed) {
      for (let k = 0; k < 4; k++) {
        const x = side * (0.36 + k * 0.148);
        tube(
          [x, 0.106, 2.167 - k * 0.045],
          [x, 0.247, 1.89 - k * 0.045],
          0.008,
        );
      }
      for (let k = 0; k < 3; k++) {
        const x = side * (0.27 + k * 0.175);
        tube([x, 0.619, -1.786], [x, 0.778, -1.96], 0.009);
      }
    }
  }
}

export function chassis(spec, helmet, detailed) {
  const batch = bodyBatch(detailed);
  const { strip, tube, section } = batch;
  const { spine, pod, base, accent, detail } = spec;
  // Coordinates share the garage car's axes. Positive Z is the nose.
  section(
    [
      [-2.089, 0.59, 0.119, 0.282],
      [-1.44, 0.633, 0.046, 0.181],
      [-0.698, 0.87, 0.048, 0.14],
      [0.322, 0.877, 0.049, 0.143],
      [0.513, 0.796, 0.058, 0.173],
      [0.735, 0.367, 0.061, 0.135],
      [1.359, 0.124, 0.066, 0.12],
    ],
    carbon,
  );
  const hull = [
    [-2.103, 0.074, 0.174, 0.356],
    [-1.55, 0.214, 0.141, 0.448],
    [-0.81, 0.361, 0.154, 0.586],
    [-0.164, 0.356, 0.15, 0.641],
    [0.539, 0.31, 0.176, 0.652],
    [0.937, 0.272, 0.222, 0.575],
    [1.37, 0.17, 0.223, 0.477],
    [1.862, 0.12, 0.138, 0.293],
    [2.167, 0.091, 0.12, 0.19],
    [2.243, 0.009, 0.116, 0.129],
  ];
  section(hull, base);
  for (const a of [0.37, 2.56]) section(hull, detail, 0, [a, a + 0.18], 0.003);
  section(hull.slice(-4), accent, 0, [1.352, 1.786], 0.004);
  const spineTop = 0.993 * spine;
  const cover = [
    [-1.97, 0.04, 0.247, 0.359],
    [-1.672, 0.106, 0.301, 0.479],
    [-1.184, 0.216, 0.358, 0.665 * spine],
    [-0.863, 0.253, 0.353, 0.828 * spine],
    [-0.584, 0.203, 0.453, 0.958 * spine],
    [-0.441, 0.158, 0.46, spineTop],
    [-0.352, 0.128, 0.543, 0.98 * spine],
    [-0.284, 0.106, 0.568, 0.764],
  ];
  section(cover, base);
  section(cover, accent, 0, [0.58, 1.33], 0.004);
  section(cover, accent, 0, [1.81, 2.56], 0.004);
  section(cover, detail, 0, [1.491, 1.65], 0.007);
  section(
    [
      [-0.383, 0.132, 0.723 * spine, 0.963 * spine],
      [-0.311, 0.099, 0.73 * spine, 0.958 * spine],
      [-0.306, 0.004, 0.82 * spine, 0.84 * spine],
    ],
    shadow,
  );
  tube([0, spineTop - 0.04, -0.453], [0, spineTop + 0.085, -0.453], 0.025);
  tube(
    [-0.105, spineTop + 0.082, -0.453],
    [0.105, spineTop + 0.082, -0.453],
    0.028,
    accent,
  );
  cockpit(batch, spec, helmet, detailed);
  wings(batch, spec, detailed);
  for (const side of [-1, 1]) {
    const sidepod = [
      [-1.52, 0.035, 0.174, 0.248, side * 0.281],
      [-1.201, 0.163, 0.179, 0.346, side * 0.35],
      [-0.767, 0.25 * pod, 0.194, 0.489, side * 0.418],
      [-0.257, 0.31 * pod, 0.231, 0.559, side * 0.481],
      [0.128, 0.319 * pod, 0.264, 0.565, side * 0.474],
      [0.341, 0.258 * pod, 0.353, 0.565, side * 0.497],
      [0.377, 0.115, 0.396, 0.483, side * 0.581],
    ];
    section(sidepod, base);
    const arc = side === 1 ? [0, 0.582] : [Math.PI - 0.582, Math.PI];
    section(sidepod, accent, 0, arc, 0.005);
    section(
      sidepod,
      detail,
      0,
      side === 1 ? [0.632, 0.764] : [2.378, 2.51],
      0.005,
    );
    section(
      [
        [0.344, 0.224, 0.398, 0.521],
        [0.39, 0.196, 0.393, 0.507],
        [0.394, 0.022, 0.45, 0.473],
      ],
      shadow,
      side * 0.523,
    );
    if (detailed) {
      for (let j = 0; j < 6; j++) {
        const z = -0.18 - 0.069 * j,
          y = 0.562 - 0.008 * j;
        strip(
          [
            [
              [side * 0.43, y, z],
              [side * 0.628, y - 0.021, z - 0.028],
            ],
            [
              [side * 0.446, y - 0.005, z + 0.031],
              [side * 0.635, y - 0.024, z + 0.004],
            ],
          ],
          carbon,
        );
      }
      for (let j = 0; j < 4; j++) {
        const x = side * (0.423 + 0.122 * j);
        strip(
          [
            [
              [x, 0.084, 0.613],
              [x, 0.216, 0.556],
            ],
            [
              [x + 0.034 * side, 0.081, 0.116],
              [x + 0.034 * side, 0.191, 0.345],
            ],
          ],
          carbon,
        );
      }
    }
    for (const z of [1.36, -1.43]) {
      for (const y of [0.215, 0.433])
        for (const dz of [-0.31, 0.257])
          tube([side * 0.159, y + 0.018, z + dz], [side * 0.793, y, z], 0.023);
      tube(
        [side * 0.177, 0.457, z - 0.21],
        [side * 0.716, 0.197, z],
        0.018,
        alloy,
      );
      tube([side * 0.115, 0.315, z], [side * 0.732, 0.315, z], 0.032);
    }
    // Vertical fins and lower ramp of the twin diffuser tunnels.
    for (let i = 0; i < 4; i++) {
      const x = side * (0.115 + 0.147 * i);
      strip(
        [
          [
            [x, 0.049, -1.52],
            [x, 0.156, -1.52],
          ],
          [
            [x, 0.068, -2.101],
            [x, 0.245, -2.101],
          ],
        ],
        shadow,
      );
    }
    strip(
      [
        [
          [side * 0.102, 0.251, -2.111],
          [side * 0.604, 0.251, -2.111],
        ],
        [
          [side * 0.102, 0.096, -1.596],
          [side * 0.604, 0.096, -1.596],
        ],
      ],
      carbon,
    );
  }
  section(
    [
      [-2.137, 0.058, 0.304, 0.42],
      [-1.821, 0.056, 0.273, 0.385],
    ],
    alloy,
  );
  section(
    [
      [-2.138, 0.002, 0.357, 0.367],
      [-2.137, 0.05, 0.312, 0.412],
    ],
    shadow,
  );
  return batch.geometry();
}
