import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { createSprayField, rainSeeds } from "./rainField.js";

const streaks = `
  uniform float metres, seconds;
  attribute float tail;
  varying float opacity;
  void main() {
    vec3 cell = vec3(46., 23., 46.);
    vec3 wind = vec3(1.6, -9., -1.2);
    // Tile in physical metres rather than screen pixels. Camera changes and
    // the split and rear view passes all see the same falling drops.
    vec3 eye = cameraPosition / metres;
    vec3 p = mod(position * cell + seconds * wind - eye + cell * .5, cell) - cell * .5;
    float d = length(p);
    opacity = mix(.26,.035,step(.01,tail)) * smoothstep(1.4,4.,d)
      * (1. - smoothstep(8.,22.,d)) * (1. - smoothstep(8.,11.,abs(p.y)));
    p -= wind * (.031 * tail);
    gl_Position = projectionMatrix * viewMatrix * vec4((eye+p)*metres,1.);
  }`;

const droplets = 8;
const mist = `
  uniform float metres;
  attribute vec4 origin, plume;
  varying float opacity;
  varying vec2 corner;
  vec3 spraySeed(float s) {
    vec3 a = fract(s * vec3(.1031, .11369, .13787));
    a += dot(a, a.yzx + 31.32);
    return fract((a.xxy + a.yzz) * a.zyx);
  }
  void main() {
    float slot = mod(float(gl_InstanceID),${droplets}.);
    float side = 2. * mod(slot,2.) - 1.;
    vec3 seed = spraySeed(plume.z + slot * 123.45);
    float age = plume.x;
    float speed = plume.y;
    float load = smoothstep(3.3,60.,speed);
    vec3 forward = vec3(sin(origin.w),0.,cos(origin.w));
    vec3 across = vec3(forward.z,0.,-forward.x);
    // The rear hub is 1.7 m behind the model origin. The wake retains a
    // little forward momentum, rises off the tread and spreads outwards.
    vec3 offset = forward * (-1.97 + age * speed * (.15 + .24 * seed.x));
    offset += across * side * (.83 + .14 * seed.y + age * (seed.y * 7. - 2.));
    offset.y = .12 + (.24 + load) * age * (3. + 5. * seed.z - 4.9 * age);
    vec4 center = viewMatrix * vec4(origin.xyz + offset * metres,1.);
    float size = (.12 + age * (1.7 + 2. * seed.x)) * (.55 + .85 * load);
    float fine = step(4.,slot);
    corner = position.xy * 2.;
    center.xy += corner * vec2(1.2,.82) * size * mix(1.,.16,fine) * metres;
    opacity = (.12 + fine * .24) * sqrt(load) * plume.w
      * (1. - smoothstep(.035,.36,age)) * smoothstep(.9,3.,-center.z / metres);
    gl_Position = projectionMatrix * center;
  }`;

const wetColour = `
  varying float opacity;
  #ifdef SPRAY
    varying vec2 corner;
  #endif
  void main() {
    float a = opacity;
    #ifdef SPRAY
      float shape = max(0., 1. - dot(corner, corner));
      a *= shape * shape;
    #endif
    gl_FragColor = vec4(.66,.75,.83,a);
    #include <colorspace_fragment>
  }`;

function weather(mobile, scale) {
  const uniforms = { metres: { value: scale }, seconds: { value: 0 } };
  const material = (spray) =>
    new THREE.ShaderMaterial({
      uniforms,
      defines: spray ? { SPRAY: 1 } : {},
      vertexShader: spray ? mist : streaks,
      fragmentShader: wetColour,
      depthWrite: false,
      transparent: true,
    });
  const { positions, lengths } = rainSeeds(mobile ? 3200 : 6800);
  const rain = new THREE.BufferGeometry();
  rain.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  rain.setAttribute("tail", new THREE.BufferAttribute(lengths, 1));
  const drops = new THREE.LineSegments(rain, material(false));
  const field = createSprayField(mobile);
  const spray = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  spray.setAttribute("position", quad.attributes.position);
  spray.setIndex(quad.index);
  for (const key of ["origin", "plume"]) {
    const attribute = new THREE.InstancedBufferAttribute(
      field[key],
      4,
      false,
      droplets,
    );
    spray.setAttribute(key, attribute.setUsage(THREE.DynamicDrawUsage));
  }
  spray.instanceCount = 0;
  const wakes = new THREE.Mesh(spray, material(true));
  const group = new THREE.Group();
  group.name = "rain-and-tyre-spray";
  for (const object of [wakes, drops]) {
    object.frustumCulled = false;
    object.raycast = () => {};
    object.renderOrder = 4;
    group.add(object);
  }
  function dispose() {
    for (const object of group.children) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
  return { group, uniforms, field, spray, dispose };
}

export function WetTrackEffects({
  track,
  models,
  motions,
  readTime,
  selectedPose,
  mobile,
  mode,
}) {
  const { scale } = track;
  const rain = useMemo(() => weather(mobile, scale), [mobile, scale]);
  useEffect(() => rain.dispose, [rain]);
  useFrame(({ camera }) => {
    const clock = readTime();
    // Lap comparisons scrub in metres. Use the reference driver's lap
    // seconds for rainfall and each car's independent clock for its spray.
    const inDistance = motions[0]?.driver.timeAtDistance;
    rain.uniforms.seconds.value = inDistance
      ? (selectedPose.current?.time ?? inDistance(clock))
      : clock;
    // Each split camera intentionally isolates one car. Do not show wakes
    // from hidden opponents in either half of the scene.
    const count =
      mode === "split"
        ? 0
        : rain.field.fill(
            motions,
            models.current,
            clock,
            camera.position,
            scale,
          );
    rain.spray.instanceCount = count * droplets;
    if (count) {
      rain.spray.attributes.origin.needsUpdate = true;
      rain.spray.attributes.plume.needsUpdate = true;
    }
  }, -1.5);
  return <primitive object={rain.group} dispose={null} />;
}
