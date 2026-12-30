import { useEffect, useLayoutEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { surfaceGeometry, pavementTexture, groundColor } from "./replayCircuit";
import { buildTrackside } from "./trackside";
import { VenueScenery } from "./VenueScenery";

// One low-cost panorama supplies the horizon and the highlights reflected by
// the paintwork. No external assets or per-frame reflection probes.
function daylight(mode, wet) {
  const sky = document.createElement("canvas");
  sky.width = 1024;
  sky.height = 512;
  const ctx = sky.getContext("2d");
  const light = ctx.createLinearGradient(0, 0, 0, 512);
  const night = mode === "night",
    dusk = mode === "dusk";
  const palette =
    wet && !night
      ? [
          "#344050",
          "#657685",
          "#a8b5be",
          dusk ? "#d2a993" : "#c6ced5",
          "#626e76",
          "#283441",
        ]
      : night
        ? ["#090e19", "#121f36", "#203450", "#40576f", "#314456", "#1d2631"]
        : dusk
          ? ["#213a56", "#657895", "#d4946d", "#ffdc9f", "#906d55", "#443c41"]
          : ["#395a80", "#7da5cd", "#c3daea", "#eee7d4", "#918f87", "#343b42"];
  [0, 0.34, 0.465, 0.5, 0.51, 1].forEach((v, i) =>
    light.addColorStop(v, palette[i]),
  );
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 1024, 512);
  let seed = 71;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // Wisps near the horizon and a distant, continuous ridgeline.
  for (let i = 0; i < (wet ? 98 : 36); i++) {
    const x = random() * 1024,
      y = 157 + random() * 92;
    for (let j = 0; j < 16; j++) {
      ctx.fillStyle = wet
        ? "rgba(24,39,53,0.055)"
        : night
          ? "rgba(183,202,222,0.008)"
          : "rgba(255,251,241,0.045)";
      ctx.beginPath();
      ctx.ellipse(
        x + random() * 62 - 31,
        y + random() * 3,
        3 + random() * (wet ? 43 : 17),
        0.4 + random() * (wet ? 7 : 2),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  for (let layer = 0; layer < 3; layer++) {
    ctx.fillStyle = (
      night
        ? ["#25354c", "#213044", "#1c2a40"]
        : dusk
          ? ["#a47f72", "#775f63", "#544c5d"]
          : ["#c3c8c9", "#b0b9bd", "#99a3a6"]
    )[layer];
    ctx.beginPath();
    ctx.moveTo(0, 270);
    for (let i = 0; i <= 1024; i += 2) {
      const t = (i / 1024) * Math.PI * 2;
      const undulation =
        2.8 * Math.sin(8 * t + layer) +
        1.5 * Math.sin(14 * t) +
        Math.sin(29 * t + layer);
      ctx.lineTo(i, 249 + layer * 3 + undulation + random());
    }
    ctx.lineTo(1024, 270);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(sky);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// A repeating, seamless set of low-frequency patches breaks up the flat colour
// of the infield in the circuit camera. This is scenery, not elevation data.
function infield(track) {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  const grass = groundColor(track) === "#617748";
  let seed = 156;
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const i = (row * n + col) * 4,
        x = (col * Math.PI * 2) / n,
        z = (row * Math.PI * 2) / n;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const mottling =
        7 * Math.sin(2 * x + Math.sin(3 * z)) +
        5 * Math.sin(4 * z + Math.cos(3 * x)) +
        4 * Math.sin(11 * x + 6 * z);
      const variation = grass
        ? 12 * Math.sign(Math.sin(10 * x + 3 * z))
        : 4 * Math.sin(x - 7 * z);
      const value = Math.min(
        255,
        223 + mottling + variation + 23 * (seed / 4294967296 - 0.5),
      );
      data[i] = data[i + 1] = data[i + 2] = value;
      data[i + 3] = 255;
    }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.repeat.setScalar(
    (Math.max(track.length / track.scale, 4500) * 3) / 490,
  );
  texture.needsUpdate = true;
  return texture;
}

function disposeSet(group) {
  const materials = new Set();
  group.traverse((o) => {
    o.geometry?.dispose();
    if (o.material) [o.material].flat().forEach((m) => materials.add(m));
  });
  materials.forEach((m) => {
    m.map?.dispose();
    m.dispose();
  });
}

export function ReplayWorld({
  track,
  overview,
  light = "day",
  wet,
  sessionId,
}) {
  const { scene } = useThree();
  const surface = useMemo(() => surfaceGeometry(track), [track]);
  const stands = useMemo(() => buildTrackside(track), [track]);
  const grain = useMemo(pavementTexture, []);
  const terrain = useMemo(() => infield(track), [track]);
  const sky = useMemo(() => daylight(light, wet), [light, wet]);
  const night = light === "night",
    dusk = light === "dusk";
  useEffect(() => () => disposeSet(stands), [stands]);
  useEffect(() => () => surface.dispose(), [surface]);
  useEffect(() => () => grain.dispose(), [grain]);
  useEffect(() => () => terrain.dispose(), [terrain]);
  useLayoutEffect(() => {
    scene.background = sky;
    scene.environment = sky;
    scene.environmentIntensity = night ? 1.25 : dusk ? 0.74 : 0.58;
    return () => {
      scene.background = null;
      scene.environment = null;
      sky.dispose();
    };
  }, [scene, sky, night, dusk]);
  const { scale, extent } = track;
  const span = Math.max(track.length, 4500 * scale);
  return (
    <>
      {!overview && (
        <fog
          attach="fog"
          args={[
            night ? "#233145" : wet ? "#acb8c1" : dusk ? "#b5998d" : "#d2d6d5",
            (wet ? 32 : 72) * scale,
            (wet ? 265 : night ? 370 : 545) * scale,
          ]}
        />
      )}
      <hemisphereLight
        args={["#dceaff", night ? "#404550" : "#ad9e92", night ? 0.44 : 1.25]}
      />
      <directionalLight
        position={dusk ? [35, 20, -28] : [35, 55, -28]}
        color={night ? "#c2d7f4" : dusk ? "#ffbc8a" : "#fff3dc"}
        intensity={night ? 1.08 : wet ? 0.96 : dusk ? 2.7 : 2.25}
      />
      <directionalLight
        position={[-44, 13, 40]}
        color="#dbe6ff"
        intensity={night ? 1.26 : 0.58}
      />
      <mesh
        position={[0, extent.min.y - 0.8 * scale, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[span * 3, span * 3]} />
        <meshStandardMaterial
          color={groundColor(track)}
          map={terrain}
          roughness={1}
        />
      </mesh>
      <mesh geometry={surface}>
        <meshStandardMaterial
          vertexColors
          map={grain}
          color={wet ? "#9fa9b3" : "#ffffff"}
          roughness={wet ? 0.24 : 0.92}
          metalness={wet ? 0.16 : 0}
          envMapIntensity={wet ? 1.5 : 1}
          side={THREE.DoubleSide}
        />
      </mesh>
      <primitive object={stands} dispose={null} />
      <VenueScenery {...{ track, light, overview, sessionId }} />
    </>
  );
}
