import test from "node:test";
import assert from "node:assert/strict";
import { prepareCircuit, kerbContact } from "./replayCircuit.js";

function bend(side, scale, racingLine) {
  const centerline = Array.from({ length: 101 }, (_, i) => {
    const a = ((i - 50) * Math.PI) / 50;
    return [
      side * scale * 31 * (1 - Math.cos(a)),
      0,
      -31 * scale * Math.sin(a),
    ];
  });
  return prepareCircuit({ centerline, units_per_metre: scale, racingLine }, []);
}
function contact(track, x) {
  const pose = { x: x * track.scale, y: 0, z: 0, yaw: 0 };
  return kerbContact(track, pose, track.nearest(pose));
}
test("mirror the tyre strike on each apex without moving the recorded line", () => {
  for (const side of [-1, 1])
    for (const scale of [1, 0.14]) {
      const track = bend(side, scale, true);
      assert.ok(contact(track, 0) * side > 0);
      assert.equal(contact(track, -side * 2), 0);
      assert.ok(track.route.some((p) => Math.abs(p.x) + Math.abs(p.z) < 1e-5));
      for (const p of track.route)
        assert.ok((p.left + p.right) / scale >= 12.999);
    }
});
test("centred geometry only shakes at an actual strip, never on a straight or missing road", () => {
  const track = bend(1, 1, false);
  assert.equal(contact(track, 0), 0);
  assert.ok(contact(track, 6) > 0);
  assert.equal(contact(track, 12), 0);
  const straight = prepareCircuit(
    {
      centerline: [
        [0, 0, 200],
        [0, 0, 0],
        [0, 0, -200],
      ],
      units_per_metre: 1,
      racingLine: true,
    },
    [],
  );
  assert.equal(contact(straight, 6), 0);
  assert.equal(contact(straight, 200), 0);
});
