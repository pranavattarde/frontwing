import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
} from "three";

// Turn small parts directly in chassis metres. Each profile lists the radius,
// axial depth and baked light at the edge of a ring. Batch all four centres
// together so the details cost one draw call, even when steering.
function lathe() {
  const positions = [],
    colors = [],
    indices = [];
  function turn(x, y, z, rings, count, grooves = 0) {
    const base = positions.length / 3;
    const side = Math.sign(z);
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      for (const [radius, depth, light, toothed] of rings) {
        const r = radius + (toothed && i % 4 < 2 ? grooves : 0);
        positions.push(
          x + r * Math.cos(angle),
          y + r * Math.sin(angle),
          z + side * depth,
        );
        colors.push(light, light, light);
      }
      const start = base + i * rings.length;
      const next = base + ((i + 1) % count) * rings.length;
      for (let k = 1; k < rings.length; k++) {
        const a = start + k,
          b = next + k;
        indices.push(a - 1, b - 1, a, a, b - 1, b);
      }
    }
  }
  function build(name) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.material.name = name;
    return mesh;
  }
  return { turn, build };
}

export function fitHardware(car, lite) {
  const hubs = lathe(),
    fasteners = lathe();
  for (const side of [-1, 1]) {
    for (const x of [-1.7, 1.7]) {
      const z = side * (x < 0 ? 0.963 : 0.943);
      hubs.turn(
        x,
        0.375,
        z,
        [
          [0.049, -0.02, 0.22],
          [0.049, -0.004, 0.45],
          [0.046, -0.002, 0.98],
          [0.04, -0.002, 0.64],
          [0.039, -0.007, 0.32],
          [0.033, -0.007, 0.38, true],
          [0.033, 0.012, 0.88, true],
          [0.031, 0.014, 1, true],
          [0.023, 0.014, 0.96],
          [0.021, 0.011, 0.5],
          [0.021, 0.002, 0.1],
          [0, 0.002, 0.055],
        ],
        lite ? 48 : 80,
        0.004,
      );
    }
    // Captive fasteners follow the swept front wing endplates.
    for (const [x, y] of [
      [-2.668, 0.139],
      [-2.578, 0.232],
      [-2.41, 0.345],
      [-2.21, 0.369],
      [-2.202, 0.158],
    ]) {
      fasteners.turn(
        x,
        y,
        side * 0.887,
        [
          [0.009, -0.002, 0.24],
          [0.007, 0.001, 0.95],
          [0.004, 0.001, 1],
          [0.003, 0.0004, 0.12],
          [0, 0.0004, 0.06],
        ],
        lite ? 6 : 12,
      );
    }
  }
  car.add(hubs.build("Wheel_Lock_V4"), fasteners.build("PanelMetal"));
}
