import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
} from "three";
import { ramp } from "./sequence.js";

// Illustrative ribbons in chassis coordinates, following the sweep of
// the physical hinge in studio/articulation.js. Each ribbon climbs over
// the main plane, then turns with its flap and skirts the front tyre.
export function wingFlow() {
  const xyz = [],
    stream = [],
    indices = [];
  const steps = 64;
  for (const side of [-1, 1]) {
    for (const band of [0.21, 0.3, 0.4, 0.52, 0.64, 0.75, 0.82]) {
      const t = band / 0.878;
      const hinge = -2.664 + 0.345 * ramp(t);
      const rise = 0.168 + 0.126 * Math.sin(Math.PI * t) ** 2;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = hinge - 1.21 + 1.96 * u;
        const y = 0.095 + rise * ramp(x, hinge - 0.86, hinge + 0.04);
        const exit = ramp(x, hinge, hinge + 0.69);
        const z = band + 0.42 * exit * ramp(band, 0.5, 0.71);
        const bend = 0.19 * ramp(x, hinge, hinge + 0.52);
        const n = xyz.length / 3;
        for (const edge of [-1, 1]) {
          xyz.push(x, y + 0.042 * exit, side * z + edge * 0.006);
          stream.push(u, edge, bend, band);
        }
        if (i) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(xyz, 3));
  geometry.setAttribute("stream", new Float32BufferAttribute(stream, 4));
  geometry.setIndex(indices);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
    uniforms: {
      flap: { value: 0 },
      travel: { value: 0 },
      opacity: { value: 0 },
    },
    vertexShader: `
      attribute vec4 stream;
      varying vec3 ribbon;
      uniform float flap;
      void main() {
        ribbon = stream.xyw;
        vec3 p = position;
        p.y += flap * stream.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }
    `,
    fragmentShader: `
      varying vec3 ribbon;
      uniform float travel, opacity;
      void main() {
        float u = ribbon.x;
        float fade = smoothstep(.03,.28,u)*(1.-smoothstep(.69,.99,u));
        float centre = 1.-smoothstep(.13,1.,abs(ribbon.y));
        float pulse = fract(1.47*u - travel + ribbon.z*2.9);
        vec3 ink = mix(vec3(.73,.88,1.),vec3(1.,.26,.065),smoothstep(.59,.79,ribbon.z));
        gl_FragColor = vec4(ink, opacity * fade * centre * (.32+.67*pow(pulse,5.)));
        #include <colorspace_fragment>
      }
    `,
  });
  return {
    mesh: new Mesh(geometry, material),
    update(flap, travel, opacity) {
      material.uniforms.flap.value = flap;
      material.uniforms.travel.value = travel;
      material.uniforms.opacity.value = opacity;
    },
    dispose() {
      material.dispose();
      geometry.dispose();
    },
  };
}
