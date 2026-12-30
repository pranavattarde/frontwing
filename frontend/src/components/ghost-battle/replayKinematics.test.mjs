import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alignRaceRoll,
  prepareKinematics,
  wheelsAtTime,
} from "./replayKinematics.js";
import { prepareMotion } from "./replayMath.js";

const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test("overlapping race windows maintain wheel phase across playback and rewind", () => {
  const phases = new Map();
  const window = (start, code = "A") => {
    const driver = {
      code,
      car_samples: Array.from({ length: 95 }, (_, i) => ({
        t: start + i - 2,
        s: 36,
        d: 10 * i,
      })),
    };
    driver.raceRoll = alignRaceRoll(
      driver,
      1,
      { start, end: start + 90 },
      phases,
    );
    return prepareKinematics(driver, [], 1);
  };
  const a = window(0),
    b = window(90);
  close(wheelsAtTime(a, 90).angle, wheelsAtTime(b, 90).angle);
  close(wheelsAtTime(window(0), 89.4).angle, wheelsAtTime(a, 89.4).angle);
  const other = window(90, "B");
  close(wheelsAtTime(other, 90).angle, 20 / 0.375);
  close(wheelsAtTime(window(0, "B"), 90).angle, wheelsAtTime(other, 90).angle);
});

test("speed integration follows the car's clock, including acceleration and stationary samples", () => {
  const driver = {
    telemetry: [10, 12, 14].map((t) => ({ t, x: t, y: 0, z: 0 })),
    car_samples: [0, 72, 0, 0, 36].map((s, i) => ({ s, t: 10 + i })),
  };
  const points = prepareMotion(driver.telemetry, driver.car_samples);
  const trace = prepareKinematics(driver, points, 1);
  for (const [seconds, metres] of [
    [9, 0],
    [10.5, 2.5],
    [11.5, 17.5],
    [12.6, 20],
    [13.5, 21.25],
    [16, 25],
  ])
    close(wheelsAtTime(trace, seconds).angle, metres / 0.375);
});

test("recorded travel wins over the display scale and re-seeking returns identical wheel positions", () => {
  const telemetry = [17, 27, 48].map((d, t) => ({
    d,
    t,
    s: 36,
    x: t * t,
    y: 0,
    z: -t * 5,
  }));
  const trace = prepareKinematics(
    { telemetry },
    prepareMotion(telemetry),
    0.14,
  );
  const atTurn = wheelsAtTime(trace, 1.25);
  close(atTurn.angle, 15.25 / 0.375);
  assert.ok(atTurn.lock > 0);
  const out = {};
  for (const t of [2, 2, 0.1, 0, 1.25])
    assert.equal(wheelsAtTime(trace, t, out), out);
  assert.deepEqual(out, atTurn);
});

test("the two drivers' own lines control steering, with signed curvature in chassis metres", () => {
  for (const scale of [0.14, 1, 2]) {
    for (const side of [-1, 1]) {
      const radius = 15;
      const points = Array.from({ length: 11 }, (_, i) => {
        const theta = i * 0.2;
        return {
          t: i / 10,
          x: side * radius * scale * (1 - Math.cos(theta)),
          y: 0,
          z: radius * scale * Math.sin(theta),
        };
      });
      const car = prepareKinematics({}, points, scale);
      close(wheelsAtTime(car, 0.45).lock, side * Math.atan(3.4 / radius));
    }
  }
});

test("position-only fallback respects scale, stopped cars, GPS outages and flagged jumps", () => {
  const points = [0, 1, 2, 7, 8, 9].map((t, i) => ({
    t,
    x: [0, 3, 3, 150, 40, 40][i],
    y: 0,
    z: [0, 4, 4, 200, 0, 2][i],
  }));
  const car = prepareKinematics({ quality: { gaps: [[7, 8]] } }, points, 0.5);
  for (const t of [1, 2, 5.7, 7, 7.9, 8]) {
    close(wheelsAtTime(car, t).angle, 10 / 0.375);
    assert.equal(wheelsAtTime(car, t).lock, 0);
  }
  close(wheelsAtTime(car, 9).angle, 14 / 0.375);
});

test("duplicate timestamps and speed outages do not invent wheel travel", () => {
  const car_samples = [0, 1, 1, 5, 6].map((t) => ({ t, s: 36 }));
  const car = prepareKinematics({ car_samples }, [], 1);
  for (const t of [1, 3, 5]) close(wheelsAtTime(car, t).angle, 10 / 0.375);
  close(wheelsAtTime(car, 6).angle, 20 / 0.375);
  assert.deepEqual(wheelsAtTime(prepareKinematics({}, [], 1), 0), {
    angle: 0,
    lock: 0,
  });
});

test("missing speed falls back to position even with an empty distance accumulator", () => {
  const telemetry = [0, 1].map((t) => ({ t, x: 10 * t, y: 0, z: 0 }));
  const car_samples = [0, 1].map((t) => ({ t, d: 0, s: null }));
  const points = prepareMotion(telemetry, car_samples);
  const trace = prepareKinematics({ telemetry, car_samples }, points, 1);
  close(wheelsAtTime(trace, 0.5).angle, 5 / 0.375);
});
