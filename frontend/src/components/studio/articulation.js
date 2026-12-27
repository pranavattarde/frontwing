import { Uint8BufferAttribute, Vector3 } from "three";

// Both GLBs are batched by material, not by moving assembly. Label the
// vertices once, before the paint pass replaces the original materials.
export const JOINT = Object.freeze({
  fixed: 0,
  wheel: 1,
  caliper: 2,
  steering: 3,
  front: 4,
  rear: 5,
});

// The flap surfaces, supports and endplates share a material. Select entire
// connected surfaces so that a hinge never tears a triangle in either LOD.
function flaps(g, matrix, joints) {
  const positions = g.attributes.position;
  const indices = g.index.array;
  const parent = new Uint32Array(positions.count);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(indices[i]);
    parent[root(indices[i + 1])] = a;
    parent[root(indices[i + 2])] = a;
  }
  const bounds = new Map(),
    p = new Vector3();
  for (let i = 0; i < positions.count; i++) {
    const id = root(i);
    p.fromBufferAttribute(positions, i).applyMatrix4(matrix);
    const b = bounds.get(id);
    if (!b) bounds.set(id, { left: p.x, right: p.x, lo: p.z, hi: p.z });
    else {
      b.left = Math.min(b.left, p.x);
      b.right = Math.max(b.right, p.x);
      b.lo = Math.min(b.lo, p.z);
      b.hi = Math.max(b.hi, p.z);
    }
  }
  for (const b of bounds.values()) {
    if (b.hi - b.lo > 1.7 && b.left > -2.7 && b.right < -2.1)
      b.id = JOINT.front;
    else if (b.hi - b.lo > 1 && b.left > 2.14) b.id = JOINT.rear;
  }
  for (let i = 0; i < positions.count; i++)
    joints[i] = bounds.get(root(i)).id || 0;
}

export function tagJoints(mesh) {
  const name = mesh.material.name;
  const g = mesh.geometry;
  const positions = g.attributes.position;
  const joints = new Uint8Array(positions.count);
  if (/^(Wheel_|Rubber|Tire_Paint).*V4$/.test(name)) joints.fill(JOINT.wheel);
  if (name === "BrakeCaliper") joints.fill(JOINT.caliper);
  if (name === "Carbon") flaps(g, mesh.matrixWorld, joints);
  if (/^(Carbon|Leather|Glass|Blue|Yellow|Gold|BrakeMetal)$/.test(name)) {
    const v = new Vector3();
    for (let i = 0; i < positions.count; i++) {
      const { x, y, z } = v
        .fromBufferAttribute(positions, i)
        .applyMatrix4(mesh.matrixWorld);
      if (name === "Gold" && Math.abs(z) > 0.9) joints[i] = JOINT.wheel;
      if (
        name === "BrakeMetal" &&
        Math.abs(z) > 0.58 &&
        Math.abs(Math.abs(x) - 1.7) < 0.2
      )
        joints[i] = JOINT.wheel;
      if (
        x > -1.05 &&
        x < -0.95 &&
        y > 0.54 &&
        y < 0.718 &&
        Math.abs(z) < 0.175
      )
        joints[i] = JOINT.steering;
    }
  }
  g.setAttribute("joint", new Uint8BufferAttribute(joints, 1));
}

// Coordinates in metres, looking down the -X axis. Spin the rim and rubber
// about the hub, then steer the entire front upright (including the caliper).
// The inner tyre steers a little further than the outer one.
export const articulation = `
  attribute float joint;
  uniform vec4 actuation;
  uniform float preview;
  varying float highlight;
  mat2 turn(float a) {
    float s = sin(a), c = cos(a);
    return mat2(c,s,-s,c);
  }
  void articulate(inout vec3 p, inout vec3 n) {
    highlight = 0.;
    if (joint == 0.) return;
    if (joint <= 2.) {
      bool front = p.x < 0.;
      vec3 hub = vec3(front ? -1.70 : 1.70, .375, sign(p.z)*(front ? .81 : .765));
      p -= hub;
      if (joint == 1.) {
        mat2 spin = turn(actuation.x);
        p.xy = spin*p.xy;
        n.xy = spin*n.xy;
      }
      if (front) {
        float lock = actuation.y;
        mat2 steer = turn(-atan(tan(lock)/(1.-.238*sign(hub.z)*tan(lock))));
        p.xz = steer*p.xz;
        n.xz = steer*n.xz;
      }
      p += hub;
      if (preview == 1. || (front && preview == 3.)) highlight = 1.;
    } else if (joint == 3.) {
      mat2 wheel = turn(5.7*actuation.y);
      p.yz = wheel*(p.yz-vec2(.627,0.))+vec2(.627,0.);
      n.yz = wheel*n.yz;
    } else {
      // The front flap follows the swept leading edge, fixed under the nose.
      float t = min(1.,abs(p.z)/.878);
      vec2 hinge = vec2(2.167,.920);
      float angle = -.46*actuation.w;
      if (joint == 4.) {
        float rise = sin(3.14159265*t);
        hinge = vec2(-2.664+.345*smoothstep(0.,1.,t), .15+.12*rise*rise);
        angle = .32*actuation.z*smoothstep(.07,.15,abs(p.z));
      }
      mat2 flap = turn(angle);
      p.xy = flap*(p.xy-hinge)+hinge;
      n.xy = flap*n.xy;
    }
    if (joint == preview) highlight = 1.;
  }
`;
