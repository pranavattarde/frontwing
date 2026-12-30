import { sampleAtTime } from "./replayMath.js";
import { curvatureAtTime } from "./replayKinematics.js";

const gravity = 9.81;

// Filter in lap seconds, never wall time. Looking further into the apex than
// the helmet leans, and lagging the deceleration, separates gaze from inertia.
// All outputs are local metres/radians, with +X to the driver's left.
export function headAtTime(kinematics, samples, reading, contact, out) {
  const { t, s } = reading;
  const v = Math.max(0, s / 3.6);
  const now = curvatureAtTime(kinematics, t);
  const past = curvatureAtTime(kinematics, t - 0.18);
  const near = curvatureAtTime(kinematics, t + 0.14);
  const ahead = curvatureAtTime(kinematics, t + 0.32);
  const yawRate = v * (0.2 * now + 0.45 * near + 0.35 * ahead);
  const lateralG = (v * v * (0.4 * past + 0.45 * now + 0.15 * near)) / gravity;
  const lean = Math.tanh(lateralG / 3.1);
  const gaze = Math.tanh(yawRate / 0.83);

  // A centred speed difference is less sensitive to quantised speeds than
  // the derivative of a single sample. Do not difference across data gaps.
  const earlier = sampleAtTime(samples, t - 0.28);
  const later = sampleAtTime(samples, t + 0.12);
  const start = Number.isFinite(earlier?.s) ? earlier : reading;
  const end = Number.isFinite(later?.s) ? later : reading;
  const decel =
    end.t > start.t ? (start.s - end.s) / (3.6 * (end.t - start.t)) : 0;
  const load = Math.tanh(decel / (3 * gravity));

  // A wheel on the bevel compresses that side, with a short, higher
  // frequency component through the seat. No free-running camera shake.
  const strike = Math.abs(contact) * Math.min(1, v / 35);
  const phase = t * Math.PI * 2;
  const heave =
    strike * (0.0045 * Math.sin(phase * 11) + 0.002 * Math.sin(phase * 17.3));
  out.x = 0.019 * gaze - 0.008 * lean;
  out.y = -0.009 * load - 0.003 * lean * lean + heave;
  out.z = 0.022 * load;
  out.yaw = 0.143 * gaze;
  out.pitch = -0.043 * load + heave * 0.7;
  out.roll = 0.047 * lean + Math.sign(contact) * heave * 1.8;
  return out;
}
