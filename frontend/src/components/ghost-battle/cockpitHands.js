import {
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import { STEERING_HEIGHT, STEERING_RATIO } from "../studio/articulation.js";

const charcoal = "#15191e";
const leather = "#292e34";
const white = "#fcf8ef";
const tau = Math.PI * 2;

// Coordinates below are millimetres about the wheel axis, with +Z to the
// driver's left. A separate grip centreline fits each chassis resolution.
function fabric(livery, driver) {
  const { paint, accent, trim, pattern } = livery;
  const cloth = document.createElement("canvas");
  cloth.width = 1024;
  cloth.height = 512;
  const c = cloth.getContext("2d");
  function panel(color, coords) {
    c.beginPath();
    for (let i = 0; i < coords.length; i += 2)
      c.lineTo(coords[i], coords[i + 1]);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }
  function seam(coords, color, stitch) {
    c.beginPath();
    for (let i = 0; i < coords.length; i += 2)
      c.lineTo(coords[i], coords[i + 1]);
    c.lineWidth = stitch ? 2 : 6;
    c.strokeStyle = color;
    c.setLineDash(stitch ? [5, 4] : []);
    c.stroke();
  }
  const base = new Color(paint);
  const light = base.r * 0.21 + base.g * 0.72 + base.b * 0.07 > 0.36;
  const ink = light ? charcoal : white;
  const offset = (pattern - 1) * 14;
  c.fillStyle = paint;
  c.fillRect(0, 0, 1024, 512);
  // Dorsal panel, cuff, paired piping and a seam following the knuckles.
  for (const x of [0, 1024]) {
    c.save();
    c.translate(x, 0);
    if (x) c.scale(-1, 1);
    panel(charcoal, [0, 0, 287, 0, 343, 65 + offset, 276, 238, 0, 238]);
    panel(
      pattern === 2 ? leather : trim,
      [200, 0, 336, 0, 376, 46, 291, 190, 314, 66],
    );
    panel(accent, [319, 0, 371, 0, 398, 32, 320, 144, 349, 44]);
    panel(charcoal, [283, 178, 402, 139, 435, 150, 390, 193, 277, 193]);
    panel(accent, [279, 184, 410, 152, 393, 166, 283, 196]);
    panel(ink, [322, 0, 447, 0, 401, 40, 371, 42]);
    seam([358, 162, 406, 62, 390, 47], ink, true);
    seam([312, 189, 307, 199, 269, 228], white, true);
    c.restore();
  }
  c.fillStyle = charcoal;
  c.fillRect(0, 0, 1024, 20);
  seam([345, 27, 679, 27], ink, true);
  c.fillStyle = charcoal;
  c.fillRect(0, 193, 1024, 87);
  c.fillStyle = accent;
  c.fillRect(0, 193, 1024, 11);
  seam([0, 211, 1024, 211], white, true);
  seam([0, 264, 1024, 264], trim, true);
  c.fillStyle = ink;
  // Compensate for compression across the curved back of the hand.
  c.save();
  c.translate(512, 0);
  c.scale(1.75, 1);
  c.font = "italic 1000 68px Arial,sans-serif";
  c.textAlign = "center";
  c.fillText(String(driver.number ?? driver.code), -2, 126, 104);
  c.restore();
  c.fillStyle = charcoal;
  c.fillRect(398, 139, 228, 34);
  c.fillStyle = white;
  c.save();
  c.translate(512, 0);
  c.scale(2, 1);
  c.textAlign = "center";
  c.font = "italic 900 23px Arial,sans-serif";
  c.fillText(livery.label.replace(/^Scuderia /, "").toUpperCase(), 0, 164, 106);
  c.font = "italic 1000 32px Arial,sans-serif";
  c.fillText(driver.code, 0, 250, 106);
  c.restore();
  // Reinforced woven fabric. The bottom strip modulates the finger, thumb
  // and sleeve vertex colours, independent of the dorsal artwork.
  c.fillStyle = white;
  c.fillRect(0, 280, 1024, 232);
  for (let y = 0; y < 512; y += 4) {
    c.fillStyle = "rgba(0,0,0,.075)";
    c.fillRect(0, y, 1024, 1);
    for (let x = 0; x < 1024; x += 7) c.fillRect(x + (y % 8), y + 1, 3, 2);
  }
  const map = new CanvasTexture(cloth);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Sweep elliptical sections around the gripped rim. Each finger has its own
// bent centreline and radii. All of one hand's panels share a single draw.
function panels() {
  const vertices = [],
    indices = [],
    colors = [],
    uvs = [];
  const up = new Vector3(),
    out = new Vector3(),
    center = new Vector3(),
    tangent = new Vector3();
  const color = new Color();
  function sew(
    rows,
    finish,
    { slices = 20, length = rows.length * 3, label = 0 } = {},
  ) {
    const axis = new CatmullRomCurve3(
      rows.map(([x, y, z]) => new Vector3(x, y, z)),
      false,
      "catmullrom",
      0.45,
    );
    const shape = new CatmullRomCurve3(
      rows.map(([, , , a, b]) => new Vector3(a, b, 0)),
      false,
      "catmullrom",
      0.3,
    );
    const size = new Vector3();
    const start = vertices.length / 3;
    for (let i = 0; i <= length; i++) {
      const t = i / length;
      axis.getPoint(t, center);
      axis.getTangent(t, tangent);
      shape.getPoint(t, size);
      out.set(0, 1, 0).cross(tangent).normalize();
      up.copy(tangent).cross(out).normalize();
      for (let j = 0; j <= slices; j++) {
        const u = j / slices;
        const a = (u - 0.5) * tau;
        const y = Math.cos(a) * size.x;
        const z = Math.sin(a) * size.y;
        vertices.push(
          center.x + up.x * y + out.x * z,
          center.y + up.y * y + out.y * z,
          center.z + up.z * y + out.z * z,
        );
        const fill =
          typeof finish === "function"
            ? finish(t, Math.cos(a), Math.sin(a))
            : finish;
        color.set(fill).multiplyScalar(0.82 + 0.18 * Math.cos(a));
        colors.push(color.r, color.g, color.b);
        if (label) uvs.push(label > 0 ? 1 - u : u, 1 - (268 - 260 * t) / 512);
        else uvs.push(u, 0.026 + 0.398 * t);
        if (i === length || j === slices) continue;
        const n = start + i * (slices + 1) + j,
          b = n + slices + 1;
        indices.push(n, b, n + 1, n + 1, b, b + 1);
      }
    }
  }
  function build() {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute(vertices, 3));
    geo.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geo.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }
  return { sew, build };
}

function glove(side, livery, lite) {
  const { paint, accent, trim } = livery;
  const { sew, build } = panels();
  const shift = lite ? -4 : 0;
  const scale = lite ? 16 : 24;
  // Cuff to heel, then broaden into the metacarpals and taper onto the
  // outer edge of the wheel. The inner suede panel is hidden by the grip.
  sew(
    [
      [-844, -58, 182, 37, 35],
      [-853, -51, 180, 41, 38],
      [-869, -38, 177, 35, 34],
      [-882, -30, 174, 33, 31],
      [-895, -21, 171, 36, 32],
      [-917, -8, 167, 46, 36],
      [-937, -1, 163 + shift, 50, 34],
      [-949, 1, 165 + shift, 50, 29],
      [-958, 2, 174 + shift, 47, 20],
      [-966, 3, 178 + shift, 38, 9],
      [-970, 3, 179 + shift, 23, 0.5],
    ],
    white,
    { slices: scale * 2, label: side },
  );
  // The thumb passes in front of the grip, stopping outside the switches.
  sew(
    [
      [-900, -20, 160, 13, 16],
      [-916, -12, 143, 22, 23],
      [-929, 2, 131 + shift, 20, 19],
      [-934, 18, 121 + shift, 16, 16],
      [-936, 27, 111 + shift, 15, 16],
      [-942, 31, 100 + shift, 14, 15],
      [-951, 30, 96 + shift, 12, 12],
      [-955, 28, 95 + shift, 8, 9],
      [-957, 27, 95 + shift, 0.8, 0.8],
    ],
    (t, v, w) =>
      t > 0.72 || w > 0.64
        ? leather
        : v < -0.55
          ? charcoal
          : t > 0.565
            ? accent
            : t > 0.47
              ? trim
              : paint,
    { slices: scale },
  );
  const fingers = [
    [37, 144, 13, 0],
    [12, 150, 12.5, 0],
    [-12, 147, 11.5, 1],
    [-33, 139, 10.5, 5],
  ];
  for (const [h, z, r, short] of fingers) {
    const edge = z + shift;
    sew(
      [
        [-936, h - 3, edge + 21, r * 0.72, r * 0.76],
        [-952, h, edge + 30, r, r * 1.17],
        [-969, h + 2, edge + 32, r, r * 1.09],
        [-984, h + 2, edge + 31, r * 0.96, r],
        [-999 + short, h - 2, edge + 23, r * 0.9, r * 0.98],
        [-1007 + short, h - 3, edge + 10, r * 0.9, r * 0.95],
        [-1008 + short, h - 5, edge - 4, r * 0.81, r * 0.93],
        [-1003 + short, h - 6, edge - 12, r * 0.72, r * 0.73],
        [-998 + short, h - 6, edge - 16, 0.5, 0.5],
      ],
      (t, v, w) =>
        w < -0.44 || t > 0.65
          ? charcoal
          : Math.abs(v) > 0.83
            ? leather
            : t > 0.48
              ? trim
              : t > 0.39
                ? accent
                : paint,
      { slices: scale },
    );
  }
  return build();
}

// Keep the elbows down in the tub while the cuffs follow the steering rim.
// Weight the rotation along each forearm and ease into the rigid wrist.
// Only the sleeve vertices change, without per-frame geometry allocation.
function sleeve(livery) {
  const { sew, build } = panels();
  sew(
    [
      [-570, -286, 191, 56, 51],
      [-695, -203, 196, 53, 48],
      [-760, -137, 193, 48, 44],
      [-781, -120, 192, 45, 42],
      [-789, -111, 191, 47, 43],
      [-797, -106, 190, 43, 40],
      [-811, -93, 188, 42, 39],
      [-828, -74, 185, 39, 36],
      [-842, -61, 182, 36, 34],
      [-854, -52, 179, 31, 30],
      [-870, -39, 177, 22, 23],
    ],
    (t, v, w) =>
      t > 0.62
        ? charcoal
        : w < -0.44
          ? leather
          : w < -0.32
            ? livery.accent
            : livery.paint,
    { length: 28, slices: 16 },
  );
  const geo = build();
  const pos = geo.attributes.position;
  const rest = pos.array.slice();
  return {
    geo,
    bend(angle) {
      for (let i = 0; i <= 28; i++) {
        const t = Math.min(i / 20, 1);
        const a = angle * t * t * (3 - 2 * t);
        const c = Math.cos(a),
          s = Math.sin(a);
        for (let j = i * 17; j < (i + 1) * 17; j++) {
          const y = rest[j * 3 + 1],
            z = rest[j * 3 + 2];
          pos.setY(j, y * c - z * s);
          pos.setZ(j, y * s + z * c);
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}

export function cockpitHands(
  livery,
  driver,
  lite,
  texture = fabric(livery, driver),
) {
  const root = new Group();
  root.name = "Driver gloves " + driver.code;
  root.position.y = STEERING_HEIGHT;
  root.scale.setScalar(0.001);
  const material = new MeshStandardMaterial({
    map: texture,
    vertexColors: true,
    roughness: 0.86,
  });
  const arms = [1, -1].map((side) => {
    const hand = new Mesh(glove(side, livery, lite), material);
    const forearm = sleeve(livery);
    const suit = new Mesh(forearm.geo, material);
    hand.name = side === 1 ? "Left glove" : "Right glove";
    suit.name = side === 1 ? "Left sleeve" : "Right sleeve";
    for (const mesh of [hand, suit]) {
      mesh.scale.z = side;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      root.add(mesh);
    }
    return { hand, forearm, side };
  });
  let lastAngle;
  function steer(lock) {
    const angle = STEERING_RATIO * lock;
    if (angle === lastAngle) return;
    lastAngle = angle;
    for (const { hand, forearm, side } of arms) {
      hand.rotation.x = angle;
      forearm.bend(angle * side);
    }
  }
  return {
    root,
    steer,
    dispose() {
      for (const mesh of root.children) mesh.geometry.dispose();
      material.dispose();
      texture?.dispose();
      root.removeFromParent();
    },
  };
}
