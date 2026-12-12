import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { poseAtTime, sampleAtTime } from "./replayMath";

// Draw the sampled trajectory as a ribbon at true lateral positions. The
// floor height is shared with cars so a ribbon follows the same hills.
function ribbon(track, motion, colour, filtered) {
  const vertices = [],
    indices = [],
    colors = [];
  const line = new THREE.Color(colour);
  const brake = new THREE.Color("#f34436");
  const samples = motion.driver.car_samples?.length
    ? motion.driver.car_samples
    : motion.driver.telemetry;
  const pose = {};
  const { points } = motion;
  let previous;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i],
      b = points[i + 1],
      dt = b.t - a.t;
    if (
      dt > 3 ||
      motion.driver.quality?.gaps?.some(
        ([start, end]) => a.t < end && b.t > start,
      )
    ) {
      previous = null;
      continue;
    }
    const n = Math.max(
      1,
      Math.min(
        22,
        Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (3 * track.scale)),
      ),
    );
    for (let k = 0; k <= n; k++) {
      if (k === 0 && previous != null) continue;
      const t = a.t + (dt * k) / n;
      const p = poseAtTime(points, t, pose);
      const ground = track.nearest(p);
      if (!ground) {
        previous = null;
        continue;
      }
      const braking = sampleAtTime(samples, t)?.br;
      const shade = braking ? brake : line;
      const half = track.scale * (braking ? 0.24 : 0.13);
      const x = half * Math.cos(p.yaw),
        z = -half * Math.sin(p.yaw);
      const y = ground.y + track.scale * (filtered ? 0.039 : 0.06);
      const id = vertices.length / 3;
      vertices.push(p.x - x, y, p.z - z, p.x + x, y, p.z + z);
      colors.push(shade.r, shade.g, shade.b, shade.r, shade.g, shade.b);
      if (previous != null && (!filtered || i % 2 === 0)) {
        indices.push(previous, previous + 1, id, id, previous + 1, id + 1);
      }
      previous = id;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function RacingTrace({ track, motion, second = false }) {
  const geometry = useMemo(
    () => ribbon(track, motion, second ? "#f8c250" : "#64d6ee", second),
    [track, motion, second],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry}>
      <meshBasicMaterial
        vertexColors
        side={THREE.DoubleSide}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}
