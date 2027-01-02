import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { bots, source, workflow } from "../data/workflows.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

const post = async (path: string, value: unknown) => {
  const response = await answer(path, {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};
const sourceId = source.id;
const setLimit = (value: unknown) => post("/api/page/change-limit", value);

test("a limit that the server refuses changes nothing in the demo", async () => {
  const before = read().limits;
  for (const [status, error, value] of [
    [400, "Check the limit, then save again.", { type: "mac", running: 21 }],
    [
      403,
      "Add this project to Ducky first.",
      { type: "project", sourceId: "/other", running: 2 },
    ],
    [
      409,
      "“Review” has 2 bots. Remove 1 first.",
      { type: "reviewers", sourceId, reviewers: 1 },
    ],
  ])
    assert.deepEqual(await setLimit(value), { status, body: { error } });
  assert.deepEqual(read().limits, before);
});

test("the demo refuses more reviewers than the number of the project", async () => {
  await setLimit({ type: "reviewers", sourceId, reviewers: 2 });
  const third = bots.find((b) => b.name === "Quiet taster")!.id;
  const more = { ...workflow, review: [...workflow.review!, third] };
  const save = () =>
    post("/api/page/change-workflow", { type: "save", workflow: more });
  const { status, body } = await save();
  assert.equal(status, 409);
  assert.match(body.error, /“Reviewers for one task” is 2/);
  const saved = read().workflows!.saved;
  assert.deepEqual(
    saved.filter((w) => w.sourceId === sourceId),
    [workflow],
  );
  await setLimit({ type: "reviewers", sourceId, reviewers: 3 });
  assert.equal((await save()).status, 200);
});
