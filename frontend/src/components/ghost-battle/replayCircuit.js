import * as THREE from "three";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const HALF_ROAD = 6.5;
const BEVEL = 0.24;
const KERB = 1.18;
const LIP = 1.28;
const bands = (a, b, scale) =>
  Math.max(1, Math.ceil((b.offset - a.offset) / (scale * 3.4)));
const bend = (a, b, index, count) =>
  a.curve + (b.curve - a.curve) * ((index + 0.5) / count);
const kerbed = (turn, side) => turn * side > 0.003 || Math.abs(turn) > 0.014;

// The reference lap describes a driver's line, not surveyed road edges.
// Move the road outwards at pronounced bends, keeping its full width and
// leaving every measured coordinate untouched. The long taper avoids
// pinching the road between samples or jumping across a chicane.
function shapeApexes(route, scale) {
  const reach = 62 * scale;
  for (let i = 1; i < route.length - 1; i++) {
    const p = route[i];
    let a = i,
      b = i;
    while (a > 0 && p.offset - route[a].offset < 24 * scale) a--;
    while (b < route.length - 1 && route[b].offset - p.offset < 24 * scale) b++;
    if (!a || b === route.length - 1) continue;
    const ux = p.x - route[a].x,
      uz = p.z - route[a].z;
    const vx = route[b].x - p.x,
      vz = route[b].z - p.z;
    const turn = Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz);
    const shift = THREE.MathUtils.smoothstep(Math.abs(turn), 0.24, 0.61);
    if (!shift) continue;
    const side = turn > 0 ? "right" : "left";
    for (const step of [-1, 1]) {
      for (let j = step < 0 ? i - 1 : i; route[j]; j += step) {
        const t = Math.abs(route[j].offset - p.offset) / reach;
        if (t >= 1) break;
        const taper = (1 + Math.cos(Math.PI * t)) / 2;
        const width = HALF_ROAD - (HALF_ROAD - 0.84) * shift * taper;
        route[j][side] = Math.min(route[j][side], width * scale);
      }
    }
  }
  for (const p of route) {
    const bias = p.left - p.right;
    p.left = HALF_ROAD * scale + bias;
    p.right = HALF_ROAD * scale - bias;
  }
}

// Functions and Three.js prototypes cannot cross a Worker boundary.
// Rebuild only this small spatial index from the prepared route on receipt.
export function indexRoute(route, scale) {
  const extent = new THREE.Box3();
  const segments = [],
    grid = new Map(),
    tile = 40 * scale;
  const cell = (x, z) => Math.floor(x / tile) + "," + Math.floor(z / tile);
  let cumulative = 0;
  route.forEach((p, i) => {
    extent.expandByPoint(p);
    p.offset = cumulative;
    if (i === route.length - 1) return;
    const q = route[i + 1],
      dx = q.x - p.x,
      dz = q.z - p.z,
      len = flatDistance(p, q);
    if (len === 0) return;
    const segment = { p, q, dx, dz, len, len2: len * len };
    segments.push(segment);
    // Include neighbouring road segments for traces on another racing line.
    for (
      let x = Math.floor(Math.min(p.x, q.x) / tile) - 1;
      x <= Math.floor(Math.max(p.x, q.x) / tile) + 1;
      x++
    )
      for (
        let z = Math.floor(Math.min(p.z, q.z) / tile) - 1;
        z <= Math.floor(Math.max(p.z, q.z) / tile) + 1;
        z++
      ) {
        const key = x + "," + z;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(segment);
      }
    cumulative += distance(p, q);
  });
  if (!segments.length) return null;

  function nearest(point) {
    let best = null,
      bestError = Infinity;
    for (const segment of grid.get(cell(point.x, point.z)) || []) {
      const { p, q, dx, dz, len, len2 } = segment;
      const u = Math.max(
        0,
        Math.min(1, ((point.x - p.x) * dx + (point.z - p.z) * dz) / len2),
      );
      const ex = point.x - p.x - u * dx,
        ez = point.z - p.z - u * dz,
        y = p.y + (q.y - p.y) * u;
      const err = ex * ex + ez * ez + 0.3 * (point.y - y) ** 2;
      if (err < bestError) {
        bestError = err;
        best = { segment, u, y, lateral: (ex * dz - ez * dx) / len };
      }
    }
    return best;
  }
  return { extent, nearest, length: cumulative };
}

export function prepareCircuit(circuit, motions) {
  let route = [];
  for (const xyz of circuit?.centerline || []) {
    if (xyz.length !== 3 || !xyz.every(Number.isFinite)) continue;
    const p = { x: xyz[0], y: xyz[1], z: -xyz[2] };
    if (route.length && flatDistance(p, route.at(-1)) < 0.002) continue;
    route.push(p);
  }
  if (route.length < 3) return null;
  let length = 0;
  for (let i = 1; i < route.length; i++)
    length += distance(route[i], route[i - 1]);
  const distanceSpan = motions.find(
    ({ points }) => points.length && points.at(-1).d - points[0].d > 500,
  )?.points;
  const scale =
    circuit.units_per_metre > 0
      ? circuit.units_per_metre
      : distanceSpan
        ? length / (distanceSpan.at(-1).d - distanceSpan[0].d)
        : length / 5000;
  // Draw the short start/finish seam only for a measured full circuit.
  const closed = flatDistance(route[0], route.at(-1)) < 100 * scale;
  if (closed && flatDistance(route[0], route.at(-1)) < 0.002) route.pop();
  if (route.length < 3) return null;

  // GPS fixes on straights can be 40 m apart. Subdivide the road, never the
  // playback clock. A centripetal spline keeps uneven samples ordered at turns.
  const spline = new THREE.CatmullRomCurve3(
    route.map(({ x, y, z }) => new THREE.Vector3(x, y, z)),
    closed,
  );
  const refined = [];
  const count = closed ? route.length : route.length - 1;
  for (let i = 0; i < count; i++) {
    const steps = Math.min(
      24,
      Math.ceil(
        distance(route[i], route[(i + 1) % route.length]) / (4 * scale),
      ),
    );
    for (let k = 0; k < steps; k++) {
      const { x, y, z } = spline.getPoint((i + k / steps) / count);
      refined.push({ x, y, z });
    }
  }
  refined.push({ ...(closed ? route[0] : route.at(-1)) });
  route = refined;
  const indexed = indexRoute(route, scale);
  if (!indexed) return null;
  const { extent, nearest, length: cumulative } = indexed;
  const last = route.length - 1;
  for (let i = 0; i < route.length; i++) {
    const p = route[i],
      prev = route[i - 1] || (closed ? route[last - 1] : p),
      next = route[i + 1] || (closed ? route[1] : p);
    const dx = next.x - prev.x,
      dz = next.z - prev.z,
      len = Math.hypot(dx, dz) || 1;
    p.nx = dz / len;
    p.nz = -dx / len;
    const ux = p.x - prev.x,
      uz = p.z - prev.z,
      vx = next.x - p.x,
      vz = next.z - p.z;
    const turn = Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz);
    const span = (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2;
    p.curve = span > 0 ? (turn * scale) / span : 0;
    p.left = HALF_ROAD * scale;
    p.right = HALF_ROAD * scale;
  }
  if (circuit.racingLine) shapeApexes(route, scale);
  for (const { points } of motions) {
    for (const point of points) {
      const onRoad = nearest(point);
      if (!onRoad) continue;
      const side = onRoad.lateral >= 0 ? "right" : "left";
      for (const p of [onRoad.segment.p, onRoad.segment.q]) {
        // Keep the chassis on the road but let the inside tyres ride the
        // bevel. The old two-metre buffer put every kerb out of reach.
        const clearance = kerbed(p.curve, Math.sign(onRoad.lateral)) ? 0.78 : 2;
        const width = Math.abs(onRoad.lateral) + clearance * scale;
        p[side] = Math.max(p[side], Math.min(22 * scale, width));
      }
    }
  }
  // Widen progressively where a second trace takes a different line (e.g.
  // pit exit). Sparse measurements must not introduce holes between fixes.
  for (const side of ["left", "right"]) {
    for (let pass = 0; pass < (closed ? 2 : 1); pass++) {
      if (closed)
        route[0][side] = route[last][side] = Math.max(
          route[0][side],
          route[last][side],
        );
      for (let i = 1; i <= last; i++) {
        const p = route[i],
          q = route[i - 1];
        p[side] = Math.max(p[side], q[side] - (p.offset - q.offset) * 0.15);
      }
      for (let i = last - 1; i >= 0; i--) {
        const p = route[i],
          q = route[i + 1];
        p[side] = Math.max(p[side], q[side] - (q.offset - p.offset) * 0.15);
      }
    }
  }
  return {
    route,
    scale,
    extent,
    closed,
    nearest,
    length: cumulative,
    name: circuit.name,
    key: circuit.key,
  };
}

// Axles and tyre footprints in chassis metres, at the replay's 1.16 scale.
// Positive contact is the driver's left (+local X), negative is the right.
const axles = [
  [1.7, 0.81, 0.18],
  [-1.7, 0.765, 0.205],
];
export function kerbContact(track, pose, surface) {
  if (!surface || !Number.isFinite(pose.yaw)) return 0;
  const { scale, nearest } = track;
  const { p, q } = surface.segment;
  const margin = Math.min(p.left, p.right, q.left, q.right);
  if (margin - Math.abs(surface.lateral) > 3 * scale) return 0;
  const sin = Math.sin(pose.yaw),
    cos = Math.cos(pose.yaw);
  const wheel = { x: 0, y: surface.y, z: 0 };
  let peak = 0;
  for (const [along, offset, half] of axles) {
    for (let side = -1; side <= 1; side += 2) {
      wheel.x = pose.x + (along * sin + side * offset * cos) * 1.16 * scale;
      wheel.z = pose.z + (along * cos - side * offset * sin) * 1.16 * scale;
      const fix = nearest(wheel);
      if (!fix) continue;
      const { p: a, q: b } = fix.segment;
      const edge = fix.lateral > 0 ? "right" : "left";
      const width = a[edge] + (b[edge] - a[edge]) * fix.u;
      const gap = (Math.abs(fix.lateral) - width) / scale;
      const radius = half * 1.16;
      if (gap <= -radius || gap >= LIP + radius) continue;
      const count = bands(a, b, scale);
      const index = Math.min(count - 1, Math.floor(fix.u * count));
      if (!kerbed(bend(a, b, index, count), Math.sign(fix.lateral))) continue;
      const strength =
        THREE.MathUtils.smoothstep(gap, -radius, BEVEL) *
        (1 - THREE.MathUtils.smoothstep(gap, KERB, LIP + radius));
      if (strength > Math.abs(peak)) peak = side * strength;
    }
  }
  return peak;
}

// Venue palettes are illustrative. Only the racing line and elevation come from
// the position stream. Distances below are metres in that line's local frame.
export function venuePalette({ key = "", name = "" }) {
  const venue = key + " " + name;
  if (/abu.dhabi|yas.marina/i.test(venue))
    return { ground: "#baa886", paint: "#00a8b7", runoff: "#3c8497" };
  if (/qatar|lusail|losail/i.test(venue))
    return { ground: "#bcaa8a", paint: "#872742", runoff: "#4b8aa8" };
  if (/bahrain|sakhir/i.test(venue))
    return { ground: "#c6ac87", paint: "#ac3d36", runoff: "#bc9f84" };
  if (/jeddah|saudi|miami/i.test(venue))
    return { ground: "#868e88", paint: "#23a7a1", runoff: "#3375aa" };
  if (
    /vegas|monaco|monte.carlo|singapore|madrid|azerbaijan|baku|melbourne/i.test(
      venue,
    )
  )
    return { ground: "#85898c", paint: "#ae2430", runoff: "#686e72" };
  if (/dutch|zandvoort/i.test(venue))
    return { ground: "#888757", paint: "#e56d2d", runoff: "#ada488" };
  if (/silverstone|british|austin|united.states|texas/i.test(venue))
    return { ground: "#617748", paint: "#c72637", runoff: "#35669d" };
  return { ground: "#617748", paint: "#178868", runoff: "#7a8c5b" };
}

export function groundColor(track) {
  return venuePalette(track).ground;
}

export function surfaceGeometry(track) {
  const { route, scale, length, closed } = track;
  const { ground, paint, runoff } = venuePalette(track);
  const positions = [],
    colors = [],
    uv = [],
    indices = [];
  const shades = new Map();
  // Geometry uses a single material and a single repeatable texture. Only the
  // driveable width samples its tyre-wear region. Walls and paint use clean grain.
  function section(a, b, u) {
    const nx = a.nx + (b.nx - a.nx) * u;
    const nz = a.nz + (b.nz - a.nz) * u;
    const factor = scale / (Math.hypot(nx, nz) || 1);
    return {
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
      z: a.z + (b.z - a.z) * u,
      nx: nx * factor,
      nz: nz * factor,
      s: (a.offset + (b.offset - a.offset) * u) / scale,
      left: (a.left + (b.left - a.left) * u) / scale,
      right: (a.right + (b.right - a.right) * u) / scale,
    };
  }
  function vertex(p, x, h, t, rgb) {
    positions.push(p.x + x * p.nx, p.y + h * scale, p.z + x * p.nz);
    colors.push(rgb.r, rgb.g, rgb.b);
    uv.push(t, p.s / 12);
  }
  function strip(
    a,
    b,
    x1,
    x2,
    x3,
    x4,
    color,
    h1 = 0,
    h2 = h1,
    t1 = 0,
    t2 = 0.17,
  ) {
    if (!shades.has(color)) shades.set(color, new THREE.Color(color));
    const rgb = shades.get(color);
    const n = positions.length / 3;
    vertex(a, x1, h1, t1, rgb);
    vertex(a, x2, h2, t2, rgb);
    vertex(b, x3, h1, t1, rgb);
    vertex(b, x4, h2, t2, rgb);
    indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  const floor = track.extent.min.y - 0.8 * scale;
  for (let i = 0; i < route.length - 1; i++) {
    const start = route[i],
      end = route[i + 1];
    const count = bands(start, end, scale);
    let a = section(start, end, 0);
    for (let j = 0; j < count; j++) {
      const b = section(start, end, (j + 1) / count);
      const turn = bend(start, end, j, count);
      const curb = Math.floor((a.s + b.s) / 5) % 2 ? "#ebebe1" : "#d52827";
      strip(
        a,
        b,
        -a.left + 0.17,
        a.right - 0.17,
        -b.left + 0.17,
        b.right - 0.17,
        "#55575a",
        0,
        0,
        0,
        1,
      );
      for (const side of [-1, 1]) {
        const x = side > 0 ? a.right : -a.left;
        const y = side > 0 ? b.right : -b.left;
        function verge(from, to, color, h1 = 0, h2 = h1) {
          strip(
            a,
            b,
            x + side * from,
            x + side * to,
            y + side * from,
            y + side * to,
            color,
            h1,
            h2,
          );
        }
        verge(-0.17, 0, "#f5f3e9");
        if (kerbed(turn, side)) {
          // Bevelled rumble strip and contrasting apron at corner entries.
          verge(0, BEVEL, curb, 0, 0.043);
          verge(BEVEL, KERB, curb, 0.043, 0.065);
          verge(KERB, LIP, "#8e887f", 0.065, 0);
          verge(LIP, 2.12, paint);
        } else {
          verge(0, 0.52, paint);
          verge(0.52, 2.12, "#747777");
        }
        verge(2.12, 2.24, "#dfdfd4");
        verge(2.24, 7.48, Math.abs(turn) > 0.0027 ? runoff : ground);
        verge(7.48, 8, "#464b4a");
        // Concrete parapet with dark bottom reveal, inset stripe and cap.
        verge(8, 8, "#414448", 0, 0.18);
        verge(8, 8, "#b3b3ab", 0.18, 0.94);
        verge(8, 8, "#e2e0da", 0.94, 1.04);
        verge(8, 8.38, "#cdcdca", 1.04);
        verge(8.38, 8.38, "#81827d", 1.04, 0);
        // Close exposed edges at changes in elevation without a floating road.
        strip(
          a,
          b,
          x + side * 8.38,
          x + side * 9.6,
          y + side * 8.38,
          y + side * 9.6,
          ground,
          0,
          (floor - Math.max(a.y, b.y)) / scale,
        );
      }
      a = b;
    }
  }

  // Project the chequered strip and grid boxes onto the measured surface even
  // if the first segment is shorter than a single painted square.
  function at(m) {
    let lo = 0,
      hi = route.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (route[mid].offset < m * scale) lo = mid;
      else hi = mid;
    }
    const a = route[lo],
      b = route[hi];
    return section(a, b, (m * scale - a.offset) / (b.offset - a.offset || 1));
  }
  const start = at(0);
  const cell = (start.left + start.right) / 24;
  if (length / scale > 2 * cell) {
    for (let row = 0; row < 2; row++) {
      const a = at(row * cell),
        b = at((row + 1) * cell);
      for (let col = 0; col < 24; col++) {
        const x = col * cell - start.left;
        strip(
          a,
          b,
          x,
          x + cell,
          x,
          x + cell,
          (row + col) % 2 ? "#242426" : "#f9f8ed",
          0.026,
        );
      }
    }
  }
  if (closed) {
    for (let i = 0; i < 22; i++) {
      const s = length / scale - 12 - i * 8;
      if (s < 6) break;
      const a = at(s - 3.9),
        b = at(s - 0.12),
        c = at(s);
      const x = i % 2 ? 2.72 : -2.72;
      strip(b, c, x - 1.36, x + 1.36, x - 1.36, x + 1.36, "#dedfd4", 0.02);
      for (const side of [-1, 1]) {
        const edge = x + side * 1.3;
        strip(
          a,
          b,
          edge - 0.06,
          edge + 0.06,
          edge - 0.06,
          edge + 0.06,
          "#dedfd4",
          0.02,
        );
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function pavementTexture() {
  const n = 512,
    data = new Uint8Array(n * n * 4);
  let seed = 18013;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Layer aggregate, fine rubber streaks and a wider, slightly wandering line.
  for (let x = 0; x < n; x++) {
    const u = x / n - 0.5;
    const streak = random() * 28;
    for (let y = 0; y < n; y++) {
      const t = (y * Math.PI * 2) / n;
      const v = Math.abs(u + 0.009 * Math.sin(t));
      const wear = Math.max(0, 1 - Math.abs(v - 0.077) * 14);
      const base =
        180 + random() * 75 - wear * (streak + 20 + 7 * Math.sin(t * 2));
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = base;
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
