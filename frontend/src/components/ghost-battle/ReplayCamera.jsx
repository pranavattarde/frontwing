import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import * as THREE from "three";
import { frameAt } from "./trackside";

const { clamp, degToRad } = THREE.MathUtils;
const defaultView = () => ({ azimuth: 0.55, elevation: 0.245, zoom: 1 });

function circuitEye(track, camera, aspect, center) {
  // Align the longer principal axis of the circuit with the wider screen axis.
  let xx = 0,
    xz = 0,
    zz = 0;
  for (const p of track.route) {
    const x = p.x - center.x,
      z = p.z - center.z;
    xx += x * x;
    xz += x * z;
    zz += z * z;
  }
  const roll =
    0.5 * Math.atan2(2 * xz, xx - zz) + (aspect < 1 ? Math.PI / 2 : 0);
  const eye = new THREE.Vector3(
    -Math.sin(roll) * 0.88,
    1,
    Math.cos(roll) * 0.88,
  ).normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, eye).normalize();
  const up = new THREE.Vector3().crossVectors(eye, right);
  const relative = new THREE.Vector3();
  const tan = Math.tan(degToRad(camera.fov / 2));
  let distance = 0;
  for (const p of track.route) {
    relative.copy(p).sub(center);
    distance = Math.max(
      distance,
      relative.dot(eye) +
        Math.max(
          Math.abs(relative.dot(right)) / (tan * aspect),
          Math.abs(relative.dot(up)) / tan,
        ),
    );
  }
  return eye.multiplyScalar(distance * 1.16).add(center);
}

// Keep controls local to this canvas and invalidate on demand for paused frames.
// Coordinates are relative to the followed car, so an angle survives playback.
function installControls(element, view, mode, change) {
  const pointers = new Map();
  const separation = () => {
    const [a, b] = pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  function down(e) {
    if (e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    element.setPointerCapture(e.pointerId);
  }
  function move(e) {
    const start = pointers.get(e.pointerId);
    if (!start) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    const pinch = pointers.size === 2 ? separation() : 0;
    start.x = e.clientX;
    start.y = e.clientY;
    if (pinch > 0) change("zoom", separation() / pinch);
    else if (mode === "follow") {
      view.azimuth += (dx * 5.8) / Math.max(1, element.clientWidth);
      view.elevation = clamp(
        view.elevation + (dy * 2.1) / Math.max(1, element.clientHeight),
        0.065,
        1.43,
      );
      change("move");
    }
  }
  function up(e) {
    pointers.delete(e.pointerId);
  }
  function wheel(e) {
    if (!e.deltaY) return;
    e.preventDefault();
    change(
      "zoom",
      Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -130, 130) * 0.002),
    );
  }
  function reset() {
    change("reset");
  }
  element.addEventListener("pointerdown", down);
  element.addEventListener("pointermove", move);
  element.addEventListener("lostpointercapture", up);
  element.addEventListener("wheel", wheel, { passive: false });
  element.addEventListener("dblclick", reset);
  return () => {
    element.removeEventListener("pointerdown", down);
    element.removeEventListener("pointermove", move);
    element.removeEventListener("lostpointercapture", up);
    element.removeEventListener("wheel", wheel);
    element.removeEventListener("dblclick", reset);
  };
}

// Fixed trackside camera positions along the reconstructed circuit. Pan to
// the measured car, with a longer lens as it moves away from the platform.
function tracksidePosition(track, pose) {
  const length = track.length / track.scale;
  const distance = pose.station / track.scale;
  const span = length / Math.max(1, Math.round(length / 145));
  const index = Math.floor(distance / span);
  const site = frameAt(track, (index + 0.61) * span);
  const side = index % 2 ? 1 : -1;
  return site.point(site.edge(side) - 1.6 * side, index % 3 ? 6.4 : 9.8);
}

export function ReplayCamera({
  track,
  mode,
  selectedPose,
  focusCode,
  controls,
  cockpit,
}) {
  const { camera, gl, size, invalidate } = useThree();
  const last = useRef(null);
  const view = useMemo(defaultView, [mode]);
  const overview = mode === "circuit",
    onboard = mode === "onboard";
  const aim = useMemo(() => new THREE.Vector3(), []);
  const rotated = useMemo(() => new THREE.Quaternion(), []);
  const frame = useMemo(() => new THREE.Euler(), []);
  const aspect = Math.max(0.1, size.width / Math.max(size.height, 1));

  useLayoutEffect(() => {
    last.current = null;
    const center = track.extent.getCenter(new THREE.Vector3());
    camera.near = track.scale * (overview ? 1.5 : 0.04);
    camera.far = track.scale * (overview ? 30000 : 850);
    camera.fov = overview
      ? 43
      : onboard
        ? clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.92 / aspect)), 59, 90)
        : clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.68 / aspect)), 43, 69);
    const orbit = overview ? new OrbitControls(camera, gl.domElement) : null;
    if (orbit) {
      orbit.zoomToCursor = true;
      orbit.screenSpacePanning = false;
      orbit.minDistance = 15 * track.scale;
      orbit.maxDistance = track.length * 2.5;
      orbit.maxPolarAngle = Math.PI * 0.415;
      orbit.mouseButtons.LEFT = THREE.MOUSE.PAN;
      orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
      orbit.touches.ONE = THREE.TOUCH.PAN;
      orbit.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
      orbit.addEventListener("change", invalidate);
      orbit.listenToKeyEvents(gl.domElement);
      gl.domElement.tabIndex = 0;
      gl.domElement.setAttribute(
        "aria-label",
        "Circuit camera. Use arrow keys to pan, or double-click a corner to zoom.",
      );
    }
    function focusPoint(e) {
      const rect = gl.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        {
          x: (2 * (e.clientX - rect.left)) / rect.width - 1,
          y: 1 - (2 * (e.clientY - rect.top)) / rect.height,
        },
        camera,
      );
      const point = new THREE.Vector3();
      const plane = new THREE.Plane(
        new THREE.Vector3(0, 1, 0),
        -orbit.target.y,
      );
      if (!ray.ray.intersectPlane(plane, point)) return;
      const surface = track.nearest(point);
      if (surface) {
        plane.constant = -surface.y;
        ray.ray.intersectPlane(plane, point);
      }
      const distance = Math.min(orbit.getDistance() * 0.56, 120 * track.scale);
      camera.position.sub(orbit.target).setLength(distance).add(point);
      orbit.target.copy(point);
      orbit.update();
    }
    if (orbit) gl.domElement.addEventListener("dblclick", focusPoint);
    function fit() {
      camera.position.copy(circuitEye(track, camera, aspect, center));
      orbit?.target.copy(center);
      camera.lookAt(center);
      orbit?.update();
    }
    function change(action, factor = 1) {
      if (action === "reset") {
        Object.assign(view, defaultView());
        if (overview) fit();
      }
      if (action === "zoom") {
        if (overview && orbit) {
          const target = orbit.target;
          camera.position.sub(target).divideScalar(factor).add(target);
          orbit.update();
        } else
          view.zoom = clamp(
            view.zoom * factor,
            onboard ? 0.82 : 0.54,
            onboard ? 1.65 : 1.6,
          );
      }
      camera.zoom = onboard || mode === "trackside" ? view.zoom : 1;
      camera.updateProjectionMatrix();
      invalidate();
    }
    if (overview) fit();
    change("move");
    controls.current = change;
    const detach =
      overview || mode === "director"
        ? null
        : installControls(gl.domElement, view, mode, change);
    return () => {
      detach?.();
      gl.domElement.removeEventListener("dblclick", focusPoint);
      orbit?.removeEventListener("change", invalidate);
      orbit?.dispose();
      gl.domElement.removeAttribute("tabindex");
      gl.domElement.removeAttribute("aria-label");
      controls.current = null;
    };
  }, [
    camera,
    controls,
    track,
    mode,
    aspect,
    overview,
    onboard,
    gl,
    invalidate,
    view,
  ]);
  useLayoutEffect(() => {
    last.current = null;
    invalidate();
  }, [focusCode, invalidate]);

  useFrame((_, dt) => {
    const p = selectedPose.current;
    if (!p || overview || !p.visible) return;
    const { scale } = track;
    const { x, y, z, yaw, pitch } = p;
    const cut = Math.floor(p.time / 5) % 3;
    const shot =
      mode === "director" ? ["trackside", "onboard", "follow"][cut] : mode;
    const fov = cockpit
      ? clamp(THREE.MathUtils.radToDeg(2 * Math.atan(1.07 / aspect)), 80, 108)
      : shot === "onboard"
        ? clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.92 / aspect)), 59, 90)
        : clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.68 / aspect)), 43, 69);
    if (shot === "trackside" && p.station != null) {
      camera.position.fromArray(tracksidePosition(track, p));
      aim.set(x, y + 0.53 * scale, z);
      const distance = camera.position.distanceTo(aim) / scale;
      const frameWidth = 14 + 0.14 * distance;
      camera.fov = clamp(
        THREE.MathUtils.radToDeg(
          2 * Math.atan(frameWidth / (2 * distance * aspect)),
        ),
        9,
        64,
      );
      camera.updateProjectionMatrix();
      camera.lookAt(aim);
      last.current = null;
      return;
    }
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (shot === "onboard") {
      // Both points start in chassis space. Move the eye and gaze together,
      // then pivot the gaze independently so braking never becomes a zoom.
      const head = cockpit && p.head;
      if (head) {
        camera.position.set(head.x, 0.823 + head.y, 0.685 + head.z);
        aim.set(
          head.x + 2.515 * Math.tan(head.yaw),
          head.y + 0.32 + 2.515 * Math.tan(head.pitch),
          head.z + 3.2,
        );
      } else {
        camera.position.set(0, cockpit ? 0.823 : 1.23, cockpit ? 0.685 : 0.32);
        aim.set(0, cockpit ? 0.32 : 0.67, 3.2);
      }
      camera.position.multiplyScalar(1.16 * scale).applyQuaternion(p.rotation);
      camera.position.x += x;
      camera.position.y += y;
      camera.position.z += z;
      aim.multiplyScalar(1.16 * scale).applyQuaternion(p.rotation);
      aim.x += x;
      aim.y += y;
      aim.z += z;
    } else {
      // A wrapped yaw difference prevents the camera taking the long way
      // around north. Only the camera heading is damped, never car position.
      const previous = last.current;
      const snap =
        !previous ||
        Math.hypot(x - previous.x, z - previous.z) > 40 * scale ||
        dt > 0.28 ||
        Math.abs(p.time - previous.time) > 0.4;
      const angle = snap ? 0 : yaw - previous.heading;
      const heading = snap
        ? yaw
        : previous.heading +
          Math.atan2(Math.sin(angle), Math.cos(angle)) *
            (1 - Math.exp(-14 * dt));
      last.current = { heading, x, z, time: p.time };
      const radius = 7.5 / view.zoom;
      const horizontal = radius * Math.cos(view.elevation);
      const side = horizontal * Math.sin(view.azimuth);
      const behind = horizontal * Math.cos(view.azimuth);
      // Keep the camera above the road at crests even with a low orbit.
      const h = radius * Math.sin(view.elevation) + 0.43;
      rotated.setFromEuler(frame.set(pitch, heading, 0, "YXZ"));
      camera.position
        .set(side, h, -behind)
        .multiplyScalar(scale)
        .applyQuaternion(rotated);
      camera.position.x += x;
      camera.position.y += y;
      camera.position.z += z;
      const ground = track.nearest(camera.position);
      if (ground)
        camera.position.y = Math.max(
          camera.position.y,
          ground.y + 0.55 * scale,
        );
      const lead = (Math.max(0, Math.cos(view.azimuth)) * 0.78) / view.zoom;
      aim
        .set(0, 0.67 + radius * 0.042, lead)
        .multiplyScalar(scale)
        .applyQuaternion(p.rotation);
      aim.x += x;
      aim.y += y;
      aim.z += z;
    }
    camera.lookAt(aim);
    if (cockpit && p.head) camera.rotateZ(p.head.roll);
  }, -3);
  return null;
}
