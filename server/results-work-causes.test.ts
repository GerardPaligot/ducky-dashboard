import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { results } from "../shared/schema/results.ts";
import { workId } from "../services/none/index.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { taskId, world, type World } from "./workflows.fixture.ts";

const asking = (w: Pick<World, "get" | "post" | "project">) => ({
  tell: (item: string, cause?: string) =>
    w.post("results", {
      ...{ type: "cause-work", projectId: w.project.id },
      ...{ item: { taskId: item }, cause },
    }),
  async causes() {
    const { body } = await w.get("results?project=" + w.project.id);
    return results
      .parse(body)
      .workCauses.map((c) => [c.item.taskId, c.cause, c.at]);
  },
});

// Two finished works, and one that goes on.
async function start(t: TestContext) {
  const w = await aloneWorld(t);
  const ids: string[] = [];
  for (const title of ["First", "Second", "Third"]) {
    const task = await w.start(title);
    ids.push(task.id);
    if (title !== "Third")
      await w.post("workflows", { type: "done", id: (await task.task()).id });
    w.pass(1);
  }
  return { w, ids, ...asking(w) };
}

test("The owner says which finished work caused a problem, and can change it", async (t) => {
  const { causes, ids, tell, w } = await start(t);
  const [first, second, third] = ids;
  assert.equal((await tell(third, first)).status, 200);
  const [[, , at]] = await causes();
  w.pass(1);
  await tell(third, first);
  assert.deepEqual(await causes(), [[third, first, at]]);
  await tell(third, second);
  const now = new Date().toISOString();
  assert.deepEqual(await causes(), [[third, second, now]]);
  await tell(third);
  assert.deepEqual(await causes(), []);
});

test("A cause that cannot be one is refused, and nothing is saved", async (t) => {
  const { causes, ids, tell } = await start(t);
  const [first, second, third] = ids;
  const elsewhere = workId(crypto.randomUUID());
  for (const [item, cause, why] of [
    [first, first, /its own cause/],
    // It is not finished.
    [second, third, /finished task/],
    [second, elsewhere, /finished task/],
  ] as const) {
    const { body, status } = await tell(item, cause);
    assert.equal(status, 400);
    assert.match(body.error, why);
  }
  assert.deepEqual(await causes(), []);
});

test("A project with a code service names a pull request instead", async (t) => {
  const w = await world(t);
  const { causes, tell } = asking(w);
  const { body, status } = await tell(taskId, "example/app#2");
  assert.equal(status, 400);
  assert.match(body.error, /pull request/);
  assert.deepEqual(await causes(), []);
});
