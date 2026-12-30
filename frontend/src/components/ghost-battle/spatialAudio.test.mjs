import test from "node:test";
import assert from "node:assert/strict";
import { createEngineAudio } from "./engineAudio.js";
import { spatialCue, nearbyEngines } from "./spatialAudio.js";
import { prepareMotion } from "./replayMath.js";

const listener = { x: 0, y: 0, z: 0, yaw: 0 };
const slots = [{}, {}];

test("pan follows the cockpit and falloff respects elevation and world units", () => {
  const hear = (x, y, z, scale = 1) =>
    spatialCue(listener, { ...listener, x, y, z }, scale);
  assert.equal(hear(-4, 0, 0).pan, 1);
  assert.equal(hear(4, 0, 0).pan, -1);
  assert.equal(hear(0, 0, 0).pan, 0);
  assert.deepEqual(hear(4, 3, 0), hear(2, 1.5, 0, 0.5));
  assert.ok(hear(2, 5, 0).level < hear(2, 0, 0).level);
  assert.ok(hear(0, 0, -4).brightness < hear(0, 0, 4).brightness);
  assert.equal(hear(0, 90, 0), null);
  assert.equal(
    spatialCue({ ...listener, yaw: Math.PI / 2 }, { ...listener, z: 4 }, 1).pan,
    1,
  );
});

test("Doppler follows closing velocity with bounded pitch and no frame history", () => {
  const hear = (speed) =>
    spatialCue(listener, { ...listener, z: 8 }, 1, 180, speed);
  assert.equal(hear(180).doppler, 1);
  assert.equal(hear(undefined).doppler, 1);
  assert.ok(hear(150).doppler > 1);
  assert.ok(hear(190).doppler < 1);
  assert.equal(hear(0).doppler, 1.12);
  assert.equal(hear(400).doppler, 0.88);
});

function car(code, x, rpm = 10500) {
  const telemetry = [0, 1].map((t) => ({
    t,
    x,
    y: 0,
    z: -t,
    s: 100,
    rpm,
    th: 78,
  }));
  return { driver: { code, telemetry }, points: prepareMotion(telemetry) };
}

test("two nearest measured rivals use independent lap clocks and reject gaps, missing RPM and the listener", () => {
  const late = car("LATE", 8);
  late.driver.start_offset_s = 0.4;
  const distance = car("LAP", 4);
  distance.driver.timeAtDistance = (clock) => clock / 2;
  distance.driver.car_samples = [
    { t: 0, rpm: 6000 },
    { t: 1, rpm: 10000 },
  ];
  const gap = car("GAP", 2);
  gap.driver.segment = true;
  gap.driver.quality = { gaps: [[0, 1]] };
  const field = [
    car("ME", 0),
    car("OUT", 1, null),
    gap,
    car("FAR", 45),
    late,
    distance,
  ];
  const result = nearbyEngines(field, "ME", listener, 180, 0.8, 1, slots);
  assert.deepEqual(
    result.map(({ driver }) => driver.code),
    ["LAP", "LATE"],
  );
  assert.equal(result[0].reading.rpm, 7600);
  assert.equal(result[1].reading.t, 0.4);
});

// Inspect the stereo branches without opening an audio device.
function rig() {
  const panners = [];
  const sources = [];
  const param = () => ({
    cancelScheduledValues() {},
    setValueAtTime(value) {
      this.value = value;
    },
    setTargetAtTime(value) {
      this.value = value;
    },
  });
  const node = () => ({
    connect(destination) {
      destination.input = this;
    },
    disconnect() {},
  });
  const voice = () => {
    const oscillator = {
      ...node(),
      frequency: param(),
      setPeriodicWave() {},
      start() {},
      stop() {
        this.stopped = true;
      },
    };
    sources.push(oscillator);
    return oscillator;
  };
  const context = {
    currentTime: 0,
    destination: {},
    sampleRate: 1000,
    createStereoPanner() {
      const panner = { ...node(), pan: param() };
      panners.push(panner);
      return panner;
    },
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
    createWaveShaper: node,
    createOscillator: voice,
    createPeriodicWave() {},
    createBuffer: () => ({ getChannelData: () => new Float32Array(20) }),
    createBufferSource: voice,
  };
  const audio = createEngineAudio(context);
  const field = [car("ME", 0), car("LEFT", 2), car("RIGHT", -3, 9000)];
  function advance(code = "ME", rpm = 8900) {
    context.currentTime += 0.05;
    const t = context.currentTime;
    audio.update(
      { code },
      { t, measured: true, rpm, s: 100 },
      0,
      field,
      { ...listener, z: t },
      t,
      1,
    );
  }
  return { audio, advance, panners, sources };
}

test("two fixed voices pan independently, follow rival RPM, mute on demand and reset with the listener", () => {
  const { audio, advance, panners, sources } = rig();
  const count = sources.length;
  const silent = () => panners.every((p) => p.input.gain.value === 0);
  advance();
  assert.equal(panners.length, 2);
  assert.ok(panners[0].pan.value < 0 && panners[1].pan.value > 0);
  assert.equal(panners[1].input.input.input.frequency.value, 9000 / 120);
  assert.ok(!silent());
  audio.setRivals(false);
  advance();
  assert.ok(silent());
  audio.setRivals(true);
  advance("LEFT");
  assert.ok(!silent());
  assert.equal(panners[0].pan.value, 0);
  advance("LEFT", null);
  assert.ok(silent());
  advance();
  audio.silence();
  assert.ok(silent());
  audio.dispose();
  assert.equal(sources.length, count);
  assert.ok(sources.every((s) => s.stopped));
});
