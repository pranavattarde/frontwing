import test from "node:test";
import assert from "node:assert/strict";
import { createEngineAudio } from "./engineAudio.js";
import { sampleAtTime } from "./replayMath.js";

const ferrari = { code: "LEC", team_name: "Scuderia Ferrari" };
const frame = { measured: true, t: 0, g: 3, rpm: 12000, th: 100 };

// Inspect the Web Audio commands against a controllable playback clock.
function rig() {
  const nodes = [],
    ramps = [];
  const param = () => ({
    events: [],
    cancelScheduledValues(t) {
      this.events = this.events.filter((e) => e.t < t);
    },
    setValueAtTime(value, t) {
      assert.ok(Number.isFinite(value));
      this.events.push({ value, t });
    },
    setTargetAtTime(value, t) {
      this.setValueAtTime(value, t);
    },
    linearRampToValueAtTime(value, t) {
      ramps.push({ value, t });
    },
  });
  const node = () => {
    const n = {
      connect(destination) {
        this.output = destination;
      },
      disconnect() {
        this.disconnected = true;
      },
    };
    nodes.push(n);
    return n;
  };
  const source = () =>
    Object.assign(node(), {
      start() {
        this.active = true;
      },
      stop() {
        assert.ok(this.active);
        this.active = false;
      },
    });
  const context = {
    destination: {},
    sampleRate: 44100,
    currentTime: 0,
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: source,
    createPeriodicWave: (_, coefficients) => coefficients,
    createGain: () => Object.assign(node(), { gain: param() }),
    createWaveShaper: node,
    createBiquadFilter: () =>
      Object.assign(node(), { frequency: param(), Q: param() }),
    createOscillator: () =>
      Object.assign(source(), {
        frequency: param(),
        setPeriodicWave(wave) {
          this.wave = wave;
        },
      }),
  };
  const engine = createEngineAudio(context);
  const master = nodes.find((n) => n.output === context.destination).gain;
  const collector = nodes.find((n) => n.wave?.[6] === 1);
  function play(patch, driver = ferrari, dt = 0.02) {
    context.currentTime += dt;
    engine.update(driver, { ...frame, ...patch });
  }
  return { engine, nodes, ramps, context, master, collector, play };
}

test("combustion follows interpolated RPM and changes load without changing firing order", () => {
  const { engine, collector, master, play } = rig();
  const samples = [frame, { ...frame, rpm: 10000, t: 0.2, g: 4 }];
  engine.update(ferrari, sampleAtTime(samples, 0.1));
  assert.equal(collector.frequency.events.at(-1).value, 11000 / 120);
  const throttle = collector.output.gain.events.at(-1).value;
  play({ t: 0.12, rpm: 11000, th: 0, br: true });
  assert.ok(collector.output.gain.events.at(-1).value < throttle);
  assert.equal(collector.frequency.events.at(-1).value, 11000 / 120);
  assert.equal(master.events.at(-1).value, 0, "stale frames expire");
  assert.ok(master.events.at(-2).value > 0);
});

test("constructor profiles differ at identical RPM and recognize historical names", () => {
  const { nodes, play } = rig();
  function profile(team_name) {
    play({}, { code: "CAR", team_name });
    return nodes
      .filter((n) => n.frequency)
      .map((n) => [
        n.frequency.events.at(-1)?.value,
        n.output.gain?.events.at(-1)?.value,
      ])
      .flat()
      .join("/");
  }
  const teams = [
    "Red Bull Racing",
    "Racing Bulls",
    "Scuderia Ferrari",
    "Mercedes-AMG Petronas F1 Team",
    "McLaren",
    "Haas",
    "Audi",
    "Cadillac",
    "Alpine",
    "Aston Martin",
    "Williams",
    "unknown",
  ];
  assert.equal(new Set(teams.map(profile)).size, teams.length);
  assert.equal(profile("RB F1 Team"), profile("Toro Rosso"));
  assert.equal(profile("Racing Bulls"), profile("AlphaTauri"));
  assert.equal(profile("Alfa Romeo Racing"), profile("Kick Sauber"));
  assert.equal(profile("Williams Mercedes"), profile("Williams"));
});

test("only measured gear transitions cause a single cut or blip", () => {
  const { play, ramps } = rig();
  play({});
  play({ t: 0.02, g: 4, rpm: 9700 });
  assert.ok(ramps[0].value < 1, "upshift torque cut");
  play({ t: 0.04, g: 4 });
  play({ t: 0.06, g: 2 });
  assert.ok(ramps[2].value > 1, "one downshift blip across missed gears");
  play({ t: 0.08, g: null });
  play({ t: 0.1, g: 4 });
  assert.equal(ramps.length, 4, "each shift also has a short impact");
});

test("seeking, switching drivers, gaps and re-enabling do not invent shifts", () => {
  const { engine, play, master, ramps, context } = rig();
  play({});
  play({ t: 5, g: 6 });
  play({ t: 1, g: 2 });
  play({ t: 1.02, g: 3 }, { ...ferrari, code: "HAM" });
  play({ t: 1.04, g: 4 }, ferrari, 1);
  engine.silence();
  play({ t: 1.06, g: 5 });
  for (const missing of [
    { rpm: null },
    { rpm: 0 },
    { rpm: NaN },
    { measured: false },
  ]) {
    play({ t: 1.08, g: 6, ...missing });
    assert.deepEqual(master.events.at(-1), {
      t: context.currentTime,
      value: 0,
    });
    play({ t: 1.1, g: 7 });
  }
  assert.equal(ramps.length, 0);
});

test("the fixed graph is released once without closing the caller's context", () => {
  const { engine, play, nodes } = rig();
  const count = nodes.length;
  play({});
  play({ t: 0.08, g: 4 });
  assert.equal(nodes.length, count);
  assert.ok(nodes.some((n) => n.active));
  engine.dispose();
  engine.dispose();
  assert.ok(nodes.every((n) => !n.active && n.disconnected));
});

test("engine recording taps require a running measured mix and release just their own track", () => {
  const { engine, play, context } = rig();
  let stops = 0;
  context.state = "running";
  context.createMediaStreamDestination = () => ({
    stream: { getAudioTracks: () => [{ kind: "audio", stop: () => stops++ }] },
  });
  assert.equal(engine.recordTap(), null);
  play({});
  const first = engine.recordTap();
  assert.equal(first.track.kind, "audio");
  assert.equal(engine.recordTap(), null);
  first.release();
  first.release();
  assert.equal(stops, 1);
  const next = engine.recordTap();
  engine.dispose();
  next.release();
  assert.equal(stops, 2);
  assert.equal(engine.recordTap(), null);
});
