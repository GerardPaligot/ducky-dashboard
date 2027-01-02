import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type PlanRequest } from "../../../shared/schema/plans.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";
import { meetCondition } from "./plans.ts";

const post = (path: string, value: unknown) =>
  answer(path, { method: "POST", body: JSON.stringify(value) });
const plan = (id: string) => read().plans!.list.find((p) => p.id === id);

test("a planned agent of the demo asks, waits for the one that works there, then starts", async () => {
  const [first] = read().plans!.list;
  const { id, request } = first;
  // The owner starts an agent on its task.
  const requestId = crypto.randomUUID();
  await post("/api/page/launch", { ...request, requestId });
  meetCondition(id);
  const { state } = plan(id)!;
  assert(state.kind === "stopped" && state.asks);
  assert.match(state.reason, /^An agent already works on this task/);
  await post("/api/page/change-plan", {
    type: "wait",
    id,
  } satisfies PlanRequest);
  assert.equal(plan(id)!.state.kind, "waiting");
  await post("/api/page/act", { type: "stop", id: "demo-" + requestId });
  assert.equal(plan(id), undefined);
  assert(read().agents.some((a) => a.launchId === id));
});
