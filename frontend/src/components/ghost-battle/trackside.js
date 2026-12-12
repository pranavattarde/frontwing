import * as THREE from "three";
import { venuePalette } from "./replayCircuit.js";

// All lettering and spectators share one local atlas. No requests for team
// assets or extra draw calls for individual boards, fences or buildings.
const atlasWidth = 2048,
  atlasHeight = 1024;
const banner = [0, 0, 1536, 192];
const logo = [1536, 0, 512, 192];
const seats = [0, 192, 1024, 512];
const garage = [1024, 192, 512, 256];
const windows = [1536, 192, 512, 256];
const mesh = [1024, 448, 512, 256];
const lamps = [1536, 448, 512, 256];
const markers = [150, 100, 50].map((_, i) => [i * 256, 704, 256, 192]);
const stripe = [768, 704, 1024, 192];

function createAtlas(track) {
  const canvas = document.createElement("canvas");
  canvas.width = atlasWidth;
  canvas.height = atlasHeight;
  const c = canvas.getContext("2d");
  const { paint } = venuePalette(track);
  const red = "#d92124",
    bone = "#f8f8f3",
    ink = "#191e26";
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function region([x, y, w, h], background, draw) {
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    if (background) rect(0, 0, w, h, background);
    draw(w, h);
    c.restore();
  }
  function lettering(text, size, x, y, width, color) {
    c.fillStyle = color;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "italic 900 " + size + "px Arial, sans-serif";
    c.fillText(text, x, y, width);
  }
  region(banner, ink, (w, h) => {
    rect(0, 0, 607, h, red);
    c.transform(1, 0, -0.45, 1, 0, 0);
    rect(570, 0, 79, h, red);
    rect(664, 0, 10, h, bone);
    rect(687, 0, 10, h, bone);
    c.transform(1, 0, 0.45, 1, 0, 0);
    lettering("FRONTWING", 110, 289, 103, 494, bone);
    const name = (track.name || track.key || "Grand Prix").replaceAll("_", " ");
    lettering(name.toUpperCase(), 106, 1095, 99, w - 775, bone);
  });
  region(logo, red, (w, h) =>
    lettering("FRONTWING", 90, w / 2, h / 2, w - 60, bone),
  );
  region(stripe, bone, (w, h) => {
    c.transform(1, 0, -0.6, 1, 0, 0);
    for (let i = 0; i < 10; i++) rect(i * 128, 0, 78, h, paint);
  });
  region(seats, "#293644", (w, h) => {
    let seed = 3728;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const shirts = [
      "#dedbd1",
      "#202335",
      "#972f27",
      "#a9c0cd",
      "#bc342b",
      "#252f53",
      "#c67b32",
      paint,
    ];
    for (let y = 8; y < h; y += 29) {
      rect(0, y + 12, w, 8, "#141727");
      rect(0, y + 21, 53, 5, "#babaad");
      for (let x = 67; x < w; x += 23) {
        const row = y + random() * 7;
        const shirt = shirts[Math.floor(random() * shirts.length)];
        rect(x - 9, row + 9, 18, 20, shirt);
        rect(x - 5, row, 10, 12, random() > 0.5 ? "#c7977d" : "#815239");
        rect(x - 6, row - 1, 12, 5, random() > 0.4 ? "#302927" : shirt);
      }
    }
  });
  region(garage, "#c0c3c4", () => {
    for (let i = 0; i < 3; i++) {
      const x = i * 171 + 10;
      rect(x, 10, 150, 246, ink);
      rect(x, 20, 150, 28, paint);
      rect(x + 12, 56, 116, 5, bone);
      for (let y = 72; y < 128; y += 9) rect(x, y, 150, 7, "#404853");
      rect(x + 7, 142, 136, 104, "#10151d");
      rect(x + 21, 171, 69, 61, "#364253");
      rect(x + 103, 152, 26, 91, "#692e2f");
    }
  });
  region(windows, "#5a788c", (w, h) => {
    rect(0, 0, w, 34, "#263744");
    rect(0, 140, w, 116, "#334b61");
    for (let x = 0; x < w; x += 64) {
      rect(x, 0, 6, h, "#212e39");
      rect(x + 6, 0, 3, h, "#929b9a");
      rect(x + 12, 86, 35, 5, "#87969a");
    }
    rect(0, 195, w, 5, "#b8bdc1");
    rect(0, 221, w, 4, "#859197");
  });
  region(mesh, null, (w, h) => {
    for (let x = 0; x < w; x += 16) rect(x, 0, 1.45, h, "#495358");
    for (let y = 0; y < h; y += 12) rect(0, y, w, 1.45, "#495358");
    rect(0, 0, w, 5, "#43494b");
    rect(0, h - 5, w, 5, "#43494b");
  });
  region(lamps, "#394247", (w, h) => {
    for (let x = 0; x < w; x += 32)
      for (let y = 0; y < h; y += 32) rect(x + 4, y + 4, 24, 24, "#fffae5");
  });
  markers.forEach((tile, i) =>
    region(tile, ink, (w, h) => {
      rect(7, 7, w - 14, h - 14, bone);
      lettering(String(150 - 50 * i), 125, w / 2, h / 2, w - 42, ink);
    }),
  );
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function batch(textured) {
  const coords = [],
    attrs = [],
    indices = [];
  const colors = new Map();
  function face(a, b, c, d, paint) {
    const i = coords.length / 3;
    coords.push(...a, ...b, ...c, ...d);
    indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    if (textured) {
      const [x, y, w, h] = paint;
      const l = (x + 3) / atlasWidth,
        r = (x + w - 3) / atlasWidth;
      const t = 1 - (y + 3) / atlasHeight,
        bottom = 1 - (y + h - 3) / atlasHeight;
      attrs.push(l, t, r, t, l, bottom, r, bottom);
    } else {
      if (!colors.has(paint)) colors.set(paint, new THREE.Color(paint));
      const color = colors.get(paint);
      for (let j = 0; j < 4; j++) attrs.push(color.r, color.g, color.b);
    }
  }
  function build(material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
    geo.setAttribute(
      textured ? "uv" : "color",
      new THREE.Float32BufferAttribute(attrs, textured ? 2 : 3),
    );
    geo.setIndex(indices);
    if (!textured) geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }
  return { face, build };
}

export function frameAt(track, metres) {
  const { route, scale, length } = track;
  let s = metres * scale;
  if (track.closed) s = ((s % length) + length) % length;
  s = Math.max(0, Math.min(length, s));
  let lo = 0,
    hi = route.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >>> 1;
    if (route[mid].offset < s) lo = mid;
    else hi = mid;
  }
  const a = route[lo],
    b = route[hi];
  const u = (s - a.offset) / (b.offset - a.offset || 1);
  const mix = (key) => a[key] + (b[key] - a[key]) * u;
  const x = mix("x"),
    y = mix("y"),
    z = mix("z");
  const nx = mix("nx"),
    nz = mix("nz");
  const m = scale / (Math.hypot(nx, nz) || 1);
  return {
    edge: (side) =>
      side * ((side > 0 ? mix("right") : mix("left")) / scale + 8),
    point: (across, up, along = 0) => [
      x + (nx * across - nz * along) * m,
      y + up * scale,
      z + (nz * across + nx * along) * m,
    ],
  };
}

export function buildTrackside(track) {
  const solid = batch(false),
    artwork = batch(true);
  const steel = "#414951",
    silver = "#abb5bc",
    concrete = "#c7c7be",
    dark = "#212733";
  const { paint } = venuePalette(track);
  const metres = track.length / track.scale;
  const floor = track.extent.min.y - track.scale;
  function box(point, x, y, z, w, h, d, color) {
    const left = x + w / 2,
      right = x - w / 2,
      near = z - d / 2,
      far = z + d / 2;
    const a = point(left, y + h, near),
      b = point(right, y + h, near);
    const c = point(left, y, near),
      d1 = point(right, y, near);
    const e = point(left, y + h, far),
      f = point(right, y + h, far);
    const g = point(left, y, far),
      h1 = point(right, y, far);
    solid.face(a, b, c, d1, color);
    solid.face(f, e, h1, g, color);
    solid.face(e, a, g, c, color);
    solid.face(b, f, d1, h1, color);
    solid.face(e, f, a, b, color);
    solid.face(c, d1, g, h1, color);
  }

  function bridge(s, start) {
    const { point: p, edge } = frameAt(track, s);
    const left = edge(1) - 0.8,
      right = edge(-1) + 0.8;
    const w = left - right,
      x = (left + right) / 2;
    for (const col of [left, right]) {
      box(p, col, 0, 0, 0.88, 6.8, 1.45, steel);
      box(p, col, 0, 0, 1.4, 1.26, 2.25, paint);
      box(p, col, 1.24, 0, 1.4, 0.12, 2.25, concrete);
    }
    box(p, x, 5.85, 0, w + 1.2, 2.92, 1.65, dark);
    box(p, x, 8.77, 0, w + 1.3, 0.14, 1.76, silver);
    for (const side of [-1, 1]) {
      const half = Math.min(12, w / 2) * side;
      artwork.face(
        p(x - half, 8.72, side * 0.84),
        p(x + half, 8.72, side * 0.84),
        p(x - half, 5.89, side * 0.84),
        p(x + half, 5.89, side * 0.84),
        banner,
      );
    }
    if (start) {
      for (let i = -2; i <= 2; i++) {
        const pos = i * 0.67;
        box(p, pos, 4.57, 0, 0.6, 1.29, 0.64, "#14171c");
        for (let j = 0; j < 4; j++) {
          const h = 4.6 + j * 0.31;
          box(
            p,
            pos,
            h,
            -0.325,
            0.27,
            0.25,
            0.085,
            j > 1 ? "#541b19" : "#362425",
          );
        }
      }
    }
  }

  // Follow both parapets independently. Sample by physical distance so a low
  // rate position feed still produces regularly spaced steel uprights.
  const spans = Math.ceil(metres / 5.6);
  let last = frameAt(track, 0);
  for (let i = 1; i <= spans; i++) {
    const s = (metres * i) / spans;
    const next = frameAt(track, s);
    for (const side of [-1, 1]) {
      const x = last.edge(side),
        x2 = next.edge(side);
      const a = last.point,
        b = next.point;
      const front = x + 0.16 * side,
        back = x2 + 0.16 * side;
      artwork.face(
        a(front, 3.64),
        b(back, 3.64),
        a(front, 1.03),
        b(back, 1.03),
        mesh,
      );
      const top = front - side * 0.43;
      solid.face(
        a(top, 4.16, -0.048),
        a(top, 4.16, 0.048),
        a(front, 3.64, -0.048),
        a(front, 3.64, 0.048),
        steel,
      );
      solid.face(
        a(front, 3.64, -0.048),
        a(front, 3.64, 0.048),
        a(front, 1, -0.048),
        a(front, 1, 0.048),
        steel,
      );
      solid.face(
        a(top, 4.16),
        b(back - side * 0.43, 4.16),
        a(top, 4.12),
        b(back - side * 0.43, 4.12),
        steel,
      );
      if (i % 22 < 7 || s < 175 || s > metres - 140) {
        const panel = i % 3 === 0 ? logo : stripe;
        const l = side > 0 ? a : b,
          r = side > 0 ? b : a;
        const lx = (side > 0 ? x : x2) - side * 0.07,
          rx = (side > 0 ? x2 : x) - side * 0.07;
        artwork.face(l(lx, 1.02), r(rx, 1.02), l(lx, 0.06), r(rx, 0.06), panel);
      }
    }
    last = next;
  }

  function isClear(p, x, z) {
    const [px, py, pz] = p(x, 0, z);
    const surface = track.nearest({ x: px, y: py, z: pz });
    if (!surface) return true;
    const { segment, lateral } = surface;
    const width = lateral >= 0 ? "right" : "left";
    return (
      Math.abs(lateral) >
      Math.max(segment.p[width], segment.q[width]) + 8.5 * track.scale
    );
  }

  function floodlight(s, side) {
    const { point: p, edge } = frameAt(track, s);
    const x = edge(side) + 2.25 * side;
    if (!isClear(p, x, 0)) return;
    const ground = (floor - p(0, 0)[1]) / track.scale;
    box(p, x, ground, 0, 0.28, 18 - ground, 0.28, silver);
    box(p, x, 17.5, 0, 4.6, 2.45, 0.52, steel);
    for (const sign of [-1, 1]) {
      artwork.face(
        p(x - sign * 2.25, 19.9, sign * 0.27),
        p(x + sign * 2.25, 19.9, sign * 0.27),
        p(x - sign * 2.25, 17.55, sign * 0.27),
        p(x + sign * 2.25, 17.55, sign * 0.27),
        lamps,
      );
    }
  }

  // Structure bays are placed outside the guard rail. Skip a bay if a
  // neighbouring part of the course returns through its footprint.
  function venueBay(s, side, pit) {
    if (!track.closed && (s < 10 || s > metres - 10)) return;
    const { point: p, edge } = frameAt(track, s);
    const x = edge(side) + side * 4;
    const depth = pit ? 12 : 15;
    for (const dx of [0, depth / 2, depth]) {
      for (const z of [-9, 0, 9]) {
        if (!isClear(p, x + side * dx, z)) return;
      }
    }
    const y = (floor - p(0, 0)[1]) / track.scale;
    const rear = x + depth * side,
      centre = (x + rear) / 2;
    const l = -side * 9,
      r = side * 9;
    if (pit) {
      box(p, centre, y, 0, depth, 9.8 - y, 17.94, concrete);
      for (const [top, bottom, tile] of [
        [4.4, 0, garage],
        [9.48, 5.1, windows],
      ]) {
        const face = x - side * 0.03;
        artwork.face(
          p(face, top, l),
          p(face, top, r),
          p(face, bottom, l),
          p(face, bottom, r),
          tile,
        );
      }
      box(p, x, 4.39, 0, 3, 0.4, 18, steel);
      box(p, x - side * 1.52, 4.45, 0, 0.16, 0.28, 18, paint);
      box(p, centre - side * 1.5, 9.8, 0, depth + 3.6, 0.38, 18, silver);
      box(p, centre, 10.18, 0, 4, 1.15, 7, steel);
    } else {
      box(p, centre, y, 0, depth, 2.7 - y, 17.9, steel);
      artwork.face(
        p(rear, 11.4, l),
        p(rear, 11.4, r),
        p(x, 2.7, l),
        p(x, 2.7, r),
        seats,
      );
      solid.face(
        p(rear, 11.4, l),
        p(rear, 11.4, r),
        p(rear, 2.7, l),
        p(rear, 2.7, r),
        steel,
      );
      for (const z of [l, r]) {
        solid.face(
          p(rear, 11.4, z),
          p(x, 2.7, z),
          p(rear, 2.7, z),
          p(x, 2.7, z),
          steel,
        );
        box(p, rear, 2.7, z, 0.35, 12.7, 0.29, silver);
        box(p, x + side * 1.2, 2.7, z, 0.2, 12.7, 0.2, silver);
      }
      box(p, x, 2.5, 0, 0.24, 0.57, 18, concrete);
      box(p, centre - side * 0.7, 15.4, 0, depth + 3.7, 0.37, 18, concrete);
      box(p, x - side * 2.55, 15.13, 0, 0.18, 0.68, 18, paint);
      for (const z of [-6.5, 0, 6.5])
        box(p, centre, 15, z, depth + 3, 0.4, 0.2, steel);
    }
  }

  if (metres > 80) {
    bridge(32, true);
    for (let i = -7; i <= 10; i++) {
      venueBay(i * 18, 1, false);
      venueBay(i * 18, -1, true);
    }
    for (let s = 55; s < metres; s += 110) {
      floodlight(s, 1);
      floodlight(s + 10, -1);
    }
  }
  let lastTurn = -100;
  for (const station of track.route) {
    const s = station.offset / track.scale;
    if (
      Math.abs(station.curve) < 0.013 ||
      s - lastTurn < 215 ||
      s < 165 ||
      s > metres - 60
    )
      continue;
    const side = station.curve > 0 ? -1 : 1;
    for (let i = 0; i < 3; i++) {
      const { point: p, edge } = frameAt(track, s - 150 + i * 50);
      const x = edge(side) - side * 2.75;
      box(p, x, 0, 0, 0.13, 1.25, 0.14, steel);
      box(p, x, 0.61, 0, 1.81, 1.33, 0.12, concrete);
      artwork.face(
        p(x + 0.9, 1.93, -0.072),
        p(x - 0.9, 1.93, -0.072),
        p(x + 0.9, 0.62, -0.072),
        p(x - 0.9, 0.62, -0.072),
        markers[i],
      );
    }
    if (s > 325 && s < metres - 210) {
      for (let i = -3; i < 1; i++) venueBay(s + i * 18, side, false);
      if (s - lastTurn > 470) bridge(s - 205, false);
    }
    lastTurn = s;
  }

  const group = new THREE.Group();
  group.name = "Circuit infrastructure";
  group.add(
    solid.build(
      new THREE.MeshLambertMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      }),
    ),
    artwork.build(
      new THREE.MeshBasicMaterial({
        map: createAtlas(track),
        alphaTest: 0.41,
        alphaToCoverage: true,
        side: THREE.DoubleSide,
      }),
    ),
  );
  return group;
}
