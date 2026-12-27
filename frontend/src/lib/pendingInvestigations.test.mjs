import test from "node:test";
import assert from "node:assert/strict";
import { beginTurn, pendingTurn, finishTurn } from "./pendingInvestigations.js";

function storage() {
  const data = new Map();
  return {
    getItem: name => data.get(name) ?? null,
    setItem: (name, value) => data.set(name, value),
    removeItem: name => data.delete(name),
  };
}
Object.defineProperties(globalThis, {
  localStorage: { value: storage(), configurable: true },
  sessionStorage: { value: storage(), configurable: true },
});
localStorage.setItem("frontwing_user", JSON.stringify({ id: "test" }));
localStorage.setItem("frontwing_token", "test");
const { submitStrategyQuery } = await import("./api.js");

test("identical retries reuse the job, edits and changed races get new jobs", () => {
  const args = ["engineer", "thread"];
  const first = beginTurn(...args, "When did he pit?", { session_id: "A" });
  assert.equal(beginTurn(...args, first.question, first.context).id, first.id);
  const second = beginTurn(...args, "Where did he finish?", first.context);
  assert.notEqual(second.id, first.id);
  const third = beginTurn(...args, second.question, { session_id: "B" });
  assert.notEqual(third.id, second.id);
  finishTurn(...args, first.id);
  assert.equal(pendingTurn(...args).id, third.id);
});

test("accepted job survives interrupted polling without a second submission", async t => {
  let submissions = 0;
  let polls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "POST") {
      submissions++;
      return Response.json({ job_id: JSON.parse(options.body).request_id }, { status: 202 });
    }
    if (!polls++) throw new Error("interrupted");
    assert.ok(url.endsWith(pendingTurn("strategy", "test").id));
    return Response.json({ state: "completed", result: { final_answer: "Lap 9" } });
  });
  await assert.rejects(submitStrategyQuery("When?", "test"), /interrupted/);
  assert.ok(pendingTurn("strategy", "test").accepted);
  assert.equal((await submitStrategyQuery("When?", "test")).final_answer, "Lap 9");
  assert.equal(submissions, 1);
  assert.equal(pendingTurn("strategy", "test"), null);
});

test("rejected submission leaves no pending answer behind", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 422 }));
  await assert.rejects(submitStrategyQuery("New question", "draft"));
  assert.equal(pendingTurn("strategy", "draft"), null);
});
