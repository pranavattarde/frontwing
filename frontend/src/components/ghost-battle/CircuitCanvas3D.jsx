import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ErrorBoundary } from "../ErrorBoundary";
import { prepareMotion, poseAtTime, sampleAtTime } from "./replayMath";
import { prepareCircuit } from "./replayCircuit";
import { raceCar, releaseCar } from "./replayCars";
import { ReplayWorld } from "./ReplayWorld";
import { ReplayCamera } from "./ReplayCamera";
import "./replayScene.css";

function elapsed(motion, clock) {
  const driver = motion.driver;
  return driver.timeAtDistance
    ? driver.timeAtDistance(clock)
    : clock - (driver.start_offset_s || 0);
}

function RacingCar({
  track,
  motion,
  selected,
  mode,
  readTime,
  focus,
  selectedPose,
  smallField,
}) {
  const detailed = mode !== "circuit" && (selected || smallField);
  const model = useMemo(
    () => raceCar(motion.driver, detailed),
    [motion.driver, detailed],
  );
  const materials = useMemo(() => {
    const items = new Set();
    model.traverse(({ material }) => {
      if (material) items.add(material);
    });
    return [...items].map((m) => ({
      m,
      transparent: m.transparent,
      base: m.opacity,
    }));
  }, [model]);
  const group = useRef(null);
  const pose = useRef({});
  useEffect(() => () => releaseCar(model), [model]);
  useFrame(
    ({ camera }) => {
      const car = group.current;
      if (!car) return;
      const local = elapsed(motion, readTime());
      car.visible =
        local >= 0 && !(motion.race && local > motion.driver.lap_time_s);
      if (!car.visible && !selected) return;
      const p = poseAtTime(motion.points, local, pose.current);
      const surface = track.nearest(p);
      const { scale } = track;
      const seg = surface?.segment;
      const pitch = seg ? -Math.atan2(seg.q.y - seg.p.y, seg.len) : p.pitch;
      const y = (surface?.y ?? p.y) + 0.012 * scale;
      car.position.set(p.x, y, p.z);
      car.rotation.set(pitch, p.yaw, 0, "YXZ");
      const overview = mode === "circuit";
      model.scale.setScalar(
        overview
          ? Math.max(
              1.16 * scale,
              Math.min(
                track.length * 0.0038,
                camera.position.distanceTo(car.position) * 0.005,
              ),
            )
          : 1.16 * scale,
      );
      const curvature = seg
        ? THREE.MathUtils.lerp(seg.p.curve, seg.q.curve, surface.u)
        : 0;
      const steering = THREE.MathUtils.clamp(
        Math.atan(3.2 * curvature),
        -0.43,
        0.43,
      );
      for (const wheel of model.userData.wheels) {
        if (Number.isFinite(p.distance))
          wheel.rotation.x = p.distance / (1.16 * wheel.position.y);
        if (wheel.position.z > 0) wheel.rotation.y = steering;
      }
      if (selected) {
        const target = selectedPose.current || (selectedPose.current = {});
        Object.assign(target, {
          x: p.x,
          y,
          z: p.z,
          yaw: p.yaw,
          pitch,
          rotation: car.quaternion,
          time: local,
        });
      }
      // These are independent laps. Let cars pass through one another without
      // inventing a side-by-side line or cutting away from the followed driver.
      let opacity = 1;
      if (!selected && !overview && selectedPose.current) {
        const target = selectedPose.current;
        const gap =
          Math.hypot(p.x - target.x, y - target.y, p.z - target.z) / scale;
        const lens = car.position.distanceTo(camera.position) / scale;
        opacity = Math.min(
          THREE.MathUtils.smoothstep(lens, 1.6, 4.8),
          0.12 + 0.88 * THREE.MathUtils.smoothstep(gap, 1.5, 5.6),
        );
      }
      for (const { m, transparent, base } of materials) {
        m.opacity = base * opacity;
        m.transparent = transparent || opacity < 1;
      }
    },
    selected ? -4 : -2,
  );
  return (
    <group
      ref={group}
      name={"replay-car-" + motion.driver.code}
      onClick={(e) => {
        if (e.delta > 4) return;
        e.stopPropagation();
        focus(motion.driver.code);
      }}
    >
      <primitive object={model} dispose={null} />
    </group>
  );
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
  const across = size.z > size.x * 1.1;
  const pad = Math.max(size.x, size.z) * (mini ? 0.1 : 0.125);
  const marker = Math.max(size.x, size.z) * (mini ? 0.096 : 0.052);
  const view = [
    (across ? -track.extent.max.z : track.extent.min.x) - pad,
    (across ? track.extent.min.x : track.extent.min.z) - pad,
    (across ? size.z : size.x) + 2 * pad,
    (across ? size.x : size.z) + 2 * pad,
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
          "translate(" + pose.x + " " + pose.z + ")",
        );
        el.firstElementChild.setAttribute(
          "transform",
          "rotate(" + (-pose.yaw * 180) / Math.PI + ") scale(" + marker + ")",
        );
      }
      if (isPlaying) raf = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(raf);
  }, [motions, readTime, currentTime, isPlaying]);
  const code = (d) => d.driver.code;
  const displayed = [...motions].sort(
    (a, b) => Number(code(a) === selected) - Number(code(b) === selected),
  );
  return (
    <svg
      className={mini ? "replay-inset" : "replay-plan"}
      viewBox={view}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={
        mini
          ? "Focused car on recorded circuit layout"
          : "Car positions on the recorded circuit"
      }
    >
      <g transform={across ? "rotate(90)" : undefined}>
        <path
          d={path}
          fill="none"
          stroke={mini ? "#e1e4ef" : "var(--muted)"}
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
              fill={
                mini && selected === code(m)
                  ? "#ff4940"
                  : m.driver.team_color || "#e2a26f"
              }
              stroke="var(--ink)"
              strokeWidth=".065"
            >
              <path d="M-.32 -.65H.32V-.52L.1 -.46L.23 -.1L.12 .1L.06 .52H.33V.65H-.33V.52H-.06L-.12 .1L-.23 -.1L-.1 -.46L-.32 -.52Z" />
              <path
                fill="#191e27"
                stroke="none"
                d="M-.34-.47h.19v.29h-.19zm.49 0h.19v.29h-.19zM-.3.22h.15v.22h-.15zm.45 0H.3v.22H.15z"
              />
            </g>
            {!mini && (motions.length === 2 || code(m) === selected) && (
              <g
                transform={
                  "rotate(" +
                  (across ? -90 : 0) +
                  ") scale(" +
                  marker +
                  ") translate(0 " +
                  (selected === code(m) ? -1.18 : 1.18) +
                  ")"
                }
              >
                <rect
                  x="-.96"
                  y="-.4"
                  width="1.92"
                  height=".8"
                  fill={selected === code(m) ? "var(--ink)" : "var(--paper)"}
                  stroke="var(--ink)"
                  strokeWidth=".04"
                />
                <text
                  textAnchor="middle"
                  y=".2"
                  fontWeight="700"
                  fontSize={code(m).length > 4 ? ".45" : ".61"}
                  fill={selected === code(m) ? "var(--paper)" : "var(--ink)"}
                >
                  {code(m)}
                </text>
              </g>
            )}
          </g>
        ))}
      </g>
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
  controls,
}) {
  const selectedPose = useRef(null);
  const { gl, invalidate } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    function lost(e) {
      e.preventDefault();
      onLost();
    }
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [gl, onLost]);
  useLayoutEffect(() => {
    invalidate();
  }, [readTime, isPlaying, invalidate]);
  return (
    <>
      <ReplayWorld track={track} overview={mode === "circuit"} />
      {motions.map((motion) => (
        <RacingCar
          key={motion.driver.code}
          {...{ track, motion, mode, readTime, focus, selectedPose }}
          smallField={motions.length <= 4}
          selected={selected === motion.driver.code}
        />
      ))}
      <ReplayCamera
        {...{ track, mode, selectedPose, controls }}
        focusCode={selected}
      />
    </>
  );
}

const views = [
  ["follow", "Chase"],
  ["onboard", "Onboard"],
  ["circuit", "Circuit"],
  ["map", "2D"],
];

function CameraTools({ controls, mode }) {
  return (
    <div className="camera-tools" role="group" aria-label="Camera controls">
      {[
        ["Zoom in", "+", 1.2],
        ["Zoom out", "−", 1 / 1.2],
        ["Reset camera", "Reset", 0],
      ].map(([label, text, factor]) => (
        <button
          type="button"
          key={label}
          title={label}
          aria-label={label}
          onClick={() => controls.current?.(factor ? "zoom" : "reset", factor)}
        >
          {text}
        </button>
      ))}
      <span>
        {mode === "follow"
          ? "Drag to orbit"
          : mode === "onboard"
            ? "T-cam"
            : "Drag to pan · Zoom at pointer"}
      </span>
    </div>
  );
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
  const controls = useRef(null);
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
  const focused = motions.find((m) => m.driver.code === selected);
  const driver = focused.driver;
  const reading = sampleAtTime(
    driver.car_samples?.length ? driver.car_samples : driver.telemetry,
    elapsed(focused, currentTime),
  );
  const close = mode === "follow" || mode === "onboard";
  return (
    <section className="replay-view" aria-label="Race replay camera">
      <div className="replay-bar">
        <div className="replay-modes" role="group" aria-label="Camera view">
          {views.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              onClick={() =>
                mode === key ? controls.current?.("reset") : setMode(key)
              }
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
                {d.label || d.code}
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
              fallback="Select 2D for the circuit map."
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
                  controls,
                }}
              />
            </Canvas>
          </ErrorBoundary>
        )}
        {close && !lost && (
          <TrackMap
            {...{ track, motions, selected, readTime, currentTime, isPlaying }}
            mini
          />
        )}
        {mode !== "map" && !lost && <CameraTools {...{ controls, mode }} />}
        {close && !lost && (
          <div className="replay-hud" aria-hidden="true">
            <strong>{driver.label || driver.code}</strong>
            {Number.isFinite(reading?.s) && (
              <span>
                <b>{Math.round(reading.s)}</b> km/h
              </span>
            )}
            {Number.isFinite(reading?.g) && (
              <span>
                G <b>{reading.g}</b>
              </span>
            )}
            {Number.isFinite(reading?.th) && (
              <i
                className={reading.br ? "braking" : ""}
                style={{ "--pedal": (reading.br ? 100 : reading.th) + "%" }}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
