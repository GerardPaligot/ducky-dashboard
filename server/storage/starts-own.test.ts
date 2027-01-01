import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { noteEnd } from "../task-ends-note.ts";
import { ownLists } from "../own-lists.fixture.ts";
import { backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

const why = "My own list: Confirm the commands of Sample list again.";

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await ownLists(t);
  const project = await w.project();
  const id = project.tasks.id!;
  const path = w.services.dbPath!;
  const e = Object.assign(w, {
    id,
    look: () => w.ducky().endEngine.look(),
    end(own: string) {
      const end = crypto.randomUUID();
      const task = { projectId: project.id, taskId: `mylist:${id}:${own}` };
      assert.ok(noteEnd(w.ducky(), { id: end, title: own, ...task }));
      return end;
    },
    backUp: () => backUp(path, copy),
    goBack: (before = () => {}) =>
      w.restart(() => {
        before();
        restore(path, copy);
      }),
    states: () =>
      w
        .ducky()
        .taskEnds.inState("wanted", "running", "done", "failed", "unknown")
        .map((x) => [x.id, x.state.kind]),
    // What the page of the project says about its list.
    async problem() {
      const { errors } = await w
        .ducky()
        .services.readProjectSources(project.tasks, project.repository);
      return Object.values(errors).join() || undefined;
    },
    isConfirmed: () => !!w.ducky().taskCommands.get(id)!.confirmedAt,
  });
  return e;
}

test("The replaced database says what ran, and that the commands are the same", async (t) => {
  const e = await setup(t);
  const first = e.end("a");
  e.backUp();
  await e.look();
  const second = e.end("b");
  e.goBack();
  assert.deepEqual(e.states(), [
    [first, "done"],
    [second, "wanted"],
  ]);
  assert.ok(e.isConfirmed());
  await e.look();
  assert.deepEqual(e.did(), ["a", "b"]);
});

test("Commands that changed since the copy wait for a new confirmation", async (t) => {
  const e = await setup(t);
  e.backUp();
  await e.save({ id: e.id, revision: 1, done: `${e.commands.done} # new` });
  const end = e.end("a");
  e.goBack();
  assert.equal(e.isConfirmed(), false);
  await e.look();
  t.mock.timers.tick(301_000);
  assert.match((await e.problem())!, new RegExp("^" + why));
  assert.deepEqual([e.states(), e.did()], [[[end, "wanted"]], []]);
  await e.save({ id: e.id, revision: 1 });
  await e.look();
  assert.deepEqual([e.did(), await e.problem()], [["a"], undefined]);
});

test("Without the replaced database, nothing runs before the owner looked", async (t) => {
  const e = await setup(t);
  const end = e.end("a");
  e.backUp();
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  e.goBack(() => writeFileSync(e.services.dbPath!, "damaged"));
  assert.equal(e.isConfirmed(), false);
  assert.partialDeepStrictEqual(e.ducky().taskEnds.get(end)!.state, {
    kind: "unknown",
    reason: "Ducky was restored from a copy. Look at the task first.",
  });
  await e.look();
  t.mock.timers.tick(301_000);
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
});
