import { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

// Render the same scene twice to separate viewports of one GPU context.
// Each onboard isolates one timed run, including where ghost traces overlap.
export function ReplaySplit({ primary, secondary, models, track }) {
  const cam = useMemo(() => new THREE.PerspectiveCamera(), []);
  const aim = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ gl, scene, size }) => {
    const w = Math.max(1, size.width),
      h = Math.max(1, size.height);
    const stack = w / h < 1.55;
    const width = stack ? w : w / 2,
      height = stack ? h / 2 : h;
    cam.aspect = width / height;
    cam.near = 0.035 * track.scale;
    cam.far = 850 * track.scale;
    cam.fov = THREE.MathUtils.clamp(
      THREE.MathUtils.radToDeg(2 * Math.atan(1.06 / cam.aspect)),
      55,
      93,
    );
    cam.updateProjectionMatrix();
    const shown = [];
    for (const car of models.current.values()) {
      if (car.visible) shown.push(car);
      car.visible = false;
    }
    const scissor = gl.getScissorTest();
    const previous = gl.getViewport(new THREE.Vector4());
    const previousBox = gl.getScissor(new THREE.Vector4());
    try {
      gl.setScissorTest(true);
      for (const [index, code] of [primary, secondary].entries()) {
        const car = models.current.get(code);
        const x = stack ? 0 : index * width,
          y = stack ? (1 - index) * height : 0;
        gl.setViewport(x, y, width, height);
        gl.setScissor(x, y, width, height);
        if (!car || !shown.includes(car)) {
          gl.clear();
          continue;
        }
        car.visible = true;
        cam.position
          .set(0, 1.19, -0.315)
          .multiplyScalar(1.16 * track.scale)
          .applyQuaternion(car.quaternion)
          .add(car.position);
        aim
          .set(0, 0.67, 3.2)
          .multiplyScalar(1.16 * track.scale)
          .applyQuaternion(car.quaternion)
          .add(car.position);
        cam.lookAt(aim);
        gl.render(scene, cam);
        car.visible = false;
      }
    } finally {
      for (const car of shown) car.visible = true;
      gl.setScissorTest(scissor);
      gl.setViewport(previous);
      gl.setScissor(previousBox);
    }
  }, 1);
  return null;
}
