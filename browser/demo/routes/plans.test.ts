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
  await post("/api/launch", { ...request, requestId });
  meetCondition(id);
  const { state } = plan(id)!;
  assert(state.kind === "stopped" && state.asks);
  assert.match(state.reason, /^An agent already works on this task/);
  await post("/api/plans", { type: "wait", id } satisfies PlanRequest);
  assert.equal(plan(id)!.state.kind, "waiting");
  await post("/api/action", { type: "stop", id: "demo-" + requestId });
  assert.equal(plan(id), undefined);
  assert(read().agents.some((a) => a.launchId === id));
});

test("a recipe has a planned agent that asks for the agent at work on its task", () => {
  const asking = read().plans!.list.filter(
    ({ state }) => state.kind === "stopped" && state.asks,
  );
  assert.equal(asking.length, 1);
  const [{ request, state }] = asking;
  const agent = read().agents.find((a) => a.taskId === request.taskId)!;
  assert.equal(agent.status, "running");
  assert("reason" in state && state.reason.includes(`“${agent.title}”`));
});
