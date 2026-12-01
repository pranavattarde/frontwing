import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildCar, garageSpec } from "./garageModels";
import { buildDriver } from "./driverModel";

// Share one GPU context across the roster. Each visible slot retains its still
// in a 2D canvas. Only the currently inspected model needs another GPU frame.
const slots = new Set();
let studio,
  frame = 0,
  active = null,
  failed = false;
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const allowMotion = () =>
  !reduced.matches && document.documentElement.dataset.motion !== "paused";
function makeStudio() {
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.91;
  const scene = new THREE.Scene();
  const room = new RoomEnvironment(),
    pmrem = new THREE.PMREMGenerator(renderer);
  const reflection = pmrem.fromScene(room, 0.04);
  scene.environment = reflection.texture;
  scene.environmentIntensity = 0.55;
  room.dispose();
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xf3f2ec, 0x34383c, 0.65));
  const key = new THREE.DirectionalLight(0xfff3db, 2.05);
  key.position.set(-4, 6, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdceaff, 1.6);
  rim.position.set(4, 4, -3);
  scene.add(rim);
  return {
    renderer,
    scene,
    reflection,
    camera: new THREE.OrthographicCamera(-2, 2, 1, -1, 0.01, 40),
  };
}
function disposeModel(model) {
  const mats = new Set();
  model.traverse((o) => {
    if (o.isMesh) {
      o.geometry.dispose();
      mats.add(o.material);
    }
  });
  for (const m of mats) {
    m.map?.dispose();
    m.dispose();
  }
}
function render(slot, elapsed) {
  studio ||= makeStudio();
  const { renderer, scene, camera } = studio;
  const { canvas, kind, team, color, code, number } = slot;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.6);
  const w = Math.max(1, Math.round(canvas.clientWidth * pixelRatio)),
    h = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
  if (slot.width !== w || slot.height !== h) {
    canvas.width = w;
    canvas.height = h;
    slot.width = w;
    slot.height = h;
  }
  if (renderer.domElement.width !== w || renderer.domElement.height !== h)
    renderer.setSize(w, h, false);
  const car = kind === "car",
    aspect = w / h;
  const height = car
    ? Math.max(1.62, 4.83 / aspect)
    : Math.max(1.57, 1.18 / aspect);
  camera.left = (-height * aspect) / 2;
  camera.right = -camera.left;
  camera.top = height / 2;
  camera.bottom = -height / 2;
  const focus = car ? 0.46 : 0.72;
  camera.position.set(...(car ? [5.7, 1.85, 3.25] : [1.35, 1.12, 4.1]));
  camera.lookAt(0, focus, 0);
  camera.updateProjectionMatrix();
  const spec = garageSpec(team, color);
  const model =
    slot.model || (car ? buildCar(spec) : buildDriver(spec, code, number));
  const lift = 1 - Math.exp(-elapsed * 8);
  if (car) {
    model.position.y = 0.11 * lift;
    model.rotation.z = -0.043 * lift;
    model.rotation.y = 0.095 * lift;
    model.scale.setScalar(1 + 0.035 * lift);
    for (const wheel of model.userData.wheels) wheel.rotation.x = elapsed * 8;
  } else model.rotation.y = (elapsed * Math.PI * 2) / 3.2;
  scene.add(model);
  renderer.render(scene, camera);
  scene.remove(model);
  const ctx = slot.ctx;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(renderer.domElement, 0, 0);
  canvas.dataset.ready = "true";
  if (active === slot) slot.model = model;
  else {
    disposeModel(model);
    slot.model = null;
  }
}
function schedule() {
  if (!frame && !failed && !document.hidden)
    frame = requestAnimationFrame(draw);
}
function draw(now) {
  frame = 0;
  const pending = Array.from(slots).find(
    (s) => s.visible && s.dirty && s !== active,
  );
  try {
    if (pending) {
      render(pending, 0);
      pending.dirty = false;
    }
    if (active?.visible) {
      if (!allowMotion()) {
        stop();
        return;
      }
      if (now - active.lastFrame >= 32 || active.dirty) {
        render(active, (now - active.start) / 1000);
        active.lastFrame = now;
        active.dirty = false;
      }
    }
  } catch (error) {
    failed = true;
    for (const s of slots) {
      delete s.canvas.dataset.ready;
    }
    console.warn("Garage previews are using the still artwork.", error.name);
    return;
  }
  if (active?.visible || Array.from(slots).some((s) => s.visible && s.dirty))
    schedule();
}
function stop() {
  if (active) {
    active.dirty = !active.plate;
    if (active.plate) delete active.canvas.dataset.ready;
    if (active.model) {
      disposeModel(active.model);
      active.model = null;
    }
  }
  active = null;
  schedule();
}
function visibility() {
  if (document.hidden) {
    stop();
    cancelAnimationFrame(frame);
    frame = 0;
  } else schedule();
}
function motionChanged() {
  if (!allowMotion()) stop();
}
export function attachPreview(canvas, props) {
  const slot = {
    ...props,
    canvas,
    ctx: canvas.getContext("2d"),
    visible: false,
    dirty: !props.plate,
    lastFrame: 0,
  };
  const parent = canvas.closest("button");
  function start() {
    if (!allowMotion() || active === slot || failed) return;
    stop();
    active = slot;
    slot.start = performance.now();
    slot.dirty = true;
    schedule();
  }
  const leave = () => {
    if (active === slot) stop();
  };
  let touchTimer;
  function touch(ev) {
    if (ev.pointerType === "touch") {
      start();
      clearTimeout(touchTimer);
      touchTimer = setTimeout(leave, 3250);
    }
  }
  const intersect = new IntersectionObserver(([e]) => {
    slot.visible = e.isIntersecting;
    if (!slot.visible) leave();
    schedule();
  });
  const resize = new ResizeObserver(() => {
    slot.dirty = !slot.plate || active === slot;
    schedule();
  });
  if (!slots.size) {
    document.addEventListener("visibilitychange", visibility);
    reduced.addEventListener("change", motionChanged);
    window.addEventListener("frontwing-motion-changed", motionChanged);
  }
  slots.add(slot);
  intersect.observe(canvas);
  resize.observe(canvas);
  const enter = (e) => {
    if (e.pointerType !== "touch") start();
  };
  const focus = () => {
    if (parent.matches(":focus-visible")) start();
  };
  parent.addEventListener("pointerenter", enter);
  parent.addEventListener("pointerleave", leave);
  parent.addEventListener("focus", focus);
  parent.addEventListener("blur", leave);
  parent.addEventListener("pointerup", touch);
  return () => {
    clearTimeout(touchTimer);
    leave();
    intersect.disconnect();
    resize.disconnect();
    slots.delete(slot);
    parent.removeEventListener("pointerenter", enter);
    parent.removeEventListener("pointerleave", leave);
    parent.removeEventListener("focus", focus);
    parent.removeEventListener("blur", leave);
    parent.removeEventListener("pointerup", touch);
    if (!slots.size) {
      cancelAnimationFrame(frame);
      frame = 0;
      document.removeEventListener("visibilitychange", visibility);
      reduced.removeEventListener("change", motionChanged);
      window.removeEventListener("frontwing-motion-changed", motionChanged);
      if (studio) {
        studio.reflection.dispose();
        studio.renderer.dispose();
        studio.renderer.forceContextLoss();
        studio = null;
      }
      failed = false;
    }
  };
}
