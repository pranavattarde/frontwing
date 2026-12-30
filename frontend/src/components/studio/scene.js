import {
  Color,
  PerspectiveCamera,
  Scene,
  Vector3,
  Vector4,
  WebGLRenderer,
} from "three";
import { footprint, loadChassis } from "./chassis";
import { dress, stencil, worksBlue } from "./finish";
import { JOINT } from "./articulation";
import { createMechanics } from "./mechanics";
import { bindPointer, inspectionCamera, makePicker } from "./inspection";
import { wheelDisplay } from "./wheelDisplay";

export async function createScene(canvas, signal, context, host = canvas) {
  const small = matchMedia("(max-width: 760px)").matches;
  const car = await loadChassis(small, signal);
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
    pattern: { value: 0 },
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

  function livery(
    text,
    accent = "#ed2016",
    trim = "#191b20",
    sweep = 0,
    pattern = 0,
  ) {
    uniforms.lettering.value.dispose();
    uniforms.lettering.value = stencil(text);
    uniforms.red.value.set(accent);
    uniforms.trim.value.set(trim);
    uniforms.sweep.value = sweep;
    uniforms.pattern.value = pattern;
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
