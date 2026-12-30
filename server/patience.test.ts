import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import {
  keepInventories,
  type Inventory,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { examinerOf } from "./publish.ts";
import { memory } from "./repositories.fixture.ts";
import {
  cached,
  patience,
  quietly,
  StillReading,
  waits,
} from "./sources/cache.ts";
import { createFailureLog, explain } from "./sources/problems.ts";
import { folder } from "../testing/folder.ts";

// Lets the pause of a page pass, after what was started could start its timer.
async function wait(t: TestContext) {
  await setImmediate();
  t.mock.timers.tick(patience);
}

test("A silent list is not waited for, and its late answer comes next", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answer = Promise.withResolvers<string>();
  const get = cached(() => answer.promise, 60);
  const page = assert.rejects(get(quietly), StillReading);
  await wait(t);
  await page;
  answer.resolve("late");
  await setImmediate();
  assert.equal(await get(quietly), "late");
  assert.equal(
    explain("GitHub", new StillReading()),
    "GitHub has not answered yet.",
  );
  const lines: string[] = [];
  createFailureLog((line) => void lines.push(line)).failed(
    "GitHub",
    "list",
    new StillReading(),
    patience,
  );
  assert.deepEqual(lines, []);
});

test("The first refresh after a start waits for every source", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answer = Promise.withResolvers<string>();
  const get = cached(() => answer.promise, 60);
  const page = waits.run({ unhurried: true }, () => get(quietly));
  await wait(t);
  answer.resolve("late");
  assert.equal(await page, "late");
});

test("A list that failed is not waited for again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let answers: Promise<string> = Promise.reject(Error("private"));
  const get = cached(() => answers, 60);
  await assert.rejects(get(quietly), /private/);
  t.mock.timers.tick(20_000);
  answers = new Promise(() => {});
  await assert.rejects(get(quietly), /private/);
});

test("A silent agent tool keeps its last agents on the page", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = { projects: [], workspaces: [], agents: [], busy: [] };
  let answer: Promise<Inventory> = Promise.resolve(first);
  const [tool] = keepInventories([
    { id: "paseo", inventory: () => answer } as unknown as Orchestrator,
  ]);
  await tool.inventory();
  const late = Promise.withResolvers<Inventory>();
  answer = late.promise;
  const page = tool.inventory();
  await wait(t);
  assert.equal((await page)!.older, true);
  late.resolve(first);
});

test("A page waits for a worktree once, and not for its next reads", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const path = folder("worktree");
  memory.init(path);
  const silent = Promise.withResolvers<void>();
  const stop = memory.onAsk((name) =>
    name === "uncommitted" ? silent.promise : undefined,
  );
  t.after(() => (stop(), silent.resolve()));
  const examiner = examinerOf({ ...memory.git });
  const place = { path, head: "a", origin: "b" };
  const page = assert.rejects(
    examiner.changes(place, [], quietly),
    StillReading,
  );
  await wait(t);
  await page;
});
