import * as THREE from "three";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function prepareCircuit(circuit, motions) {
  const route = [];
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
  if (closed && flatDistance(route[0], route.at(-1)) > 0.002)
    route.push({ ...route[0] });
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
        best = { segment, y, lateral: (ex * dz - ez * dx) / len };
      }
    }
    return best;
  }
  for (const p of route) {
    p.left = 6.5 * scale;
    p.right = 6.5 * scale;
  }
  for (const { points } of motions) {
    for (const point of points) {
      const onRoad = nearest(point);
      if (!onRoad) continue;
      const side = onRoad.lateral >= 0 ? "right" : "left";
      const width = Math.min(22 * scale, Math.abs(onRoad.lateral) + 2 * scale);
      for (const p of [onRoad.segment.p, onRoad.segment.q])
        p[side] = Math.max(p[side], width);
    }
  }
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
  }
  return { route, scale, extent, closed, nearest, length: cumulative };
}

export function surfaceGeometry(track) {
  const vertices = [],
    colors = [],
    uv = [],
    indices = [];
  const colorCache = new Map();
  const shade = (hex) => {
    if (!colorCache.has(hex))
      colorCache.set(hex, new THREE.Color(hex).toArray());
    return colorCache.get(hex);
  };
  function point(a, b, u, offset, lift) {
    let nx = a.nx + (b.nx - a.nx) * u,
      nz = a.nz + (b.nz - a.nz) * u;
    const norm = Math.hypot(nx, nz) || 1;
    nx /= norm;
    nz /= norm;
    return [
      a.x + (b.x - a.x) * u + nx * offset,
      a.y + (b.y - a.y) * u + lift,
      a.z + (b.z - a.z) * u + nz * offset,
    ];
  }
  function strip(a, b, u, v, left1, right1, left2, right2, color, lift = 0) {
    const n = vertices.length / 3;
    vertices.push(
      ...point(a, b, u, left1, lift),
      ...point(a, b, u, right1, lift),
      ...point(a, b, v, left2, lift),
      ...point(a, b, v, right2, lift),
    );
    const rgb = shade(color);
    for (let k = 0; k < 4; k++) colors.push(...rgb);
    indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  const { scale, route } = track;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i],
      b = route[i + 1],
      dist = distance(a, b);
    const count = Math.max(1, Math.ceil(dist / (3.5 * scale)));
    for (let k = 0; k < count; k++) {
      const u = k / count,
        v = (k + 1) / count;
      const l = a.left + (b.left - a.left) * u,
        r = a.right + (b.right - a.right) * u;
      const l2 = a.left + (b.left - a.left) * v,
        r2 = a.right + (b.right - a.right) * v;
      const curve = a.curve + (b.curve - a.curve) * u;
      const apex = Math.abs(curve) > 0.009;
      const curb =
        Math.floor((a.offset + u * dist) / (2.7 * scale)) % 2
          ? "#c8c2ac"
          : "#a34b3c";
      const shoulder = 2.3 * scale,
        paint = 0.2 * scale;
      strip(
        a,
        b,
        u,
        v,
        -l - 8 * scale,
        -l - shoulder,
        -l2 - 8 * scale,
        -l2 - shoulder,
        "#737568",
      );
      strip(
        a,
        b,
        u,
        v,
        r + shoulder,
        r + 8 * scale,
        r2 + shoulder,
        r2 + 8 * scale,
        "#737568",
      );
      strip(
        a,
        b,
        u,
        v,
        -l - shoulder,
        -l,
        -l2 - shoulder,
        -l2,
        apex && curve < 0 ? curb : "#666b5e",
      );
      strip(
        a,
        b,
        u,
        v,
        r,
        r + shoulder,
        r2,
        r2 + shoulder,
        apex && curve > 0 ? curb : "#666b5e",
      );
      strip(a, b, u, v, -l, -l + paint, -l2, -l2 + paint, "#e1dfd4");
      strip(a, b, u, v, r - paint, r, r2 - paint, r2, "#e1dfd4");
      strip(
        a,
        b,
        u,
        v,
        -l + paint,
        r - paint,
        -l2 + paint,
        r2 - paint,
        "#414649",
      );
      // Longitudinal rubber wear follows the sampled reference lap.
      strip(
        a,
        b,
        u,
        v,
        -1.3 * scale,
        -0.55 * scale,
        -1.3 * scale,
        -0.55 * scale,
        "#3b4042",
        0.009 * scale,
      );
      strip(
        a,
        b,
        u,
        v,
        0.55 * scale,
        1.3 * scale,
        0.55 * scale,
        1.3 * scale,
        "#3b4042",
        0.009 * scale,
      );
      // Low barriers provide physical scale. Their width and placement are schematic.
      for (const side of [-1, 1]) {
        const aEdge = side * ((side > 0 ? r : l) + 8 * scale);
        const bEdge = side * ((side > 0 ? r2 : l2) + 8 * scale);
        for (const [low, high, rail] of [
          [0, 0.6, "#717677"],
          [0.6, 0.7, "#9da2a2"],
          [0.7, 0.85, "#858b8b"],
          [0.85, 0.91, "#bbc1bf"],
        ]) {
          const o = vertices.length / 3;
          vertices.push(
            ...point(a, b, u, aEdge, low * scale),
            ...point(a, b, u, aEdge, high * scale),
            ...point(a, b, v, bEdge, low * scale),
            ...point(a, b, v, bEdge, high * scale),
          );
          const rgb = shade(rail);
          for (let c = 0; c < 4; c++) colors.push(...rgb);
          indices.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
      }
    }
  }
  const start = route[0],
    next = route[1],
    width = start.left + start.right,
    cells = 20;
  const segmentLength = flatDistance(start, next);
  const cellWidth = width / cells;
  for (let i = 0; i < cells; i++) {
    const left = -start.left + i * cellWidth;
    for (let row = 0; row < 2; row++) {
      const u = (row * cellWidth) / segmentLength,
        v = ((row + 1) * cellWidth) / segmentLength;
      strip(
        start,
        next,
        u,
        v,
        left,
        left + cellWidth,
        left,
        left + cellWidth,
        (row + i) % 2 ? "#232727" : "#ece6ce",
        0.035 * scale,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  for (let i = 0; i < vertices.length; i += 3)
    uv.push(vertices[i] / (3.5 * scale), vertices[i + 2] / (3.5 * scale));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function pavementTexture() {
  const n = 128,
    data = new Uint8Array(n * n * 4);
  let seed = 18013;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const v = 167 + Math.floor(88 * (seed / 4294967296));
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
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
