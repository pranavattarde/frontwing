import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mirrorSpan, reflect, shouldRefresh } from "./mirrorView.js";

// Two screen-relative mirror glasses and their bevels share one draw.
// Screen-space presentation keeps them in reach on narrow, zoomed cameras.
function glass(texture) {
  const geometry = new THREE.BufferGeometry();
  const corners = [];
  for (const side of [-1, 1])
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ])
      corners.push(u, v, side);
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(corners, 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    transparent: true,
    uniforms: {
      reflection: { value: texture },
      dimensions: { value: new THREE.Vector2() },
      tilt: { value: new THREE.Vector3() },
    },
    vertexShader: `
      uniform vec2 dimensions;
      uniform vec3 tilt;
      varying vec2 uvGlass;
      varying float side;
      void main(){
        uvGlass = position.xy;
        side = position.z;
        float x = side * (.96 - dimensions.x) + (2. * position.x - 1.) * dimensions.x;
        float y = .06 + (2. * position.y - 1.) * dimensions.y;
        gl_Position = vec4(x + tilt.x, y + tilt.y + x * tilt.z, 0., 1.);
      }`,
    fragmentShader: `
      uniform sampler2D reflection;
      varying vec2 uvGlass;
      varying float side;
      void main(){
        // Local coordinates run from the outer end to the inboard stay.
        vec2 p = vec2(side < 0. ? uvGlass.x : 1. - uvGlass.x, uvGlass.y);
        p.y += (p.x - .5) * .10;
        float edge = min(min(p.x,1.-p.x)*2.6,min(.946-p.y, p.y-.12));
        edge = min(edge, 1.7*p.x + .79 - p.y);
        edge = min(edge, 1.9*(1.-p.x) + p.y - .31);
        edge = min(edge, 1.7*p.x + p.y - .23);
        vec3 col;
        if (edge < 0.) {
          if (p.y > .16 || abs(p.x+.35*p.y-.82) > .068) discard;
          col = vec3(.008,.013,.019);
        } else if (edge < .088) {
          col = vec3(.011,.015,.021);
          if (edge < .018) col *= .32;
          if (p.y>.88) col += vec3(.085,.103,.113);
          if (edge>.063) col += vec3(.13,.15,.18);
        } else {
          vec2 q = vec2((p.x-.034)/.932, (p.y-.208)/.650);
          float u = q.x * ${mirrorSpan};
          vec2 samplePos = vec2(side < 0. ? 1.-u : u, q.y);
          col = texture2D(reflection, samplePos).rgb;
          col *= vec3(.88,.965,1.);
          col *= 1. - .36*dot(q-.5,q-.5);
        }
        gl_FragColor = vec4(col, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 10000;
  return mesh;
}

export function CockpitMirrors({
  models,
  selected,
  selectedPose,
  track,
  isPlaying,
  mobile,
}) {
  const last = useRef(null);
  const { scale } = track;
  const rear = useMemo(
    () => new THREE.PerspectiveCamera(24, 4, 0.1 * scale, 265 * scale),
    [scale],
  );
  const target = useMemo(() => {
    const height = mobile ? 60 : 96;
    return new THREE.WebGLRenderTarget(4 * height, height);
  }, [mobile]);
  const mirrors = useMemo(() => glass(target.texture), [target]);
  useEffect(
    () => () => {
      target.dispose();
      mirrors.material.dispose();
      mirrors.geometry.dispose();
    },
    [target, mirrors],
  );

  // The selected car, camera, then rivals run at priorities -4, -3, -2.
  // Run after these and before Fiber draws the main image or Studio exports.
  useFrame(({ gl, scene, size, clock }, delta) => {
    const car = models.current.get(selected);
    const pose = selectedPose.current;
    if (!car?.visible || !pose?.visible || !size.width || !size.height) {
      mirrors.visible = false;
      last.current = null;
      return;
    }
    mirrors.visible = true;
    const uniforms = mirrors.material.uniforms;
    const width = Math.min(
      size.width * (size.width < 600 ? 0.19 : 0.17),
      size.height * 0.34,
      200,
    );
    // Keep the cropped 4:1 rear image at its original aspect ratio inside
    // the cutout, with extra room for the graphite rim and mounting stay.
    uniforms.dimensions.value.set(
      width / size.width,
      (width * 0.61) / size.height,
    );
    uniforms.tilt.value.set(
      (pose.head?.yaw || 0) * 0.18,
      -(pose.head?.pitch || 0) * 0.45,
      -(pose.head?.roll || 0) * 0.6,
    );
    const now = clock.elapsedTime * 1000;
    if (
      !shouldRefresh(
        last.current,
        selected,
        pose.time,
        isPlaying,
        now,
        mobile,
        delta * 1000,
      )
    )
      return;
    rear.position
      .set(0, 1.04, -0.65)
      .multiplyScalar(scale)
      .applyQuaternion(car.quaternion)
      .add(car.position);
    rear.quaternion.copy(car.quaternion);
    rear.rotateX(-0.066);
    reflect(gl, scene, rear, target, car, mirrors);
    last.current = { selected, time: pose.time, at: now };
  }, -1);
  return <primitive object={mirrors} dispose={null} />;
}
