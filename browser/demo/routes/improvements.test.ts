import "../../../testing/setup.ts";
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { toReadOf } from "../../../shared/improvements.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const runOf = (taskId: string) =>
  read().workflows!.runs.find((r) => r.taskId === taskId)!;

const improve = async (id: string, findings: string[]) =>
  (
    await answer("/api/page/change-workflow", {
      method: "POST",
      body: JSON.stringify({ type: "improve", id, findings }),
    })
  ).status;

for (const taskId of ["example/songs#67", "example/recipes#43"])
  test(`the author of ${taskId} corrects the improvement that the owner sends, once`, async () => {
    const { id, result } = runOf(taskId);
    const review = await (
      await answer(`/api/page/findings?id=${id}`, {})
    ).json();
    const held: string[] =
      result?.toRead ??
      review.findings
        .filter((f: { toRead?: true }) => f.toRead)
        .map((f: { id: string }) => f.id);
    assert.equal(held.length, 3);
    assert.equal(await improve(id, [crypto.randomUUID() + ".1"]), 409);
    assert.equal(await improve(id, held.slice(0, 1)), 200);
    assert.equal(await improve(id, held.slice(0, 1)), 409);
    assert.equal(runOf(taskId).state.kind, "waiting");
    mock.timers.tick(4000);
    assert.equal(runOf(taskId).state.kind, "ready");
    assert.equal(toReadOf(runOf(taskId)), 2);
  });
