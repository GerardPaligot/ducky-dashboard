import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { actions } from "./actions/index.ts";
import * as routes from "./routes/index.ts";
import { strangersIn } from "./strangers.fixture.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type CommandsRequest } from "../shared/schema/task-commands.ts";
import { type Run } from "../shared/schema/workflows.ts";
import {
  complete,
  finished,
  investigating,
  judging,
} from "./completions.fixture.ts";
import { ownLists } from "./own-lists.fixture.ts";
import { type Stores } from "./storage/index.ts";
import { setPaused } from "./storage/plans.ts";
import { createTaskEnds } from "./task-ends.ts";
import { noteEnd } from "./task-ends-note.ts";
import { endTask } from "./workflows-states.ts";

const changed = [409, "This changed. Refresh the page."];

async function ending(
  t: TestContext,
  change: (
    w: Awaited<ReturnType<typeof ownLists>>,
  ) => Partial<CommandsRequest> = () => ({}),
) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await ownLists(t);
  const project = await w.project(change(w));
  const taskId = (own: string) => `mylist:${project.tasks.id}:${own}`;
  const e = Object.assign(w, {
    ...{ taskId, projectId: project.id, listed: project },
    look: () => w.ducky().endEngine.look(),
    // The work on a task ends, as a workflow says it.
    end(own = "a", id: string = crypto.randomUUID()) {
      noteEnd(w.ducky(), {
        ...{ id, projectId: project.id, taskId: taskId(own), title: own },
      });
      return id;
    },
    of: (id: string) => w.ducky().taskEnds.get(id)!,
    kind: (id: string) => w.ducky().taskEnds.get(id)!.state.kind,
    async answer(type: string, more: object) {
      const { body, status } = await w.post("task-ends", { type, ...more });
      return status === 200 ? 200 : [status, body.error];
    },
    // A newer list.
    later: () => t.mock.timers.tick(301_000),
  });
  return e;
}

test("The end of the work runs the command once, whoever asks", async (t) => {
  const e = await ending(t);
  const id = e.end();
  e.end("a", id);
  await Promise.all([e.look(), e.look()]);
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  assert.deepEqual(
    [e.kind(id), e.of(id).tries, e.of(id).revision],
    [...["done", 1, 1]],
  );
  const { services } = e.ducky();
  assert.equal(
    (await services.readTaskState(e.taskId("a"), true))?.state,
    "complete",
  );
  e.end("a", id);
  await e.look();
  // Another end of a task that is over runs nothing either.
  const other = e.end();
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  assert.partialDeepStrictEqual(e.of(other).state, {
    kind: "done",
    by: "list",
  });
});

test("“running” is saved before the command starts", async (t) => {
  const e = await ending(t, ({ doneFile, services }) => ({
    done: `node -e '
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1], { readOnly: true });
      const { record } = db.prepare("SELECT record FROM taskEnds").get();
      const { state, tries } = JSON.parse(record);
      console.log(state.kind, tries, process.argv[2]);
    ' "${services.dbPath}" "$1" >> '${doneFile}'`,
  }));
  const id = e.end();
  await e.look();
  assert.deepEqual(e.did(), ["running 1 a"]);
  assert.equal(e.kind(id), "done");
});

test("A failure waits for the owner, who can try again", async (t) => {
  const e = await ending(t, ({ commands, files }) => ({
    done: `${commands.done}; test -e ${files}/fixed || { echo "No network" >&2; exit 1; }`,
  }));
  const id = e.end();
  await e.look();
  assert.partialDeepStrictEqual(e.of(id).state, {
    ...{ kind: "failed", reason: "No network" },
  });
  // Nothing starts it again: not a minute, a newer list or a restart.
  await e.look();
  e.later();
  await e.look();
  e.restart();
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  assert.deepEqual(await e.answer("try", { id, tries: 0 }), changed);
  writeFileSync(join(e.files, "fixed"), "");
  assert.equal(await e.answer("try", { id, tries: 1 }), 200);
  assert.deepEqual(await e.answer("try", { id, tries: 1 }), changed);
  await e.look();
  assert.deepEqual(
    [e.did(), e.kind(id), e.of(id).tries],
    [...[["a", "a"], "done", 2]],
  );
  assert.deepEqual(await e.answer("closed", { id, tries: 2 }), changed);
});

test("Without an answer of the command, nobody knows if it worked", async (t) => {
  const e = await ending(t, ({ commands }) => ({
    done: `${commands.done}; kill -9 $$`,
  }));
  const id = e.end();
  await e.look();
  assert.partialDeepStrictEqual(e.of(id).state, {
    kind: "unknown",
    reason: "Ducky does not know if it worked. Look at the task first.",
  });
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  assert.equal(await e.answer("closed", { id, tries: 1 }), 200);
  assert.partialDeepStrictEqual(e.of(id).state, { kind: "done", by: "you" });
});

test("A restart while the command runs starts nothing again", async (t) => {
  const e = await ending(t, ({ commands }) => ({
    done: `${commands.done}; sleep 15`,
  }));
  const id = e.end();
  void e.look();
  while (!e.did().length) await new Promise((r) => setTimeout(r, 20));
  assert.equal(e.kind(id), "running");
  e.restart();
  await e.look();
  assert.partialDeepStrictEqual(e.of(id).state, {
    kind: "unknown",
    reason: "Ducky stopped while the command ran. Look at the task first.",
  });
  assert.deepEqual(e.did(), ["a"]);
});

test("A task that was marked stays done after a restart, until a newer list", async (t) => {
  const e = await ending(t);
  e.end();
  await e.look();
  t.mock.timers.tick(10_000);
  e.restart();
  const state = async () =>
    (await e.ducky().services.readTaskState(e.taskId("a"), true))?.state;
  assert.equal(await state(), "complete");
  e.end();
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
  e.later();
  assert.equal(await state(), "open");
});

test("A task whose line was not understood is not gone", async (t) => {
  const e = await ending(t, ({ commands }) => ({
    done: `${commands.done}; exit 1`,
  }));
  const failed = e.end("b");
  await e.look();
  const waiting = e.end("a");
  const wrong = { id: "a", title: "a".repeat(501) };
  e.write(wrong, { ...wrong, id: "b" }, { id: "c", title: "Third" });
  e.later();
  await e.look();
  assert.deepEqual([failed, waiting].map(e.kind), ["failed", "wanted"]);
  assert.match(JSON.stringify(e.of(waiting).state), /not read all of your/);
  assert.deepEqual(e.did(), ["b"]);
  e.write({ id: "c", title: "Third" });
  e.later();
  await e.look();
  assert.deepEqual([failed, waiting].map(e.kind), ["gone", "gone"]);
});

test("Many tasks that wait ask the agent tools once in each pass", async (t) => {
  const e = await ending(t);
  for (let i = 0; i < 10; i++) e.end("a" + i);
  writeFileSync(e.listFile, "wrong");
  const ducky = e.ducky();
  let asked = 0;
  const engine = createTaskEnds({
    async directory() {
      asked++;
      return ducky.directory();
    },
    ...{ moved() {}, readProject: ducky.readProject },
    ...{ services: ducky.services, stores: ducky as unknown as Stores },
  });
  for (const passes of [1, 2, 3]) {
    e.later();
    await engine.look();
    assert.equal(asked, passes);
  }
});

test("Without a command, the owner closes the task, and the list says when", async (t) => {
  const e = await ending(t, () => ({ done: undefined }));
  const [first, second, third] = [e.end("a"), e.end("b"), e.end("c")];
  await e.look();
  assert.deepEqual([first, second, third].map(e.kind), [
    ...["yours", "yours", "gone"],
  ]);
  const shown = (await e.ducky().work.recent()).taskEnds;
  assert.deepEqual(
    shown?.map((x) => [x.id, x.state.kind]),
    [
      [first, "yours"],
      [second, "yours"],
    ],
  );
  assert.deepEqual(await e.answer("try", { id: first, tries: 0 }), changed);
  e.write({ id: "a", title: "First", state: "done" });
  e.later();
  await e.look();
  assert.partialDeepStrictEqual(e.of(first).state, {
    kind: "done",
    by: "list",
  });
  assert.equal(e.kind(second), "gone");
  assert.deepEqual(e.did(), []);
});

test("A pause and a list that cannot be read hold it back", async (t) => {
  const e = await ending(t);
  const pause = (paused: boolean) =>
    e.post("projects/pause", { projectId: e.projectId, role: "tasks", paused });
  const db = new DatabaseSync(e.services.dbPath!);
  t.after(() => db.close());
  const stop = (paused: boolean) => setPaused(db, paused);
  await pause(true);
  const id = e.end();
  await e.look();
  assert.match(JSON.stringify(e.of(id).state), /wanted.*paused/);
  await pause(false);
  stop(true);
  await e.look();
  assert.match(JSON.stringify(e.of(id).state), /Planned starts are paused/);
  stop(false);
  writeFileSync(e.listFile, "wrong");
  e.later();
  await e.look();
  assert.match(JSON.stringify(e.of(id).state), /not read all of your list/);
  assert.deepEqual(e.did(), []);
  e.write({ id: "a", title: "First" });
  e.later();
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
});

test("Two ends of one task never run it twice", async (t) => {
  const e = await ending(t, ({ commands }) => ({
    done: `${commands.done}; exit 1`,
  }));
  const [first, second] = [e.end(), e.end()];
  await e.look();
  assert.deepEqual([first, second].map(e.kind), ["failed", "wanted"]);
  assert.equal(await e.answer("closed", { id: first, tries: 1 }), 200);
  await e.look();
  assert.partialDeepStrictEqual(e.of(second).state, {
    kind: "done",
    by: "list",
  });
  assert.deepEqual(e.did(), ["a"]);
});

test("The owner marks a task as done with one click", async (t) => {
  const e = await ending(t);
  const mark = (own: string) =>
    e.answer("mark", { projectId: e.projectId, taskId: e.taskId(own) });
  assert.deepEqual(await Promise.all([mark("b"), mark("b")]), [200, changed]);
  await e.look();
  assert.deepEqual(e.did(), ["b"]);
  assert.deepEqual(await mark("never"), [
    409,
    "This task is not in your list any more.",
  ]);
  assert.deepEqual(
    await e.answer("mark", { projectId: e.projectId, taskId: "example/app#1" }),
    changed,
  );
  assert.equal((await e.post("task-ends", { type: "mark" })).status, 400);
});

test("Only a task of the list that the project has now gets an end", async (t) => {
  const e = await ending(t);
  const ends = () => e.ducky().taskEnds.shown().length;
  const run = (taskId: string | undefined, projectId = e.projectId) =>
    endTask(e.ducky(), {
      ...{ id: crypto.randomUUID(), projectId, taskId, title: "Work" },
    } as Run);
  const sub = "work:" + crypto.randomUUID();
  for (const id of [
    undefined,
    sub,
    "example/app#1",
    `mylist:${crypto.randomUUID()}:a`,
  ])
    run(id);
  run(e.taskId("a"), crypto.randomUUID());
  assert.equal(ends(), 0);
  // A pull request that names the task says nothing about its end.
  await e.ducky().work.recent();
  assert.equal(ends(), 0);
  run(e.taskId("a"));
  assert.equal(ends(), 1);
});

test("Other work on the task keeps it open", async (t) => {
  const e = await ending(t);
  const { splits } = e.ducky();
  const { openOf } = splits;
  splits.openOf = () => ({}) as ReturnType<typeof openOf>;
  const id = e.end();
  await e.look();
  assert.match(JSON.stringify(e.of(id).state), /This task is being split/);
  assert.deepEqual(e.did(), []);
  splits.openOf = openOf;
  await e.look();
  assert.deepEqual(e.did(), ["a"]);
});

test("The end of a result follows the click of the owner", async (t) => {
  const list = crypto.randomUUID();
  const task = `mylist:${list}:1`;
  const e = await investigating(t, {
    request: { taskId: task },
    async prepare({ post, project, services }) {
      Object.assign(services, {
        readProjectSources: async () => ({
          ...{ prs: [], errors: {} },
          tasks: [{ id: task, title: "Invented", url: "" }],
        }),
      });
      const { status } = await post("projects/services", {
        ...{ projectId: project.id, tools: ["paseo", "orca"] },
        tasks: { tracker: "mylist", id: list },
      });
      assert.equal(status, 200);
    },
  });
  await e.ends(finished);
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.match(
    await e.says(),
    /^Result ready · needs you · .*Read it, then complete the task\.$/,
  );
  const ends = async () =>
    (await e.read()).taskEnds?.map((x) => [x.id, x.taskId]);
  assert.equal(await ends(), undefined);
  assert.equal((await e.click("complete", { comment: "" })).status, 200);
  await e.look();
  assert.equal(await e.says(), "Completed");
  assert.deepEqual(await ends(), [[e.id, task]]);
  // Nothing is written in the list, and the command waits for its own start.
  assert.deepEqual(e.hub.writes, []);
});

test("A task of another service never gets an end", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  await e.look();
  assert.equal(await e.says(), "Completed");
  const db = new DatabaseSync(e.dbPath);
  t.after(() => db.close());
  assert.deepEqual(db.prepare("SELECT * FROM taskEnds").all(), []);
});

test("The command ends what waits for the owner, also for a task that left its list", async (t) => {
  const e = await ending(t, () => ({ done: undefined }));
  const id = e.end("a");
  await e.look();
  e.write({ id: "b", title: "Second" });
  const strangers = strangersIn(e.ducky());
  const ducky = e.ducky();
  const { confirmations } = ducky;
  confirmations.open(
    ducky,
    actions,
    Object.values(routes).flatMap((of) => of(ducky)),
  );
  const ask = {
    ...{ action: "end-closed", projectId: e.projectId },
    input: { task: e.taskId("a") },
  };
  strangers.at = [e.taskId("a")];
  const page = await confirmations.propose(ask);
  assert.equal(page.state, "page");
  strangers.at = [];
  const found = await confirmations.propose(ask);
  assert.ok(found.state === "shown", JSON.stringify(found));
  assert.match(found.shown.title, /^You say that you closed this task/);
  const again = await confirmations.propose({ ...ask, action: "end-try" });
  assert.partialDeepStrictEqual(again, { state: "refused" });
  const call = { params: {}, query: new URLSearchParams(), remember() {} };
  const done = await confirmations.confirm(
    { ...ask, code: found.code },
    { ...call, value: undefined },
  );
  assert.equal(done.state, "done", JSON.stringify(done));
  assert.partialDeepStrictEqual(e.of(id).state, { kind: "done", by: "you" });
});
