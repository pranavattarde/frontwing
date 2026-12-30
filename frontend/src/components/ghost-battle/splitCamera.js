import * as THREE from "three";

function onboard(camera, aim, car, aspect, scale, cockpit) {
  const fov = THREE.MathUtils.radToDeg(
    2 * Math.atan((cockpit ? 1.07 : 1.06) / aspect),
  );
  camera.aspect = aspect;
  camera.near = (cockpit ? 0.04 : 0.035) * scale;
  camera.far = 850 * scale;
  camera.fov = cockpit
    ? THREE.MathUtils.clamp(fov, 80, 108)
    : THREE.MathUtils.clamp(fov, 55, 93);
  camera.updateProjectionMatrix();

  // Match ReplayCamera's eye point and gaze in each chassis' local frame.
  const head = cockpit && car.userData.head;
  camera.position.set(0, cockpit ? 0.823 : 1.23, cockpit ? 0.685 : 0.32);
  aim.set(0, cockpit ? 0.32 : 0.67, 3.2);
  if (head) {
    camera.position.add(head);
    aim.add(head);
    aim.x += 2.515 * Math.tan(head.yaw);
    aim.y += 2.515 * Math.tan(head.pitch);
  }
  camera.position
    .multiplyScalar(1.16 * scale)
    .applyQuaternion(car.quaternion)
    .add(car.position);
  aim
    .multiplyScalar(1.16 * scale)
    .applyQuaternion(car.quaternion)
    .add(car.position);
  camera.lookAt(aim);
  if (head) camera.rotateZ(head.roll);
}

export function createSplitPass() {
  const camera = new THREE.PerspectiveCamera();
  const aim = new THREE.Vector3();
  const pixels = new THREE.Vector2();
  const viewport = new THREE.Vector4();
  const scissor = new THREE.Vector4();
  const shown = new Set();

  return ({ gl, scene, size }, cars, primary, secondary, scale, cockpit) => {
    // Match the CSS driver labels. Cut once in device pixels so an odd
    // dimension or fractional pixel ratio cannot leave a one-pixel seam.
    const stack = size.width / size.height < 31 / 20;
    gl.getDrawingBufferSize(pixels);
    if (pixels.x < 2 || pixels.y < 2) return;
    const dpr = gl.getPixelRatio();
    const cut = Math.floor((stack ? pixels.y : pixels.x) / 2);
    const clip = gl.getScissorTest();
    gl.getViewport(viewport);
    gl.getScissor(scissor);
    try {
      for (const car of cars.values()) {
        if (car.visible) shown.add(car);
        car.visible = false;
      }
      gl.setScissorTest(true);
      for (let i = 0; i < 2; i++) {
        const x = !stack && i ? cut : 0;
        const y = stack && !i ? cut : 0;
        const w = stack ? pixels.x : i ? pixels.x - cut : cut;
        const h = !stack ? pixels.y : i ? cut : pixels.y - cut;
        gl.setViewport(x / dpr, y / dpr, w / dpr, h / dpr);
        gl.setScissor(x / dpr, y / dpr, w / dpr, h / dpr);
        const car = cars.get(i ? secondary : primary);
        if (!shown.has(car)) {
          gl.clear();
          continue;
        }
        car.visible = true;
        onboard(camera, aim, car, w / h, scale, cockpit);
        gl.render(scene, camera);
        car.visible = false;
      }
    } finally {
      for (const car of shown) car.visible = true;
      shown.clear();
      gl.setScissorTest(clip);
      gl.setViewport(viewport);
      gl.setScissor(scissor);
    }
  };
}
