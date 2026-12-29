import {
  Color,
  Vector3,
  Vector4,
  WebGLRenderer,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  LineSegments,
  BufferGeometry,
  LineBasicMaterial,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { dress, stencil, worksBlue } from "../studio/finish";
import { footprint } from "../studio/scene";
import { wheelDisplay } from "../studio/wheelDisplay";
import { mix, ramp } from "./sequence";
import { tunnel } from "./tunnel";

// A second pass over the same geometry keeps both cars in a single context.
// Only the silhouette and the moving scan lines are painted on the ghost.
function makeGhost() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { visibility: { value: 0 }, offset: { value: 0 } },
    vertexShader: `
      varying vec3 vNormal,positionWS;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        positionWS=p.xyz;
        vNormal=mat3(modelMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*p;
      }
    `,
    fragmentShader: `
      varying vec3 vNormal,positionWS;
      uniform float visibility, offset;
      void main(){
        float rim=pow(1.-abs(dot(normalize(cameraPosition-positionWS),normalize(vNormal))),2.);
        float line=1.-smoothstep(.06,.16,abs(fract(positionWS.y*31.+offset)-.5));
        gl_FragColor=vec4(mix(vec3(.92,.039,.018),vec3(1.,.67,.52),rim),visibility*(.18+.56*rim+.25*line));
        #include <colorspace_fragment>
      }
    `,
  });
}

function guides() {
  const ends = [];
  for (const axle of [-1.7, 1.7])
    for (const s of [-1, 1]) {
      ends.push(
        new Vector3(axle, 0.375, s * 0.59),
        new Vector3(axle, 0.436, s * 1.66),
      );
    }
  return new LineSegments(
    new BufferGeometry().setFromPoints(ends),
    new LineBasicMaterial({ color: 0xd13a28, transparent: true }),
  );
}

export async function stageRenderer(canvas, signal) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("WebGL is unavailable");
  const lite = matchMedia("(max-width: 760px)").matches;
  const response = await fetch(
    lite ? "/studio/fw-lite.glb" : "/studio/fw.glb",
    { signal },
  );
  if (!response.ok) throw new Error("Model unavailable");
  const { scene: car } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(await response.arrayBuffer(), "");
  if (signal.aborted) {
    car.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    signal.throwIfAborted();
  }
  const renderer = new WebGLRenderer({
    canvas,
    context: gl,
    alpha: true,
    antialias: true,
  });
  let failed = false;
  renderer.debug.onShaderError = () => {
    failed = true;
  };
  const scene = new Scene(),
    camera = new PerspectiveCamera(32, 1, 0.05, 40);
  const display = wheelDisplay(),
    artwork = stencil();
  const uniforms = {
    instruments: { value: display.texture },
    lettering: { value: artwork },
    paint: { value: new Color() },
    dark: { value: 0 },
    red: { value: new Color() },
    trim: { value: new Color("#191b20") },
    sweep: { value: 0 },
    works: { value: 1 },
    garage: { value: 0 },
    scan: { value: -4 },
    actuation: { value: new Vector4() },
    preview: { value: 0 },
    compound: { value: new Color() },
    separation: { value: new Vector3() },
  };
  const disposeCar = dress(car, uniforms, lite);
  const ghost = car.clone(),
    hologram = makeGhost();
  ghost.traverse((o) => {
    if (o.isMesh) o.material = hologram;
  });
  const ground = footprint(),
    axles = guides();
  let air;
  scene.add(ground, car, ghost, axles);
  // Sample chassis-space positions once per load. Off-axis framing leaves the
  // text column clear, even with the car in pieces or two laps side by side.
  const outline = [];
  car.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    const { position, joint } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += lite ? 22 : 78) {
      const v = new Vector3()
        .fromBufferAttribute(position, i)
        .applyMatrix4(mesh.matrixWorld);
      outline.push([v, joint.getX(i)]);
    }
    mesh.frustumCulled = false;
  });
  const origin = new Vector3(-0.33, 0.51, 0),
    point = new Vector3();
  const cobalt = new Color(worksBlue),
    pearl = new Color("#ebe8df"),
    crimson = new Color("#e12116"),
    charcoal = new Color("#202126");
  const tyres = ["#e22716", "#f7bc17", "#ebece7"];
  // Use hysteresis so small variations in frame time do not keep reallocating
  // the drawing buffer. The final frame always uses the high-resolution budget.
  let slowFrames = 0,
    motionPixels = 850000;

  function draw({
    shot: s,
    ms,
    progress: p,
    dx,
    dy,
    velocity,
    moving,
    dark,
    option,
    selection,
    hover,
    throttle,
    experiment,
    weight,
    level,
    distance,
  }) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (moving) {
      slowFrames = Math.max(0, Math.min(12, slowFrames + (ms > 36 ? 3 : -1)));
      if (slowFrames === 12) motionPixels = 420000;
      if (slowFrames === 0) motionPixels = 850000;
    }
    const running = experiment === "air";
    const pixelBudget = running ? Math.max(720000, motionPixels) : motionPixels;
    const ratio = Math.min(
      moving ? 1.25 : Math.max(1.4, devicePixelRatio),
      Math.sqrt((moving ? pixelBudget : 1900000) / (w * h)),
    );
    if (
      canvas.width !== Math.floor(w * ratio) ||
      canvas.height !== Math.floor(h * ratio)
    )
      renderer.setSize(w * ratio, h * ratio, false);
    const close = s.cockpit;
    const delta = s.ghost;
    const spread = s.exploded * (0.83 + 0.1 * hover);
    if (running && !air) {
      air = tunnel(lite);
      scene.add(air.mesh);
    }
    if (air) {
      air.mesh.visible = running && level > 0;
      if (running) air.update(level * weight, distance);
    }
    uniforms.scan.value =
      experiment === "scan" ? mix(-3.09, 2.41, level * weight) : -4;
    const angle = s.roll + throttle + (running ? distance * Math.PI * 2 : 0);
    const lock = dx * 0.1 + velocity * 0.065 + close * (selection - 1) * 0.048;
    const open = ramp(level, 0.52, 0.91);
    const front = running ? open : ramp(p, 0.15, 0.93) * (1 - ramp(p, 1, 1.86)),
      rear = running ? open : delta;
    uniforms.actuation.value.set(angle, lock, front, rear);
    uniforms.separation.value.set(spread, s.lift * 1.7, s.exploded);
    uniforms.dark.value = dark ? 1 : 0;
    uniforms.paint.value
      .copy(cobalt)
      .lerp(crimson, ramp(p, 0.24, 1) * (1 - ramp(p, 1.15, 1.9)))
      .lerp(dark ? pearl : charcoal, s.exploded * 0.67);
    uniforms.red.value.copy(crimson).lerp(charcoal, running ? 0 : front * 0.93);
    uniforms.works.value = running ? 1 : 1 - front;
    uniforms.compound.value.set(tyres[Math.round(p) === 3 ? option : 0]);
    display.update({ lock, front, rear });
    ghost.visible = delta > 0.001;
    ghost.position.set(1.6 * selection * delta, 0, -2.25 * delta);
    hologram.uniforms.visibility.value = delta;
    hologram.uniforms.offset.value = p * 2.5 + dx;
    ground.material.opacity = (1 - 0.86 * s.exploded) * (1 - front * 0.49);
    axles.visible = spread > 0.02;
    axles.material.opacity = spread * 0.9;
    camera.aspect = w / h;
    camera.position
      .setFromSphericalCoords(
        8.6,
        Math.PI / 2 - s.pitch - dy * 0.068,
        s.yaw + dx * 0.145,
      )
      .add(origin);
    camera.lookAt(origin);
    camera.rotateZ(s.bank - velocity * 0.04);
    camera.updateMatrixWorld();
    let left = Infinity,
      right = -Infinity,
      top = -Infinity,
      bottom = Infinity;
    function addPoint() {
      point.applyMatrix4(camera.matrixWorldInverse);
      const x = -point.x / point.z,
        y = -point.y / point.z;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.max(top, y);
      bottom = Math.min(bottom, y);
    }
    for (const [pos, joint] of outline) {
      point.copy(pos);
      if (joint === 1 || joint === 2) point.z += Math.sign(pos.z) * spread;
      if (joint === 4) {
        point.x -= s.exploded * 0.36;
        point.y += s.exploded * 0.27;
      }
      if (joint === 5) {
        point.x += s.exploded * 0.33;
        point.y += s.exploded * 0.39;
      }
      addPoint();
      if (ghost.visible) {
        point.copy(pos).add(ghost.position);
        addPoint();
      }
    }
    const full =
      Math.max((right - left) / camera.aspect / s.w, (top - bottom) / s.h) *
      0.5;
    point
      .set(-1, 0.627 + s.lift * 1.7, 0)
      .applyMatrix4(camera.matrixWorldInverse);
    const detail =
      Math.max(0.39 / camera.aspect / s.w, 0.235 / s.h) / (-2 * point.z);
    const scale = (full * Math.pow(detail / full, close)) / (1 + 0.036 * hover);
    camera.fov = (360 / Math.PI) * Math.atan(scale);
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] =
      mix((left + right) / 2, -point.x / point.z, close) /
        (scale * camera.aspect) +
      1 -
      2 * s.x;
    camera.projectionMatrix.elements[9] =
      mix((top + bottom) / 2, -point.y / point.z, close) / scale + 2 * s.y - 1;
    renderer.render(scene, camera);
    if (failed || gl.isContextLost()) throw new Error("WebGL interrupted");
  }
  return {
    draw,
    dispose() {
      disposeCar();
      air?.dispose();
      artwork.dispose();
      display.texture.dispose();
      ground.geometry.dispose();
      ground.material.map.dispose();
      ground.material.dispose();
      axles.geometry.dispose();
      axles.material.dispose();
      hologram.dispose();
      renderer.dispose();
    },
  };
}
