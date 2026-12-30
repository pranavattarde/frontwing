import test from "node:test";
import assert from "node:assert/strict";
import {
  decisionBoard,
  parseScores,
  revealCall,
  scoreCall,
} from "./prediction.js";

function laps() {
  return [1, 2, 3, 4, 5].map((lap) => ({
    driver: "ALO",
    lap,
    start: (lap - 1) * 90,
    end: lap * 90,
    duration: 90,
    pos: 7,
    age: lap,
    compound: lap < 5 ? "MEDIUM" : "HARD",
    in: lap === 4,
    out: lap === 5,
  }));
}
const call = { pit: true, compound: "HARD", safety: false };

test("pit board is identical if every future crossing changes or disappears", () => {
  const rows = laps();
  const board = decisionBoard(rows, 4);
  const past = rows.slice(0, 3);
  assert.deepEqual(board, decisionBoard(past, 4));
  assert.deepEqual(
    board,
    decisionBoard(
      [...past, { driver: "RUS", lap: 4, end: 400, safety_car: true }],
      4,
    ),
  );
  assert.equal(board.recent.at(-1).compound, "MEDIUM");
  assert.equal(board.recent.at(-1).age, 3);
  assert.equal(board.safety, null);
  assert.equal(decisionBoard(rows, 1), null);
  assert.equal(decisionBoard(rows, 7), null);
});

test("decisions use the requested driver and crossing, never the finishing order", () => {
  const rows = [
    ...laps(),
    ...laps().map((r) => ({ ...r, driver: "PIA" })),
  ].reverse();
  const board = decisionBoard(rows, 4, "PIA");
  assert.deepEqual(board.drivers, ["ALO", "PIA"]);
  assert.equal(board.id, "PIA/4");
  assert.deepEqual(
    board.recent.map((r) => r.lap),
    [1, 2, 3],
  );
  rows.find((r) => r.driver === "PIA" && r.lap === 5).compound = "SOFT";
  const match = revealCall(rows, board, call);
  assert.deepEqual([match.points, match.total, match.replay], [1, 2, 342]);
});

test("tyre prediction counts only with a verified stop and a documented out-lap", () => {
  const rows = laps();
  const board = decisionBoard(rows, 4);
  const score = () => revealCall(rows, board, call);
  assert.equal(score().points, 2);
  rows[4].compound = "UNKNOWN";
  assert.equal(score().total, 1);
  rows[4].compound = "HARD";
  rows[4].out = false;
  assert.equal(score().total, 1);
  rows[3].in = false;
  assert.equal(score().points, 0);
  assert.equal(score().total, 1);
  rows[4].out = true;
  assert.equal(score().total, 0, "conflicting pit flags unscored");
  rows[3].end = null;
  assert.equal(score().replay, null);
  assert.equal(revealCall(rows.slice(0, 3), board, call).total, 0);
});

test("safety car scoring requires explicit track flags, never a slow lap", () => {
  const rows = laps();
  rows[3].duration = 193;
  rows[2].safety_car = true;
  const board = decisionBoard(rows, 4);
  const score = () => revealCall(rows, board, call);
  assert.equal(score().total, 2);
  rows[3].safety_car = false;
  assert.equal(score().points, 3);
  rows[3].safety_car = true;
  assert.equal(score().total, 3);
  assert.equal(score().points, 2);
  rows[3].safety_car = "false";
  assert.equal(score().total, 2);
});

test("rewinding is practice and corrupt local data cannot inflate the score", () => {
  const scores = scoreCall({}, "ALO/4", { points: 1, total: 2 });
  assert.equal(scoreCall(scores, "ALO/4", { points: 2, total: 2 }), scores);
  assert.equal(scoreCall(scores, "ALO/5", { points: 0, total: 0 }), scores);
  const stored = JSON.stringify({
    ...scores,
    "ALO/5": { points: 90, total: 1 },
    "RUS/5": null,
  });
  assert.deepEqual(parseScores(stored), scores);
  assert.deepEqual(parseScores("bad json"), {});
});
