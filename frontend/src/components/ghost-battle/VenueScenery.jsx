import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { venueProfile, venueRandom, venueSites } from "./venueProfile.js";

// Bake the entire scenic layer into one vertex-colour draw. The tiny scene
// in each mirror can reuse it without extra texture or light passes.
function buildVenue(track, profile, sites, light) {
  const positions = [],
    colors = [],
    indices = [];
  const palette = new Map();
  const random = venueRandom(profile.id);
  const night = light === "night",
    lit = night || light === "dusk";
  const { land, accent } = profile;
  const pearl = "#e7e4da",
    steel = "#68808e",
    dark = "#344657",
    glass = night ? "#23394b" : "#437188";
  const lamp = lit ? "#ffdaa0" : "#cedfe5";
  const tau = Math.PI * 2;
  let site;
  // Local +X follows the straight, +Z points away from the road.
  function face(color, ...points) {
    let c = palette.get(color);
    if (!c) {
      c = new THREE.Color(color);
      if (color === lamp && lit) c.multiplyScalar(night ? 3.6 : 1.6);
      if (color === accent && night) c.multiplyScalar(1.9);
      palette.set(color, c);
    }
    const k = positions.length / 3;
    const { nx, nz } = site;
    for (const [x, y, z] of points) {
      positions.push(
        site.x + (nz * x + nx * z) * track.scale,
        site.y + y * track.scale,
        site.z + (nz * z - nx * x) * track.scale,
      );
      colors.push(c.r, c.g, c.b);
    }
    indices.push(k, k + 1, k + 2);
    if (points.length === 4) indices.push(k, k + 2, k + 3);
  }
  function box(x, y, z, w, h, d, color, slant = 0) {
    const a = x - w / 2,
      b = x + w / 2,
      c = z - d / 2,
      e = z + d / 2,
      t = y + h;
    const p = [a, y, c],
      q = [b, y, c],
      r = [b, y, e],
      s = [a, y, e];
    const A = [a, t - slant, c],
      B = [b, t + slant, c],
      C = [b, t + slant, e],
      D = [a, t - slant, e];
    face(color, A, B, q, p);
    face(color, B, C, r, q);
    face(color, C, D, s, r);
    face(color, D, A, p, s);
    face(color, A, D, C, B);
    face(color, p, q, r, s);
  }
  // An extruded bar in the facade plane doubles as a truss or a slender spoke.
  function beam(x, y, u, v, z, w, d, color) {
    const f = w / (2 * Math.hypot(v - y, u - x)),
      a = (v - y) * f,
      b = (x - u) * f;
    const c = z - d / 2,
      e = z + d / 2;
    const P = [x + a, y + b, c],
      Q = [x - a, y - b, c],
      R = [u - a, v - b, c],
      S = [u + a, v + b, c];
    const E = [x + a, y + b, e],
      F = [x - a, y - b, e],
      G = [u - a, v - b, e],
      H = [u + a, v + b, e];
    face(color, P, Q, R, S);
    face(color, H, G, F, E);
    face(color, P, S, H, E);
    face(color, R, Q, F, G);
  }
  function drum(x, y, z, r, h, t, color, n = 9) {
    function edge(i) {
      const u = Math.sin((i * tau) / n),
        v = Math.cos((i * tau) / n);
      return [
        [x + u * r, y, z + v * r],
        [x + u * t, y + h, z + v * t],
      ];
    }
    let [a, b] = edge(0);
    for (let i = 1; i <= n; i++) {
      const [c, d] = edge(i);
      if (t > 0) {
        face(color, a, c, d, b);
        face(color, b, d, [x, y + h, z]);
      } else face(color, a, c, b);
      a = c;
      b = d;
    }
  }
  function wheel() {
    const v = (i, r) => [
      r * Math.sin((i * tau) / 32),
      36 + r * Math.cos((i * tau) / 32),
    ];
    for (const side of [-1, 1])
      beam(15 * side, site.floor, 0, 36, 0, 1.7, 5, steel);
    for (let i = 0; i < 32; i++) {
      const [x, y] = v(i, 30);
      for (const z of [-1.8, 1.8])
        beam(x, y, ...v(i + 1, 30), z, 0.85, 0.91, lit ? lamp : pearl);
      if (i % 2 === 0) {
        beam(0, 36, x, y, 0, 0.4, 0.5, pearl);
        box(x, y - 2, 0, 3.6, 3.2, 5, i % 4 === 0 ? accent : dark);
        box(x, y - 0.8, 0, 3.8, 1.2, 5.15, lamp);
      }
    }
    box(0, 33, 0, 6, 6, 7, accent);
  }
  function tower() {
    box(-6, site.floor, 0, 4, 66 - site.floor, 5, pearl);
    for (let i = 0; i < 9; i++) {
      const u = i * 7;
      beam(-3, u, 3, u + 7, 0, 0.7, 4, steel);
      beam(3, u, -3, u + 7, 0, 0.7, 4, pearl);
    }
    box(0, 62, 0, 18, 4, 14, glass);
    box(0, 62, 0, 20, 1, 16, pearl);
    for (let z = -7; z <= 7; z += 2) {
      beam(-9, site.floor, -9, 57, z, 0.78, 0.76, accent);
      beam(-9, 57, -4, 69, z, 0.88, 0.76, accent);
      beam(-4, 69, 14, 69, z, 0.91, 0.76, accent);
    }
  }
  function highrise(x, z, w, h, c) {
    const d = w * 0.8;
    box(x, site.floor, z, w, h - site.floor, d, c);
    const floors = Math.min(12, Math.floor(h / 4));
    for (let i = 1; i <= floors; i++) {
      const y = h - (i * (h - 3)) / floors;
      const tint = lit && random() > 0.63 ? lamp : glass;
      const left = x - w / 2 - 0.1,
        right = x + w / 2 + 0.1,
        front = z - d / 2 - 0.1,
        back = z + d / 2 + 0.1;
      for (const zz of [front, back])
        face(
          tint,
          [left, y, zz],
          [right, y, zz],
          [right, y + 1.6, zz],
          [left, y + 1.6, zz],
        );
      for (const xx of [left, right])
        face(
          tint,
          [xx, y, front],
          [xx, y, back],
          [xx, y + 1.6, back],
          [xx, y + 1.6, front],
        );
    }
    box(x, h, z, w * 0.48, 2, d * 0.48, steel);
  }
  function harbour() {
    box(0, site.floor, 0, 71, 0.08 - site.floor, 47, "#28627b");
    for (let i = -1; i <= 1; i++) {
      const x = 20 * i;
      box(x - 8, 0, 0, 2, 0.51, 42, "#a39883");
      box(x, 0, 0, 10, 2, 32, pearl);
      box(x, 2, 2, 9, 1.6, 22, glass);
      box(x, 3.6, 2, 10, 0.64, 24, pearl);
      box(x, 4, 4, 8, 1.9, 13, lamp);
      box(x, 6, 4, 8.8, 0.5, 15, pearl);
      box(x, 6.5, 5, 0.42, 9 + i * 4, 0.42, pearl);
      face(pearl, [x, 7, 4], [x, 16 + i * 4, 4], [x + 6, 7, 4]);
    }
  }
  function hill() {
    const high = land === "alpine",
      sand = land === "desert",
      dunes = land === "dunes";
    const h = (high ? 66 : sand ? 28 : dunes ? 16 : 24) * (0.65 + random());
    const slope = high
      ? "#405b51"
      : sand
        ? "#a17958"
        : dunes
          ? "#928969"
          : land === "ochre"
            ? "#8b7758"
            : "#637744";
    const ridge = high
      ? "#687571"
      : sand
        ? "#c49e76"
        : dunes
          ? "#b3a77c"
          : "#788154";
    const rings = [];
    for (let i = 0; i < 10; i++) {
      const a = (i * tau) / 11,
        u = Math.sin(a),
        v = Math.cos(a);
      const k = 0.87 + 0.13 * random();
      rings.push([
        [57 * u, site.floor, 57 * v],
        [u * 44 * k, 0.23 * h, v * 44 * k],
        [u * (sand ? 33 : 20) * k, h * k, v * (sand ? 33 : 20) * k],
      ]);
    }
    for (let i = 0; i < 10; i++) {
      const [a, b, c] = rings[i],
        [p, q, r] = rings[(i + 1) % 10];
      face(slope, a, p, q, b);
      face(ridge, b, q, r, c);
      face(ridge, c, r, [4, h * 1.12, 0]);
    }
  }
  function trees() {
    const alpine = land === "alpine";
    drum(0, site.floor, 0, 18, 1 - site.floor, 13, "#576542", 8);
    for (let i = 0; i < 5; i++) {
      const x = 10 * Math.sin((i * tau) / 5),
        z = 10 * Math.cos((i * tau) / 5);
      const h = 8 + random() * (alpine ? 17 : 12);
      const c = i % 2 === 0 ? "#354e3e" : "#455c3b";
      drum(x, 1, z, 0.65, h * 0.45, 0.48, "#625544", 4);
      if (alpine) drum(x, 3, z, 5, h, 0, c, 6);
      else {
        drum(x, h * 0.36, z, 2, h * 0.35, 5, c, 6);
        drum(
          x,
          h * 0.71,
          z,
          5,
          h * 0.36,
          0,
          i % 2 === 0 ? "#516737" : "#5e703e",
          6,
        );
      }
    }
  }
  function draw(kind) {
    const { floor } = site;
    switch (kind) {
      case "wheel":
        wheel();
        break;
      case "tower":
        tower();
        break;
      case "harbour":
        harbour();
        break;
      case "hill":
        hill();
        break;
      case "trees":
        trees();
        break;
      case "building": {
        const tall = land === "city",
          h = (tall ? 105 : 51) * (0.37 + random() * 0.82);
        highrise(
          0,
          0,
          16 + random() * 9,
          h,
          land === "riviera"
            ? "#d5bda4"
            : random() < 0.4
              ? "#8a9da8"
              : "#a6a69c",
        );
        break;
      }
      case "skyline":
      case "spires":
      case "skypark": {
        const park = kind === "skypark",
          spire = kind === "spires";
        for (const i of [-1, 0, 1]) {
          const x = (park ? 29 : 23) * i;
          const h = park
            ? 89
            : spire
              ? 114 - 28 * Math.abs(i) + i * 12
              : 47 + random() * 37;
          highrise(x, 0, 19, h, spire ? steel : pearl);
          if (spire) {
            drum(x, h, 0, 9, 18, 0, glass);
            box(x, h + 15, 0, 0.6, 9, 0.6, lamp);
          }
        }
        if (park) {
          box(0, 90, 0, 93, 5, 19, pearl);
          box(0, 95, 0, 94, 1, 18, lamp);
          box(0, 96, 0, 77, 2, 14, "#617761");
        }
        break;
      }
      case "tiers":
        drum(0, floor, 0, 9, 53 - floor, 10, glass, 16);
        for (let i = 0; i < 8; i++) {
          const y = 6 + i * 6;
          drum(0, y, 0, 13, 1.7, 15, pearl, 16);
          drum(0, y + 1.7, 0, 15, 0.7, 15, lamp, 16);
        }
        drum(0, 53, 0, 18, 5, 3, accent, 16);
        box(0, 58, 0, 0.62, 11, 0.62, steel);
        break;
      case "sphere": {
        const radius = 35;
        drum(0, floor, 0, 17, 9 - floor, 18, steel, 16);
        for (let i = 1; i < 12; i++) {
          const a = (i * Math.PI) / 12,
            b = a + Math.PI / 12;
          const y = 38 - radius * Math.cos(a);
          drum(
            0,
            y,
            0,
            radius * Math.sin(a),
            radius * (Math.cos(a) - Math.cos(b)),
            Math.max(0, radius * Math.sin(b)),
            i % 4 === 0 ? lamp : i % 3 === 0 ? accent : glass,
            24,
          );
        }
        break;
      }
      case "wind":
        {
          const x = 0;
          drum(x, floor, 0, 2.5, 40 - floor, 1.1, pearl);
          for (let j = 0; j < 3; j++) {
            const a = (j * tau) / 3;
            face(
              pearl,
              [x, 40, -1.5],
              [x + 21 * Math.cos(a), 40 + 21 * Math.sin(a), -1.5],
              [x - 3 * Math.sin(a), 40 + 3 * Math.cos(a), -1.5],
            );
          }
        }
        break;
      case "fortress":
        box(0, floor, 0, 56, 22 - floor, 21, "#b79c79");
        for (const x of [-26, 26]) {
          drum(x, floor, 0, 9, 28 - floor, 7, "#b9a281", 12);
          for (let j = 0; j < 10; j++) {
            const a = (j * tau) / 10;
            box(x + 6 * Math.cos(a), 28, 6 * Math.sin(a), 2, 2, 2, "#c9b691");
          }
        }
        for (let x = -15; x <= 15; x += 6) box(x, 12, 0, 1.7, 4, 21.6, dark);
        break;
      case "village":
        for (let i = -1; i <= 1; i++) {
          const x = i * 19,
            h = i === 0 ? 26 : 12;
          box(x, floor, 0, 15, h - floor, 13, "#d4bd9e");
          for (const side of [-1, 1]) {
            box(x + 4 * side, h, 0, 8, 2.6, 15, "#8c5140", -2.5 * side);
            box(x + 4 * side, h - 6, 0, 2.2, 3.2, 13.25, lit ? lamp : dark);
          }
          if (!i) drum(x, h + 4, 0, 6, 14, 0, dark, 4);
        }
        break;
      case "lattice":
        box(0, floor, 0, 66, 24 - floor, 28, glass);
        for (let i = -4; i <= 4; i++) {
          const x = i * 7,
            h = 30 - Math.abs(i) * 0.97;
          beam(x - 7, 4, x + 7, h, -16, 0.83, 1.1, lit ? lamp : pearl);
          beam(x + 7, 4, x - 7, h, -16, 0.83, 1.1, accent);
          box(x, h, 0, 7, 0.65, 34, pearl);
        }
        break;
      case "stadium":
        drum(0, floor, 0, 38, 24 - floor, 46, steel, 12);
        drum(0, 20, 0, 46, 4.5, 48, accent, 12);
        drum(0, 24.5, 0, 48, 0.95, 48, lamp, 12);
        for (const x of [-33, 33])
          for (const z of [-25, 25]) {
            box(x, floor, z, 2, 40 - floor, 2, pearl);
            beam(x, 39, x * 0.49, 25, z, 1.1, 1.2, pearl);
          }
        break;
      case "wing":
        box(0, floor, 0, 81, 18 - floor, 29, steel);
        for (const y of [4, 10, 16]) box(0, y, 0, 82, 3.7, 30, glass);
        for (const i of [-1, 0, 1]) {
          const x = 28 * i;
          box(x, 19, 0, 28, 5.4, 32, pearl, 5.2);
          beam(x - 14, 19, x + 14, 29, -16.3, 0.85, 1, accent);
        }
    }
  }
  for (site of sites) draw(site.kind);
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  mesh.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

export function VenueScenery({ track, sessionId, overview, light }) {
  const profile = useMemo(
    () => venueProfile(track, sessionId),
    [track, sessionId],
  );
  const sites = useMemo(() => venueSites(track, profile), [track, profile]);
  const geometry = useMemo(
    () => buildVenue(track, profile, sites, light),
    [track, profile, sites, light],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh
      name={"Scenery " + profile.id}
      geometry={geometry}
      visible={!overview}
    >
      <meshLambertMaterial vertexColors side={THREE.DoubleSide} />
    </mesh>
  );
}
