import {
  CanvasTexture,
  Color,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  Vector4,
  WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { dress, stencil, worksBlue } from "./finish";
import { JOINT } from "./articulation";
import { createMechanics } from "./mechanics";
import { bindPointer, inspectionCamera, makePicker } from "./inspection";
import { wheelDisplay } from "./wheelDisplay";

// Baked contact patches sit on the ground plane and rotate with the model.
export function footprint() {
  const surface = document.createElement("canvas");
  surface.width = 768;
  surface.height = 384;
  const ctx = surface.getContext("2d");
  ctx.translate(384, 192);
  ctx.scale(96, 96);
  function patch(x, z, w, h, density) {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, h);
    const falloff = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    falloff.addColorStop(0, "rgba(0,0,0," + density + ")");
    falloff.addColorStop(0.46, "rgba(0,0,0," + density * 0.74 + ")");
    falloff.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = falloff;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  patch(-0.24, 0, 3.18, 1.4, 0.74);
  patch(0.24, 0, 2.46, 0.97, 0.9);
  patch(-2.72, 0, 0.5, 1.17, 0.68);
  for (const x of [-1.7, 1.7])
    for (const z of [-0.81, 0.81]) {
      patch(x, z, 0.59, 0.36, 0.71);
      patch(x, z, 0.265, 0.204, 1);
    }
  const floor = new Mesh(
    new PlaneGeometry(8, 4),
    new MeshBasicMaterial({
      map: new CanvasTexture(surface),
      transparent: true,
      depthWrite: false,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.001;
  return floor;
}

export async function createScene(canvas, signal, context, host = canvas) {
  const small = matchMedia("(max-width: 760px)").matches;
  const file = small ? "/studio/fw-lite.glb" : "/studio/fw.glb";
  const response = await fetch(file, { signal });
  if (!response.ok) throw new Error("Show car unavailable");
  const bytes = await response.arrayBuffer();
  const { scene: car } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes, "");
  if (signal.aborted) {
    car.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    signal.throwIfAborted();
  }
  const renderer = new WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 2, 0.1, 28);
  const display = wheelDisplay();
  const uniforms = {
    instruments: { value: display.texture },
    lettering: { value: stencil() },
    paint: { value: new Color() },
    dark: { value: 0 },
    red: { value: new Color(0.92, 0.009, 0.002) },
    trim: { value: new Color(0.0121, 0.01265, 0.0143) },
    sweep: { value: 0 },
    works: { value: 1 },
    garage: { value: 0 },
    actuation: { value: new Vector4() },
    preview: { value: 0 },
  };
  const disposeCar = dress(car, uniforms, small);
  const ground = footprint();
  scene.add(car, ground);
  // Fit the real outline, including the tyres. Sparse samples keep the
  // centre stable through rotations without the jumps of a bounding cube.
  const samples = [],
    point = new Vector3();
  car.updateMatrixWorld(true);
  car.traverseVisible((object) => {
    if (!object.isMesh) return;
    const positions = object.geometry.attributes.position;
    for (let i = 0; i < positions.count; i += 43)
      samples.push(
        new Vector3()
          .fromBufferAttribute(positions, i)
          .applyMatrix4(object.matrixWorld),
      );
  });
  const target = new Vector3(-0.33, 0.5, 0);
  let failed = false;
  const life = new AbortController();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const quiet = () =>
    reduced.matches || document.documentElement.dataset.motion === "paused";
  const inspect = inspectionCamera();
  let view,
    frame = 0,
    last = 0,
    visible = true;
  const parts = createMechanics(request, quiet());
  bindPointer(host, parts, makePicker(camera), life.signal);
  const sync = () => {
    parts.setQuiet(quiet());
    if (visible && !document.hidden) request();
    else {
      cancelAnimationFrame(frame);
      frame = last = 0;
      parts.preview(null);
    }
  };
  const onscreen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  onscreen.observe(host);
  for (const [source, event] of [
    [reduced, "change"],
    [window, "frontwing-motion-changed"],
    [document, "visibilitychange"],
  ])
    source.addEventListener(event, sync, { signal: life.signal });
  function request() {
    if (
      !view ||
      frame ||
      !visible ||
      document.hidden ||
      failed ||
      life.signal.aborted
    )
      return;
    frame = requestAnimationFrame(() => {
      try {
        render();
      } catch {
        failed = true;
        canvas.dispatchEvent(new Event("webglcontextlost"));
      }
    });
  }
  renderer.debug.onShaderError = () => {
    failed = true;
  };

  function livery(text, accent = "#ed2016", trim = "#191b20", sweep = 0) {
    uniforms.lettering.value.dispose();
    uniforms.lettering.value = stencil(text);
    uniforms.red.value.set(accent);
    uniforms.trim.value.set(trim);
    uniforms.sweep.value = sweep;
    uniforms.works.value = Number(!text || /red bull|rbr/i.test(text));
    uniforms.garage.value = Number(Boolean(text));
  }
  function draw(pose, color, moving, dark) {
    view = { ...pose, color, moving, dark };
    render();
  }
  function render() {
    cancelAnimationFrame(frame);
    frame = 0;
    const { yaw, pitch, color, moving, dark } = view;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const now = performance.now();
    const delta = last ? Math.max(0, Math.min(now - last, 100)) : 16;
    last = now;
    const animating = parts.advance(delta);
    const { angle, lock, front, rear } = parts.pose;
    display.update(parts.pose);
    uniforms.actuation.value.set(angle, lock, front, rear);
    const status = parts.snapshot();
    uniforms.preview.value =
      status.hover === "wheels" ? JOINT.wheel : JOINT[status.hover] || 0;
    uniforms.dark.value = Number(dark);
    uniforms.paint.value.set(color);
    if (!uniforms.garage.value)
      uniforms.works.value = Number(color === worksBlue);
    camera.position
      .setFromSphericalCoords(7.15, Math.PI / 2 - pitch, yaw)
      .add(target);
    camera.lookAt(target);
    camera.aspect = w / h;
    camera.updateMatrixWorld();
    let l = Infinity,
      r = -Infinity,
      t = -Infinity,
      b = Infinity;
    for (const sample of samples) {
      point.copy(sample).applyMatrix4(camera.matrixWorldInverse);
      const x = -point.x / point.z,
        y = -point.y / point.z;
      l = Math.min(l, x);
      r = Math.max(r, x);
      b = Math.min(b, y);
      t = Math.max(t, y);
    }
    const scale = Math.max((r - l) / camera.aspect, (t - b) * 1.075) / 1.89;
    camera.fov = (360 / Math.PI) * Math.atan(scale);
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = (l + r) / (2 * scale * camera.aspect);
    camera.projectionMatrix.elements[9] = (t + b) / (2 * scale) + 0.015;
    const zooming = inspect(camera, status, delta, [
      yaw,
      pitch,
      target.x,
      target.y,
      target.z,
      14.3 * scale,
      camera.projectionMatrix.elements[8],
      camera.projectionMatrix.elements[9],
    ]);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    const live = moving || zooming || animating;
    const dpr = Math.min(
      Math.sqrt((live ? 590000 : 1720000) / (w * h)),
      live
        ? Math.min(1.4, window.devicePixelRatio)
        : Math.max(1.5, window.devicePixelRatio),
    );
    if (
      canvas.width !== Math.floor(w * dpr) ||
      canvas.height !== Math.floor(h * dpr)
    )
      renderer.setSize(w * dpr, h * dpr, false);
    renderer.render(scene, camera);
    if (failed || renderer.getContext().isContextLost())
      throw new Error("WebGL unavailable");
    if (animating || zooming) request();
    else last = 0;
  }

  function dispose() {
    life.abort();
    onscreen.disconnect();
    cancelAnimationFrame(frame);
    disposeCar();
    display.texture.dispose();
    uniforms.lettering.value.dispose();
    ground.geometry.dispose();
    ground.material.map.dispose();
    ground.material.dispose();
    renderer.dispose();
  }
  return { draw, dispose, livery, parts };
}
