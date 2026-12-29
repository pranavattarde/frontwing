import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
} from "three";

// An illustrative flow field, not a CFD result. The centre bundle clears
// the airbox, two outer sheets split at the front tyres, then rejoin behind
// the rear axle. Distances use the car's own metre coordinate system.
export function streamline(x, lane, offset) {
  const hump = (centre, width) => Math.exp(-(((x - centre) / width) ** 2));
  const front = hump(-1.7, 0.73),
    rear = hump(1.7, 0.76);
  const nose = hump(-2.51, 0.57),
    body = hump(-0.06, 1.54);
  const wing = hump(2.19, 0.69);
  let y = 0.15 + offset * 0.48;
  let z = Math.abs(lane);
  if (z <= 0.35) {
    y += 0.27 * nose + 0.34 * front + 1.13 * body + 0.91 * wing;
    z *= 1 + 0.25 * body;
  } else if (z <= 0.78) {
    y += 0.14 * nose + 0.61 * (front + rear) + 0.67 * body + 0.37 * wing;
    z += 0.08 * (front + rear);
  } else {
    z += 0.25 * (front + rear) + 0.16 * nose + 0.076 * body;
    y += 0.11 * nose + 0.09 * front + 0.18 * rear;
  }
  return [x, y, Math.sign(lane) * z];
}

// Extrude all streaks toward the camera in one indexed draw. Only a uniform
// changes as air passes through the model, with no per-frame particle CPU work.
export function tunnel(lite) {
  const xyz = [],
    data = [],
    indices = [];
  const steps = lite ? 68 : 104;
  const profiles = lite
    ? [0, 0.32, 0.64, 0.88]
    : [0, 0.23, 0.42, 0.61, 0.83, 0.98];
  let stream = 0;
  for (const band of profiles) {
    for (const sign of band ? [-1, 1] : [1]) {
      const count = band > 0.78 ? 5 : 3;
      for (let row = 0; row < count; row++, stream++) {
        const offset = row / (count - 1);
        for (let i = 0; i <= steps; i++) {
          const x = -4.55 + (8.6 * i) / steps;
          const point = streamline(x, sign * band, offset);
          const index = xyz.length / 3;
          for (const side of [-1, 1]) {
            xyz.push(...point);
            data.push(side, stream * 0.381966, band);
          }
          if (i)
            indices.push(
              index - 2,
              index - 1,
              index,
              index,
              index - 1,
              index + 1,
            );
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(xyz, 3));
  geometry.setAttribute("stream", new Float32BufferAttribute(data, 3));
  geometry.setIndex(indices);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
    uniforms: { travel: { value: 0 }, power: { value: 0 } },
    vertexShader: `
      attribute vec3 stream;
      varying vec4 line;
      uniform float power;
      void main(){
        vec3 p = position;
        float wake = smoothstep(1.92,3.85,p.x);
        float wing = exp(-pow(abs(p.x-2.3)*1.2,2.));
        p.y += (1.-power)*(.28*wake+.08*wing);
        p.z += sign(p.z)*.08*wake*sin(stream.y*6.);
        vec4 mv = modelViewMatrix*vec4(p,1.);
        vec3 tangent = mat3(modelViewMatrix)*vec3(1.,.04,0.);
        vec2 axis = vec2(-tangent.y,tangent.x);
        mv.xy += normalize(axis+vec2(.0001))*stream.x*.0075;
        line = vec4(p.x, stream);
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec4 line;
      uniform float travel, power;
      void main(){
        float fade = smoothstep(-4.54,-2.9,line.x)*(1.-smoothstep(2.36,4.,line.x));
        float wave = fract(line.x*.29+line.z-travel);
        float head = pow(wave,6.);
        vec3 color = mix(vec3(.51,.83,1.),vec3(1.,.3,.095),step(.8,line.w));
        float glow = 1.-smoothstep(.12,1.,abs(line.y));
        gl_FragColor = vec4(color,fade*(.17+.83*head)*glow*smoothstep(0.,.13,power));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  return {
    mesh,
    update(power, distance) {
      material.uniforms.power.value = power;
      material.uniforms.travel.value = distance;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
