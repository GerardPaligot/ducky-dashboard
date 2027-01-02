import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type QuotaLimit } from "../../../shared/schema/quotas.ts";
import { plans, runs } from "../data/quotas.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

const post = async (path: string, value: unknown) => {
  const response = await answer(path, {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};
const setLimit = (account: QuotaLimit) =>
  post("/api/page/change-limit", { type: "account", account });
const pause = (paused: boolean) =>
  post("/api/page/change-plan", { type: "pause", paused });

const waiting = () => {
  const plan = read().plans!.list.find((p) => p.id === plans[0].id);
  const run = read().workflows!.runs.find((r) => r.id === runs[0].id)!;
  return {
    plan: plan && "queue" in plan.state ? plan.state.queue : undefined,
    review: "queue" in run.state ? run.state.queue : undefined,
    reviewer: run.steps.find((s) => s.review)?.review,
  };
};

test("the demo refuses a limit that the server refuses", async () => {
  assert.deepEqual(await setLimit(20), {
    status: 400,
    body: { error: "Check the limit, then save again." },
  });
});

test("the switch of the planned starts comes before an account", async () => {
  await pause(true);
  for (const queue of [waiting().plan, waiting().review]) {
    assert.equal(queue?.by, "switch");
    assert.equal(queue?.account, undefined);
  }
  await pause(false);
  for (const queue of [waiting().plan, waiting().review]) {
    assert.equal(queue?.by, undefined);
    assert.equal(queue?.account?.account, "claude-personal");
  }
});

test("what waits for an account goes on once the limit is higher", async () => {
  await post("/api/page/change-limit", { type: "mac", running: "none" });
  await setLimit(85);
  assert.equal(waiting().reviewer, "waiting");
  await setLimit(95);
  assert.deepEqual(waiting(), {
    plan: undefined,
    review: undefined,
    reviewer: "working",
  });
  const planned = read().assignments!.filter(
    (a) => a.requestId === plans[0].id,
  );
  assert.equal(planned.length, 1);
});
