// Commands are persistent. A transient preview must never change a user's
// selection, even if the pointer leaves while a flap is still moving.
const initial = {
  wheels: false,
  steering: 0,
  front: false,
  rear: false,
  selected: "wheels",
  hover: null,
  preview: null,
  inspect: false,
};

export function createMechanics(wake, quiet = false, selected = "wheels") {
  let state = { ...initial, selected, quiet };
  const pose = { angle: 0, speed: 0, lock: 0, front: 0, rear: 0 };
  const listeners = new Set();
  function update(next) {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
    wake();
  }
  function preview(part) {
    if (part === state.hover) return;
    update({ hover: part, preview: state.quiet ? null : part });
  }
  function toggle(part) {
    let value = !state[part];
    if (part === "steering")
      value = state.steering === 0 ? 1 : state.steering === 1 ? -1 : 0;
    if (part === "wheels" && state.quiet) {
      pose.angle = (pose.angle + Math.PI / 2) % (Math.PI * 2);
      value = false;
    }
    update({ selected: part, preview: null, [part]: value });
  }
  function setQuiet(value) {
    if (value === state.quiet) return;
    update({ quiet: value, preview: null, wheels: false });
  }
  // Use an exponential velocity response and integrate it analytically, so a
  // 30 Hz phone and a 120 Hz display roll through the same angle.
  function advance(ms) {
    const { quiet, preview } = state;
    const targetSpeed = quiet
      ? 0
      : state.wheels
        ? 8.4
        : preview === "wheels"
          ? 4.6
          : 0;
    const tau = targetSpeed ? 165 : 240;
    const diff = pose.speed - targetSpeed;
    const decay = Math.exp(-ms / tau);
    if (!quiet)
      pose.angle =
        (pose.angle + (targetSpeed * ms + diff * tau * (1 - decay)) * 0.001) %
        (Math.PI * 2);
    pose.speed = quiet ? 0 : targetSpeed + diff * decay;
    if (pose.speed < 0.025 && !targetSpeed) pose.speed = 0;
    let moving = pose.speed !== 0 || targetSpeed !== 0;
    function approach(key, to, response) {
      const delta = pose[key] - to;
      if (quiet || Math.abs(delta) < 0.0007) pose[key] = to;
      else {
        pose[key] = to + delta * Math.exp(-ms / response);
        moving = true;
      }
    }
    approach(
      "lock",
      state.steering * 0.245 || (preview === "steering" ? 0.18 : 0),
      95,
    );
    approach("front", Number(state.front || preview === "front"), 75);
    approach("rear", Number(state.rear || preview === "rear"), 90);
    return moving;
  }
  return {
    pose,
    advance,
    preview,
    toggle,
    setQuiet,
    snapshot: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    inspect() {
      update({ inspect: !state.inspect, preview: null });
    },
    wide() {
      if (state.inspect) update({ inspect: false, preview: null });
    },
    reset() {
      pose.speed = pose.angle = 0;
      update({ ...initial, selected });
    },
    roll() {
      if (state.quiet || state.wheels) return;
      pose.speed = 3.6;
      wake();
    },
  };
}
