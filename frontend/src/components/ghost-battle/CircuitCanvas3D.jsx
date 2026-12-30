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
import { poseAtTime, sampleAtTime } from "./replayMath";
import { kerbContact } from "./replayCircuit";
import { useReplayField } from "./useReplayField";
import { HelmetVisor } from "./HelmetVisor";
import { WetTrackEffects } from "./WetTrackEffects";
import { sessionWeather, weatherLabel } from "../../lib/sessionWeather";
import { CockpitMirrors } from "./CockpitMirrors";
import { pixelRatio, resolutionGovernor } from "./replayPerformance";
import { headAtTime } from "./cockpitMotion";
import {
  CockpitControls,
  cockpitNote,
  useCockpitControls,
} from "./CockpitControls";
import { raceCar, releaseCar } from "./replayCars";
import { loadReplayChassis, replayCar } from "./replayChassis";
import { prepareKinematics, wheelsAtTime } from "./replayKinematics";
import { ReplayWorld } from "./ReplayWorld";
import { ReplayCamera } from "./ReplayCamera";
import { ReplayFullscreen } from "./ReplayFullscreen";
import { ReplaySplit } from "./ReplaySplit";
import { RacingTrace } from "./RacingTrace";
import {
  elapsed,
  activeAt,
  carSeparation,
  directedDriver,
} from "./replayDirection";
import "./replayScene.css";

// Decode each required resolution once per WebGL context. A blocked or
// interrupted model download leaves the procedural replay fully playable.
function useChassis(enabled, lite) {
  const [chassis, setChassis] = useState(null);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (!enabled) {
      setChassis(null);
      return;
    }
    const request = new AbortController();
    let asset;
    loadReplayChassis(lite, request.signal)
      .then((result) => {
        if (request.signal.aborted) return result.dispose();
        asset = result;
        setChassis(asset);
        invalidate();
      })
      .catch((error) => {
        if (!request.signal.aborted)
          console.warn("Using the fallback replay car", error);
      });
    return () => {
      request.abort();
      asset?.dispose();
    };
  }, [enabled, lite, invalidate]);
  return enabled ? chassis : null;
}

function RacingCar({
  track,
  motion,
  selected,
  mode,
  readTime,
  focus,
  selectedPose,
  chassis,
  light,
  cockpit,
  headMotion,
  engine,
  audible,
  field,
  models,
}) {
  const { driver, points } = motion;
  const code = driver.driver_code || driver.code;
  const number = driver.number ?? driver.driver_number;
  const { team_color, team_name, compound } = driver;
  const model = useMemo(() => {
    const identity = { code, number, team_color, team_name, compound };
    return chassis ? replayCar(chassis, identity) : raceCar(identity, false);
  }, [chassis, code, number, team_color, team_name, compound]);
  const kinematics = useMemo(
    () => motion.kinematics ?? prepareKinematics(driver, points, track.scale),
    [driver, points, track.scale, motion.kinematics],
  );
  const wheels = useRef({});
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
  useLayoutEffect(() => {
    const map = models.current;
    map.set(motion.driver.code, group.current);
    return () => map.delete(motion.driver.code);
  }, [models, motion.driver.code]);
  const pose = useRef({});
  const head = useRef({});
  useEffect(
    () => () => {
      if (model.userData.release) model.userData.release();
      else releaseCar(model);
    },
    [model],
  );
  useFrame(
    ({ camera }) => {
      const car = group.current;
      if (!car) return;
      const clock = readTime();
      const local = elapsed(motion, clock);
      car.visible = activeAt(motion, local);
      if (!car.visible) {
        if (audible && cockpit) engine.current?.silence();
        if (selected && selectedPose.current)
          selectedPose.current.visible = false;
        return;
      }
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
          visible: true,
          station: seg
            ? THREE.MathUtils.lerp(seg.p.offset, seg.q.offset, surface.u)
            : null,
        });
      }
      // Preserve the recorded line and clock even where traces overlap.
      let opacity = 1;
      if (
        !selected &&
        !overview &&
        mode !== "split" &&
        selectedPose.current?.visible
      ) {
        const gap = carSeparation(car.position, selectedPose.current, scale);
        const lens = car.position.distanceTo(camera.position) / scale;
        opacity = Math.min(
          THREE.MathUtils.smoothstep(lens, 1.6, 4.8),
          0.12 + 0.88 * THREE.MathUtils.smoothstep(gap, 0.55, 1),
        );
      }
      const { angle, lock } = wheelsAtTime(kinematics, local, wheels.current);
      if (model.userData.drive) {
        const tyre = driver.compoundAt ? driver.compoundAt(local) : compound;
        let instruments = null;
        if (cockpit) {
          const samples = driver.car_samples?.length
            ? driver.car_samples
            : driver.telemetry;
          instruments = sampleAtTime(samples, local);
          const contact =
            (headMotion || engine.current) && instruments?.s > 0
              ? kerbContact(track, p, surface)
              : 0;
          if (audible)
            engine.current?.update(
              driver,
              instruments,
              contact,
              field,
              p,
              clock,
              scale,
            );
          car.userData.head =
            headMotion && instruments?.s > 0
              ? headAtTime(
                  kinematics,
                  samples,
                  instruments,
                  contact,
                  head.current,
                )
              : null;
          if (selected) selectedPose.current.head = car.userData.head;
        }
        model.userData.drive(angle, lock, tyre, opacity, light, instruments);
      } else {
        for (const wheel of model.userData.wheels) {
          wheel.rotation.x = (angle * 0.375) / wheel.position.y;
          if (wheel.position.z > 0) wheel.rotation.y = lock;
        }
      }
      for (const { m, transparent, base } of materials) {
        m.opacity = base * opacity;
        const blended = transparent || opacity < 1;
        if (m.transparent !== blended) {
          m.transparent = blended;
          m.needsUpdate = true;
        }
      }
    },
    selected ? -4 : -2,
  );
  return (
    <group
      ref={group}
      name={"replay-car-" + motion.driver.code}
      onClick={(e) => {
        if (e.delta > 4 || mode === "split") return;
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
        const visible = activeAt(motion, local);
        el.setAttribute("opacity", visible ? "1" : "0");
        if (!visible) continue;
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

// A positive priority owns the render pass. Split already renders both
// viewports at priority 1. Copy the pixels synchronously before WebGL clears
// the drawing buffer, and return to Fiber's normal render path after capture.
function StudioFrame({
  capture,
  engine,
  readTime,
  mode,
  motions,
  selected,
  secondary,
}) {
  useFrame(({ gl, scene, camera }) => {
    if (mode !== "split") gl.render(scene, camera);
    capture.draw({
      engine: engine.current,
      canvas: gl.domElement,
      time: readTime(),
      first: motions.find((m) => m.driver.code === selected),
      second: motions.find((m) => m.driver.code === secondary),
    });
  }, 2);
  return null;
}

function ReplayResolution({ playing, split, pack, recording, setDpr }) {
  const size = useThree((state) => state.size);
  const rate = useMemo(resolutionGovernor, [split, pack]);
  const [level, setLevel] = useState(0);
  const ratio = pixelRatio(
    playing && !recording ? level : 0,
    size.width,
    size.height,
    window.devicePixelRatio || 1,
    split,
    pack,
  );
  useLayoutEffect(() => {
    setDpr(ratio);
  }, [ratio, setDpr]);
  useFrame((_, dt) => {
    if (!playing || recording) return;
    const next = rate(dt * 1000);
    if (next !== level) setLevel(next);
  });
  return null;
}

function Scene({
  setDpr,
  track,
  motions,
  selected,
  focus,
  mode,
  readTime,
  isPlaying,
  onLost,
  controls,
  secondary,
  lines,
  light,
  cockpit,
  headMotion,
  engine,
  mirrors,
  listener,
  wet,
  sessionId,
  onChassis,
  capture,
}) {
  const models = useRef(new Map());
  const selectedPose = useRef(null);
  const { gl, invalidate } = useThree();
  const [mobile] = useState(
    () =>
      matchMedia("(max-width: 760px)").matches ||
      navigator.connection?.saveData ||
      navigator.deviceMemory <= 4,
  );
  const pack = motions.length > 4;
  const lite = useChassis(mobile || pack, true);
  const full = useChassis(!mobile, false);
  const available = Boolean(full || lite);
  useEffect(() => {
    onChassis(available);
    return () => onChassis(false);
  }, [onChassis, available]);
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
  }, [readTime, isPlaying, invalidate, cockpit, headMotion]);
  return (
    <>
      <ReplayResolution
        playing={isPlaying}
        split={mode === "split"}
        pack={pack}
        recording={Boolean(capture)}
        setDpr={setDpr}
      />
      {capture && (
        <StudioFrame
          {...{ capture, engine, readTime, mode, motions, selected, secondary }}
        />
      )}
      <ReplayWorld
        {...{ track, light, wet, sessionId }}
        overview={mode === "circuit"}
      />
      {wet && mode !== "circuit" && (
        <WetTrackEffects
          {...{ track, models, motions, readTime, selectedPose, mobile, mode }}
        />
      )}
      {lines &&
        motions
          .filter(
            (m) => m.driver.code === selected || m.driver.code === secondary,
          )
          .map((m) => (
            <RacingTrace
              key={m.driver.code}
              track={track}
              motion={m}
              second={m.driver.code !== selected}
            />
          ))}
      {motions.map((motion) => (
        <RacingCar
          key={motion.driver.code}
          field={listener === motion.driver.code ? motions : null}
          audible={listener === motion.driver.code}
          {...{
            track,
            motion,
            mode,
            readTime,
            focus,
            selectedPose,
            models,
            light,
            cockpit:
              cockpit &&
              (selected === motion.driver.code ||
                (mode === "split" && secondary === motion.driver.code)),
            headMotion,
            engine,
          }}
          chassis={
            !pack ||
            selected === motion.driver.code ||
            (mode === "split" && secondary === motion.driver.code)
              ? full || lite
              : lite
          }
          selected={selected === motion.driver.code}
        />
      ))}
      {cockpit && mirrors && mode !== "split" && (
        <CockpitMirrors
          {...{ models, selected, track, selectedPose, isPlaying, mobile }}
        />
      )}
      {mode === "split" ? (
        <ReplaySplit
          primary={selected}
          {...{ secondary, models, track, cockpit }}
        />
      ) : (
        <ReplayCamera
          {...{ track, mode, selectedPose, controls, cockpit }}
          focusCode={selected}
        />
      )}
    </>
  );
}

const views = [
  ["follow", "Chase"],
  ["onboard", "Onboard"],
  ["circuit", "Circuit"],
  ["map", "2D"],
  ["trackside", "Trackside"],
  ["director", "Director"],
  ["split", "Split"],
];

function CameraTools({
  controls,
  mode,
  cockpit,
  setCockpit,
  available,
  settings,
  hasRpm,
}) {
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
      {mode === "onboard" && available ? (
        <button
          type="button"
          aria-label="Cockpit view"
          aria-pressed={cockpit}
          title={
            cockpit
              ? "Return to the T-cam"
              : "See the steering wheel from the cockpit"
          }
          onClick={() => setCockpit((current) => !current)}
        >
          {cockpit ? "T-cam" : "Cockpit"}
        </button>
      ) : (
        <span>
          {mode === "follow"
            ? "Drag to orbit"
            : mode === "trackside"
              ? "Trackside"
              : mode === "onboard"
                ? "T-cam"
                : "Drag to pan · Zoom at pointer"}
        </span>
      )}
      {mode === "onboard" && cockpit && available && (
        <CockpitControls settings={settings} hasRpm={hasRpm} />
      )}
    </div>
  );
}

// Canvas creation can fail even when WebGL2RenderingContext exists, for
// example when hardware acceleration is disabled by the browser.
function graphicsUnavailable() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return true;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return false;
  } catch {
    return true;
  }
}

export function CircuitCanvas3D({
  circuit,
  sessionId,
  weather,
  drivers = [],
  currentTime = 0,
  clockRef,
  isPlaying = false,
  focusCode,
  onFocusChange,
  raceMode = false,
  cameraMode,
  onCameraChange,
  capture,
  scene,
  setScene,
}) {
  const controls = useRef(null);
  const [dpr, setDpr] = useState(1);
  const [listenSecond, setListenSecond] = useState(false);
  const [available, onChassis] = useState(false);
  const [localMode, setMode] = useState("follow"),
    [localFocus, setLocalFocus] = useState(null),
    [localScene, setLocalScene] = useState({
      rival: null,
      light: "day",
      lines: false,
    }),
    [lost, setLost] = useState(graphicsUnavailable);
  const { rival, light, lines, wet = false } = scene || localScene;
  const {
    cockpit = false,
    visor = true,
    mirrors = true,
    motion: sharedMotion,
  } = scene || localScene;
  const conditions = useMemo(
    () => weatherLabel(sessionWeather(sessionId, weather)),
    [sessionId, weather],
  );
  const changeScene = (next) =>
    (setScene || setLocalScene)((s) => ({ ...s, ...next }));
  const setCockpit = (toggle) => changeScene({ cockpit: toggle(cockpit) });
  const { motions, track, pending } = useReplayField(
    circuit,
    drivers,
    raceMode,
  );
  const requested = cameraMode ?? localMode;
  const mode = lost
    ? "map"
    : views.some(([k]) => k === requested) &&
        (requested !== "split" || motions.length > 1)
      ? requested
      : "follow";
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
  const focused = motions.find((m) => m.driver.code === selected);
  const split = mode === "split";
  const inCockpit = Boolean(
    (mode === "onboard" || split) && cockpit && available && focused && track,
  );
  const second =
    motions.find((m) => m.driver.code === rival && m !== focused) ||
    motions.find((m) => m !== focused);
  const listening = split && listenSecond && second ? second : focused;
  const baseSettings = useCockpitControls(inCockpit, isPlaying, sharedMotion);
  const settings = {
    ...baseSettings,
    setMotion: (value) => {
      baseSettings.setMotion(value);
      changeScene({ motion: value });
    },
  };
  const hasRpm = useMemo(() => {
    if (!inCockpit) return false;
    const { car_samples, telemetry } = listening.driver;
    return (car_samples?.length ? car_samples : telemetry).some(
      (p) => Number.isFinite(p.rpm) && p.rpm > 0,
    );
  }, [inCockpit, listening]);
  const secondary = second?.driver.code;
  // Change the followed driver only at shot boundaries, leaving enough time
  // for a user to inspect a selected driver without rapid focus changes.
  const lastShot = useRef(null);
  useEffect(() => {
    if (mode !== "director" || !focused || !track || !isPlaying) {
      lastShot.current = null;
      return;
    }
    const cut = Math.floor(elapsed(focused, currentTime) / 5);
    if (lastShot.current === cut) return;
    lastShot.current = cut;
    if (
      document.documentElement.dataset.motion === "paused" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const next = directedDriver(motions, currentTime, track.scale, selected);
    if (next && next !== selected) focus(next);
  }, [currentTime, mode, focused, track, isPlaying, selected, focus, motions]);
  if (pending)
    return (
      <section className="replay-unavailable" role="status">
        Preparing {drivers.length} recorded racing lines…
      </section>
    );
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
  const driver = focused.driver;
  const reading = sampleAtTime(
    driver.car_samples?.length ? driver.car_samples : driver.telemetry,
    elapsed(focused, currentTime),
  );
  const close = mode !== "map" && mode !== "circuit" && mode !== "split";
  const visible = activeAt(focused, elapsed(focused, currentTime));
  const showPair = mode === "split" || lines;
  return (
    <section className="replay-view" aria-label="Race replay camera">
      <div className="replay-bar">
        <div className="replay-modes" role="group" aria-label="Camera view">
          {views.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              disabled={lost ? key !== "map" : key === "split" && !second}
              onClick={() => {
                if (mode === key) {
                  controls.current?.("reset");
                  return;
                }
                setMode(key);
                onCameraChange?.(key);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="replay-options">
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
          {showPair && second && mode !== "map" && (
            <label>
              <span>Against</span>
              <select
                aria-label="Second driver"
                value={secondary}
                onChange={(e) => changeScene({ rival: e.target.value })}
              >
                {motions
                  .filter((m) => m !== focused)
                  .map(({ driver: d }) => (
                    <option key={d.code} value={d.code}>
                      {d.label || d.code}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {mode !== "map" && (
            <button
              type="button"
              aria-pressed={lines}
              onClick={() => changeScene({ lines: !lines })}
            >
              Lines
            </button>
          )}
          {mode !== "map" && (
            <select
              value={light}
              aria-label="Scene lighting"
              onChange={(e) => changeScene({ light: e.target.value })}
            >
              <option value="day">Day</option>
              <option value="dusk">Dusk</option>
              <option value="night">Night</option>
            </select>
          )}
          <ReplayFullscreen />
        </div>
      </div>
      <div className="battle-canvas replay-stage" data-camera={mode}>
        {lost ? (
          fallback
        ) : mode === "map" ? (
          map
        ) : (
          <ErrorBoundary fallback={fallback} onError={onLost}>
            <Canvas
              frameloop={isPlaying ? "always" : "demand"}
              dpr={dpr}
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
                setDpr={setDpr}
                cockpit={inCockpit}
                listener={listening.driver.code}
                mirrors={mirrors}
                wet={wet}
                sessionId={sessionId}
                engine={settings.engine}
                headMotion={settings.motion}
                onChassis={onChassis}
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
                  secondary,
                  lines,
                  light,
                  capture,
                }}
              />
            </Canvas>
          </ErrorBoundary>
        )}
        {inCockpit && !split && visor && (
          <HelmetVisor tint={driver.team_color} wet={wet} />
        )}
        {close && !lost && (
          <TrackMap
            {...{ track, motions, selected, readTime, currentTime, isPlaying }}
            mini
          />
        )}
        {mode !== "map" && mode !== "split" && mode !== "director" && !lost && (
          <CameraTools
            {...{
              controls,
              mode,
              cockpit,
              setCockpit,
              available,
              settings,
              hasRpm,
            }}
          />
        )}
        {mode === "director" && !lost && (
          <div className="replay-director" aria-hidden="true">
            Director /{" "}
            {
              ["Trackside", "Onboard", "Chase"][
                Math.floor(Math.max(0, elapsed(focused, currentTime)) / 5) % 3
              ]
            }
          </div>
        )}
        {mode === "split" && second && !lost && (
          <div className="replay-pair">
            {[focused, second].map((m) => {
              const t = elapsed(m, currentTime);
              const other = m.driver;
              const speed = sampleAtTime(
                other.car_samples?.length ? other.car_samples : other.telemetry,
                t,
              )?.s;
              return (
                <div key={other.code}>
                  <span>
                    {other.label || other.code}
                    {!activeAt(m, t)
                      ? " · No fix"
                      : Number.isFinite(speed)
                        ? " · " + Math.round(speed) + " km/h"
                        : ""}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {close && !visible && (
          <div className="replay-no-fix">
            No recorded position for {driver.code} here. Choose another driver
            or scrub forward.
          </div>
        )}
        {close && visible && !lost && (
          <div className="replay-hud" aria-hidden="true">
            <strong>
              {driver.number != null && "#" + driver.number + " "}
              {driver.label || driver.code}
            </strong>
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
            {inCockpit && Number.isFinite(reading?.rpm) && (
              <span className="cockpit-rpm">
                <b>{Math.round(reading.rpm)}</b> RPM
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
      {mode !== "map" && !lost && (
        <div className="replay-conditions">
          <label>
            <select
              value={wet ? "wet" : "dry"}
              aria-label="Simulated track conditions"
              onChange={(e) => changeScene({ wet: e.target.value === "wet" })}
            >
              <option value="dry">Dry track</option>
              <option value="wet">Rain &amp; spray</option>
            </select>
            <span>Simulation</span>
          </label>
          <span>
            {conditions || "No session weather recorded"}
            {wet ? " · Timing unchanged" : ""}
          </span>
        </div>
      )}
      {split && available && second && (
        <div
          className="split-equipment"
          role="group"
          aria-label="Split camera controls"
        >
          <button
            type="button"
            aria-label="Dual cockpit"
            aria-pressed={cockpit}
            onClick={() => setCockpit((v) => !v)}
          >
            {cockpit ? "T-cams" : "Dual cockpit"}
          </button>
          {inCockpit && (
            <>
              <label>
                Listen to
                <select
                  aria-label="Listen to"
                  value={listening.driver.code}
                  onChange={(e) =>
                    setListenSecond(e.target.value === secondary)
                  }
                >
                  {[focused, second].map(({ driver: d }) => (
                    <option key={d.code} value={d.code}>
                      {d.label || d.code}
                    </option>
                  ))}
                </select>
              </label>
              <CockpitControls settings={settings} hasRpm={hasRpm} />
            </>
          )}
        </div>
      )}
      {inCockpit && !split && (
        <div
          className="helmet-controls"
          role="group"
          aria-label="Cockpit equipment"
        >
          <button
            type="button"
            aria-pressed={visor}
            onClick={() => changeScene({ visor: !visor })}
          >
            Helmet visor
          </button>
          <button
            type="button"
            aria-pressed={mirrors}
            onClick={() => changeScene({ mirrors: !mirrors })}
          >
            Rear mirrors
          </button>
        </div>
      )}
      {mode !== "map" && !lost && (
        <small className="replay-motion-note">
          {inCockpit
            ? cockpitNote(
                settings,
                hasRpm,
                listening === focused
                  ? reading
                  : sampleAtTime(
                      listening.driver.car_samples?.length
                        ? listening.driver.car_samples
                        : listening.driver.telemetry,
                      elapsed(listening, currentTime),
                    ),
                isPlaying,
              )
            : "Wheel rotation from recorded travel · Steering estimated from each driver's line"}
        </small>
      )}
      {lines && mode !== "map" && !lost && (
        <div className="trace-legend">
          <span>{driver.label || driver.code}</span>
          {second && (
            <span className="trace-rival">
              {second.driver.label || secondary}
            </span>
          )}
          <span className="trace-braking">Braking</span>
        </div>
      )}
    </section>
  );
}
