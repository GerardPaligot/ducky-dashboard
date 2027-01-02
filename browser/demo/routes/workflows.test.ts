import "../../../testing/setup.ts";
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { checkState, lastCheck } from "../../../shared/final.ts";
import { type Check } from "../../../shared/schema/checks.ts";
import { type WorkflowRequest } from "../../../shared/schema/workflows.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type History } from "../../../shared/schema/history.ts";
import { source } from "../data/roadmaps.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const sourceId = source.id;
const post = async (value: WorkflowRequest) =>
  (
    await answer("/api/page/change-workflow", {
      method: "POST",
      body: JSON.stringify(value),
    })
  ).status;
const runOn = (pull: number) =>
  read().workflows!.runs.find((r) => r.pull?.number === pull)!;
const last = (pull: number) => lastCheck(runOn(pull))!;
const wait = (times: number) => {
  for (let i = 0; i < times; i++) mock.timers.tick(4000);
};
const about = (pull: number) => ({
  id: runOn(pull).id,
  check: last(pull).requestId,
});

test("the demo shows one task for each end of a final check, with an answer for each", async () => {
  const states = [96, 97, 98, 99].map((n) => checkState(last(n)).kind);
  assert.deepEqual(states, ["sent", "asks", "merged", "merge"]);
  const response = await answer("/api/page/overview", {});
  const { projects }: Snapshot = await response.json();
  const own = projects!.find((p) => p.sourceId === sourceId)!;
  const { answers }: History = await (
    await answer("/api/page/history?of=" + own.id, {})
  ).json();
  const history = answers!;
  assert.equal(history.last.length, 10);
  assert.deepEqual([history.merge, history.agreed], [6, 3]);
  // The owner answered the question of an earlier check of the same commit.
  const [asked, now] = runOn(99).checks!;
  assert.deepEqual([asked.answer?.kind, asked.head], ["ask", now.head]);
  assert.match(textOf(asked)!, /^The owner accepts the room .*\n/);
});

const textOf = ({ events }: Check) => {
  const event = events.at(-1);
  return event?.kind === "again" ? event.text : undefined;
};

const listed = (pull: number) => read().prs.some((p) => p.number === pull);

test("an answer to the author leads to a new commit and a new check, and the setting decides just before the merge", async () => {
  const { check, id } = about(97);
  const { head } = last(97);
  const reply = { type: "reply" as const, id, check, text: "Yes, there too." };
  assert.equal(await post(reply), 200);
  // An old page cannot answer again.
  assert.equal(await post(reply), 409);
  wait(1);
  assert.notEqual(last(97).head, head);
  wait(1);
  assert.equal(last(97).answer?.kind, "merge");
  // Ducky would merge now, and the owner changes it first.
  await post({ type: "merging", sourceId, by: "you" });
  wait(1);
  assert.equal(runOn(97).state.kind, "ready");
  assert.equal(listed(97), true);
  await post({ type: "merging", sourceId, by: "lead" });
  assert.equal(await post({ type: "recheck", ...about(97) }), 200);
  wait(3);
  assert.deepEqual([checkState(last(97)).kind, listed(97)], ["merged", false]);
});

test("the task that the owner merges alone stays ready after another check", async () => {
  const { length } = runOn(99).checks!;
  const text = "Look at the empty rooms too.";
  const again = { type: "recheck" as const, ...about(99), text };
  assert.equal(await post(again), 200);
  assert.equal(await post(again), 409);
  wait(3);
  const checks = runOn(99).checks!;
  assert.equal(checks.length, length + 1);
  assert.equal(textOf(checks[length - 1]), text);
  assert.equal(last(99).answer?.kind, "merge");
  assert.equal(runOn(99).state.kind, "ready");
  assert.equal(listed(99), true);
});

test("a designer that got its answers writes the design again", async () => {
  const designs = async () => {
    const response = await answer("/api/page/overview", {});
    return ((await response.json()) as Snapshot).designs!;
  };
  const asks = (await designs()).find((d) => d.state.kind === "missing")!;
  const request: WorkflowRequest = {
    type: "answer",
    id: asks.builder.requestId,
    block: asks.blocks!.at(-1)!.id,
    answers: ["The writer.", "Yes.", "Next to the time."],
  };
  assert.equal(await post(request), 200);
  // The question is over.
  assert.equal(await post(request), 404);
  const now = async () => (await designs()).find((d) => d.id === asks.id)!;
  assert.equal((await now()).state.kind, "working");
  wait(1);
  assert.equal((await now()).state.kind, "review");
});
