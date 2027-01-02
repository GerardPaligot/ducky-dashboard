import "../../../testing/setup.ts";
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { type WorkflowRequest } from "../../../shared/schema/workflows.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const runOf = (number: number) =>
  read().workflows!.runs.find((r) => r.taskId === `example/songs#${number}`)!;

const post = async (value: WorkflowRequest) =>
  (
    await answer("/api/page/change-workflow", {
      method: "POST",
      body: JSON.stringify(value),
    })
  ).status;

const findingsOf = async (number: number) => {
  const response = await answer(
    `/api/page/findings?id=${runOf(number).id}`,
    {},
  );
  return (await response.json()).findings;
};

test("a finding without an answer is sent again once, and its pull request opens", async () => {
  const { id, local } = runOf(62);
  const request = { type: "resend" as const, id, send: local!.sends.at(-1)! };
  assert.equal(await post(request), 200);
  assert.equal(runOf(62).local!.unanswered, undefined);
  // An old page cannot send it again.
  assert.equal(await post(request), 409);
  assert.equal(await post({ ...request, type: "anyway" }), 409);
  mock.timers.tick(4000);
  assert.equal(runOf(62).local!.open, 0);
  assert.equal(
    (await findingsOf(62)).filter((f: { answer?: unknown }) => !f.answer)
      .length,
    0,
  );
  mock.timers.tick(4000);
  const { pull, state } = runOf(62);
  assert.equal(state.kind, "ready");
  assert(read().prs.some((p) => p.url === pull!.url));
});

test("a secret holds the pull request until the owner replaced it", async () => {
  const { id } = runOf(63);
  const [finding] = await findingsOf(63);
  const request = { type: "replaced" as const, id, finding: finding.id };
  assert.equal(runOf(63).local!.secrets, 1);
  assert.equal(await post(request), 200);
  assert.equal(await post(request), 409);
  assert.equal(runOf(63).local!.secrets, 0);
  mock.timers.tick(4000);
  assert.equal(runOf(63).state.kind, "ready");
});

test("the owner goes on with a pull request that misses commits, for this commit only", async () => {
  const { id, pull, state } = runOf(66);
  const { headRefOid } = read().prs.find((p) => p.url === pull!.url)!;
  assert(state.kind === "waiting" && state.head === headRefOid);
  const request = { type: "anyway" as const, id };
  assert.equal(await post(request), 409);
  assert.equal(await post({ ...request, head: "a".repeat(40) }), 409);
  assert.equal(await post({ ...request, head: headRefOid }), 200);
  assert.equal(await post({ ...request, head: headRefOid }), 409);
  mock.timers.tick(4000);
  assert.equal(runOf(66).state.kind, "ready");
  assert.deepEqual(runOf(66).pull, pull);
});

test("a workflow that is gone has no findings to read", async () => {
  const response = await answer(
    `/api/page/findings?id=${crypto.randomUUID()}`,
    {},
  );
  assert.equal(response.status, 404);
});
