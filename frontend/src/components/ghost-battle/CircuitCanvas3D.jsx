import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { ErrorBoundary } from "../ErrorBoundary";
import { prepareMotion, poseAtTime } from "./replayMath";
import {
  prepareCircuit,
  surfaceGeometry,
  pavementTexture,
} from "./replayCircuit";
import { raceCar, releaseCar } from "./replayCars";
import "./replayScene.css";

function elapsed(motion, seconds) {
  return seconds - (motion.driver.start_offset_s || 0);
}

function Surface({ track }) {
  const surface = useMemo(() => surfaceGeometry(track), [track]);
  const grain = useMemo(pavementTexture, []);
  useEffect(
    () => () => {
      surface.dispose();
    },
    [surface],
  );
  useEffect(() => () => grain.dispose(), [grain]);
  const { scale, extent } = track;
  return (
    <>
      <mesh
        position={[0, extent.min.y - 0.8 * scale, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[2500, 2500]} />
        <meshStandardMaterial color="#565f4d" roughness={1} />
      </mesh>
      <mesh geometry={surface}>
        <meshStandardMaterial
          vertexColors
          map={grain}
          roughness={0.91}
          side={THREE.DoubleSide}
        />
      </mesh>
    </>
  );
}

function RacingCar({
  track,
  motion,
  selected,
  mode,
  readTime,
  focus,
  selectedPose,
}) {
  const detailed = selected && mode === "follow";
  const model = useMemo(
    () => raceCar(motion.driver, detailed),
    [motion.driver, detailed],
  );
  const group = useRef(null);
  const pose = useRef({});
  useEffect(() => () => releaseCar(model), [model]);

  useFrame(() => {
    if (!group.current) return;
    const local = elapsed(motion, readTime());
    group.current.visible =
      local >= 0 && !(motion.race && local > motion.driver.lap_time_s);
    if (!group.current.visible && !selected) return;
    const current = poseAtTime(motion.points, local, pose.current);
    const surface = track.nearest(current);
    // All competitors share the same reconstructed road surface, while their
    // horizontal displacement follows their own recorded racing line.
    const y = surface?.y ?? current.y;
    group.current.position.set(current.x, y + 0.025 * track.scale, current.z);
    group.current.rotation.set(current.pitch, current.yaw, 0, "YXZ");
    const displayScale =
      mode === "circuit"
        ? Math.max(1.16 * track.scale, track.length * 0.0038)
        : 1.16 * track.scale;
    model.scale.setScalar(displayScale);
    if (Number.isFinite(current.distance)) {
      for (const wheel of model.userData.wheels)
        wheel.rotation.x = current.distance / (1.16 * wheel.position.y);
    }
    if (selected) {
      const target = selectedPose.current || (selectedPose.current = {});
      target.x = current.x;
      target.y = y;
      target.z = current.z;
      target.yaw = current.yaw;
    }
  }, -2);
  return (
    <group
      ref={group}
      name={"replay-car-" + motion.driver.code}
      onClick={(event) => {
        if (event.delta > 4) return;
        event.stopPropagation();
        focus(motion.driver.code);
      }}
    >
      <primitive object={model} dispose={null} />
    </group>
  );
}

function CameraRig({ track, mode, selectedPose, focusCode }) {
  const { camera, size, invalidate } = useThree();
  const orbit = useRef(null);
  const vectors = useMemo(
    () => ({
      aim: new THREE.Vector3(),
      position: new THREE.Vector3(),
      center: new THREE.Vector3(),
      span: new THREE.Vector3(),
    }),
    [],
  );
  const last = useRef(null);
  useLayoutEffect(() => {
    last.current = null;
    const { center, span } = vectors;
    track.extent.getCenter(center);
    track.extent.getSize(span);
    camera.near = Math.max(0.002, track.scale * 0.08);
    camera.far = Math.max(1500, span.length() * 12);
    if (mode === "circuit") {
      const halfFov = THREE.MathUtils.degToRad(camera.fov * 0.5);
      const aspect = size.width / Math.max(1, size.height);
      let xx = 0,
        xz = 0,
        zz = 0;
      for (const p of track.route) {
        const x = p.x - center.x,
          z = p.z - center.z;
        xx += x * x;
        xz += x * z;
        zz += z * z;
      }
      const roll = 0.5 * Math.atan2(2 * xz, xx - zz);
      const eye = new THREE.Vector3(
        -Math.sin(roll) * 0.57,
        1,
        Math.cos(roll) * 0.57,
      ).normalize();
      const right = new THREE.Vector3()
        .crossVectors(camera.up, eye)
        .normalize();
      const up = new THREE.Vector3().crossVectors(eye, right);
      const relative = new THREE.Vector3();
      let distance = 0;
      for (const p of track.route) {
        relative.copy(p).sub(center);
        distance = Math.max(
          distance,
          relative.dot(eye) +
            Math.max(
              Math.abs(relative.dot(right)) / (Math.tan(halfFov) * aspect),
              Math.abs(relative.dot(up)) / Math.tan(halfFov),
            ),
        );
      }
      camera.position.copy(center).addScaledVector(eye, distance * 1.2);
      orbit.current?.target.copy(center);
      camera.lookAt(center);
      orbit.current?.update();
    }
    camera.updateProjectionMatrix();
    invalidate();
  }, [
    track,
    camera,
    size.width,
    size.height,
    mode,
    focusCode,
    invalidate,
    vectors,
  ]);

  useFrame((_, delta) => {
    const pose = selectedPose.current;
    if (mode !== "follow" || !pose) return;
    const { aim, position } = vectors;
    const { x, y, z, yaw } = pose,
      scale = track.scale;
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    // Follow the current measured position exactly; damp only the camera heading.
    const prior = last.current;
    const jump =
      prior &&
      (Math.hypot(x - prior.x, z - prior.z) > 45 * scale || delta > 0.4);
    const blend = prior && !jump ? 1 - Math.exp(-10 * Math.min(delta, 0.1)) : 1;
    let heading = yaw;
    if (prior && !jump)
      heading =
        prior.heading +
        Math.atan2(
          Math.sin(yaw - prior.heading),
          Math.cos(yaw - prior.heading),
        ) *
          blend;
    const hx = Math.sin(heading),
      hz = Math.cos(heading);
    const lateral = 4.2;
    position.set(
      x + (-hx * 12 + hz * lateral) * scale,
      y + 5.8 * scale,
      z + (-hz * 12 - hx * lateral) * scale,
    );
    aim.set(x + sin * 3.3 * scale, y + 0.7 * scale, z + cos * 3.3 * scale);
    camera.position.copy(position);
    camera.lookAt(aim);
    last.current = { heading, x, z };
  }, -1);
  return mode === "circuit" ? (
    <OrbitControls
      ref={orbit}
      makeDefault
      enableDamping={false}
      minDistance={track.scale * 10}
      maxDistance={track.length * 2}
      maxPolarAngle={Math.PI * 0.47}
    />
  ) : null;
}

function TrackMap({
  track,
  motions,
  selected,
  readTime,
  currentTime,
  isPlaying,
  mini = false,
}) {
  const nodes = useRef(new Map());
  const route = track.route;
  const path = useMemo(
    () =>
      route
        .map((p, i) => (i ? "L" : "M") + p.x.toFixed(2) + " " + p.z.toFixed(2))
        .join(" "),
    [route],
  );
  const size = track.extent.getSize(new THREE.Vector3());
  const pad = Math.max(size.x, size.z) * 0.1;
  const marker = Math.max(size.x, size.z) * (mini ? 0.066 : 0.045);
  const view = [
    track.extent.min.x - pad,
    track.extent.min.z - pad,
    size.x + 2 * pad,
    size.z + 2 * pad,
  ].join(" ");
  useLayoutEffect(() => {
    let raf = 0;
    const pose = {};
    function draw() {
      for (const motion of motions) {
        const local = elapsed(motion, readTime());
        const el = nodes.current.get(motion.driver.code);
        if (!el) continue;
        const visible =
          local >= 0 && (!motion.race || local <= motion.driver.lap_time_s);
        el.setAttribute("opacity", visible ? "1" : "0");
        poseAtTime(motion.points, local, pose);
        el.setAttribute(
          "transform",
          "translate(" +
            pose.x +
            " " +
            pose.z +
            ") rotate(" +
            (-pose.yaw * 180) / Math.PI +
            ")",
        );
      }
      if (isPlaying) raf = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(raf);
  }, [motions, readTime, currentTime, isPlaying]);
  const code = (d) => d.driver.code;
  const displayed = mini
    ? motions.filter((m) => code(m) === selected)
    : [...motions].sort(
        (a, b) => Number(code(a) === selected) - Number(code(b) === selected),
      );
  return (
    <svg
      className={mini ? "replay-inset" : "replay-plan"}
      viewBox={view}
      role="img"
      aria-label={
        mini
          ? "Focused car on recorded circuit layout"
          : "Car positions on the recorded circuit"
      }
    >
      <path
        d={path}
        fill="none"
        stroke="var(--quiet)"
        strokeWidth={mini ? marker * 0.38 : marker * 0.28}
        strokeLinejoin="round"
      />
      {displayed.map((m) => (
        <g
          key={code(m)}
          ref={(el) => {
            if (el) nodes.current.set(code(m), el);
            else nodes.current.delete(code(m));
          }}
        >
          <g
            transform={"scale(" + marker + ")"}
            fill={m.driver.team_color || "#e2a26f"}
            stroke="var(--ink)"
            strokeWidth=".065"
          >
            <path d="M-.42 -.48 H.42 V-.25 H.25 L.12 .75 H-.12 L-.25 -.25 H-.42 Z" />
            <path d="M-.47 .3 H.47 V.45 H-.47 Z M-.47 -.5 H.47 V-.26 H-.47 Z" />
          </g>
        </g>
      ))}
    </svg>
  );
}

function Scene({
  track,
  motions,
  selected,
  focus,
  mode,
  readTime,
  isPlaying,
  onLost,
}) {
  const selectedPose = useRef(null);
  const { gl } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (e) => {
      e.preventDefault();
      onLost();
    };
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [gl, onLost]);
  return (
    <>
      <color attach="background" args={["#a9b1a6"]} />
      {mode === "follow" && (
        <fog
          attach="fog"
          args={["#a9b1a6", track.scale * 140, track.scale * 620]}
        />
      )}
      <hemisphereLight args={["#f7efe0", "#b6bead", 2.2]} />
      <directionalLight position={[40, 85, -30]} intensity={2.3} />
      <Surface track={track} />
      {motions.map((motion) => (
        <RacingCar
          key={motion.driver.code}
          {...{ track, motion, mode, readTime, focus, selectedPose }}
          selected={selected === motion.driver.code}
        />
      ))}
      <CameraRig {...{ track, mode, selectedPose }} focusCode={selected} />
      <FrameOnChange {...{ readTime, isPlaying }} />
    </>
  );
}
function FrameOnChange({ readTime, isPlaying }) {
  const { invalidate } = useThree();
  useLayoutEffect(() => {
    invalidate();
  }, [readTime, isPlaying, invalidate]);
  return null;
}

export function CircuitCanvas3D({
  circuit,
  drivers = [],
  currentTime = 0,
  clockRef,
  isPlaying = false,
  focusCode,
  onFocusChange,
  raceMode = false,
}) {
  const [mode, setMode] = useState("follow"),
    [localFocus, setLocalFocus] = useState(null),
    [lost, setLost] = useState(false);
  const motions = useMemo(
    () =>
      drivers
        .map((driver) => ({
          driver,
          points: prepareMotion(driver.telemetry, driver.car_samples),
          race: raceMode || drivers.some((d) => d.start_offset_s > 0),
        }))
        .filter((m) => m.points.length),
    [drivers, raceMode],
  );
  const track = useMemo(
    () => prepareCircuit(circuit, motions),
    [circuit, motions],
  );
  const selected =
    motions.find((m) => m.driver.code === (focusCode || localFocus))?.driver
      .code || motions[0]?.driver.code;
  const focus = useCallback(
    (code) => {
      setLocalFocus(code);
      onFocusChange?.(code);
    },
    [onFocusChange],
  );
  const readTime = useCallback(
    () => clockRef?.current ?? currentTime,
    [clockRef, currentTime],
  );
  const onLost = useCallback(() => setLost(true), []);
  if (!track || !selected)
    return (
      <section className="replay-unavailable" role="status">
        A measured circuit and position trace are required for this replay.
      </section>
    );
  const map = (
    <TrackMap
      {...{ track, motions, selected, readTime, currentTime, isPlaying }}
    />
  );
  const fallback = (
    <div className="replay-fallback">
      {map}
      <p>
        3D graphics are unavailable on this device. Showing recorded car
        positions.
      </p>
    </div>
  );
  const driver = motions.find((m) => m.driver.code === selected).driver;
  return (
    <section className="replay-view" aria-label="Race replay camera">
      <div className="replay-bar">
        <div className="replay-modes" role="group" aria-label="Camera view">
          {[
            ["follow", "Chase"],
            ["circuit", "Circuit"],
            ["map", "2D"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <label>
          <span>Follow</span>
          <select
            aria-label="Follow driver"
            value={selected}
            onChange={(e) => focus(e.target.value)}
          >
            {motions.map(({ driver: d }) => (
              <option key={d.code} value={d.code}>
                {d.code}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="battle-canvas replay-stage" data-camera={mode}>
        {mode === "map" ? (
          map
        ) : lost ? (
          fallback
        ) : (
          <ErrorBoundary fallback={fallback}>
            <Canvas
              frameloop={isPlaying ? "always" : "demand"}
              dpr={[1, 1.5]}
              gl={{ antialias: true, powerPreference: "high-performance" }}
              camera={{
                position: [3, 8, -15],
                fov: 43,
                near: 0.005,
                far: 2000,
              }}
              fallback={fallback}
            >
              <Scene
                {...{
                  track,
                  motions,
                  selected,
                  focus,
                  mode,
                  readTime,
                  isPlaying,
                  onLost,
                }}
              />
            </Canvas>
          </ErrorBoundary>
        )}
        {mode === "follow" && !lost && (
          <TrackMap
            {...{ track, motions, selected, readTime, currentTime, isPlaying }}
            mini
          />
        )}
        <div className="replay-camera-caption">
          <small>
            {mode === "follow"
              ? "CHASE CAMERA"
              : mode === "circuit"
                ? "CIRCUIT CAMERA"
                : "CIRCUIT MAP"}
          </small>
          <strong>
            {mode === "follow" ? driver.name || driver.code : circuit.name}
          </strong>
          <span>
            {mode === "follow"
              ? driver.team_name
              : mode === "circuit"
                ? "Drag to orbit · Scroll to zoom"
                : "Recorded position traces"}
          </span>
        </div>
      </div>
    </section>
  );
}
