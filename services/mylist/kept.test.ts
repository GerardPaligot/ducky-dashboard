import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { StillReading, waits } from "../../server/sources/cache.ts";
import { createGate, Paused } from "../../server/sources/gate.ts";
import { OwnedFailure } from "../../server/sources/owner-command.ts";
import { createPace } from "../../server/sources/pace.ts";
import { type Tools } from "../../server/sources/roles.ts";
import { type Commands } from "../../shared/schema/task-commands.ts";
import { task as taskForm } from "../../shared/schema/tasks.ts";
import { withServices } from "../../shared/services.ts";
import { list, listsOf, sampleCommands } from "./cases.fixture.ts";
import mylist from "./server.ts";

const other = list.replace(/^6/, "7");

const homeOf = (id: string) => ({
  repository: "example/app",
  tasks: { tracker: "mylist", id },
});

const home = homeOf(list);

const row = (id: string, more: object = {}) => ({ id, title: id, ...more });

// A list whose command gives `rows`, and counts its runs. With `from`, Ducky started again.
function ducky(t: TestContext, from?: ReturnType<typeof world>) {
  if (!from) t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
  return world(from?.lists);
}

function world(known?: Tools["lists"]) {
  const commands: Record<string, Commands> = {
    [list]: { ...sampleCommands },
    [other]: { ...sampleCommands, id: other, list: "other-list" },
  };
  const lists = known ?? {
    ...listsOf(sampleCommands),
    get: (id: string) => commands[id],
  };
  const state = {
    rows: [row("a"), row("b")] as object[],
    failure: undefined as Error | undefined,
    asked: [] as string[][],
    // Holds the next runs of the first list until it is called.
    hold: undefined as Promise<void> | undefined,
  };
  const gate = createGate();
  const pace = createPace({ level: () => "normal" });
  const { tasks } = mylist.create({
    ...{ gate, pace, lists },
    async read(_: string, args: string[]) {
      state.asked.push(args);
      const { failure, rows } = state;
      if (args[0] === "sample-list") await state.hold;
      if (failure) throw failure;
      return {
        stdout: rows.map((r) => JSON.stringify(r)).join("\n"),
        stderr: "",
      };
    },
  } as Partial<Tools> as Tools);
  const ids = async () =>
    (await tasks.list(home)).listed.map(({ task }) => task.id.split(":")[2]);
  return { commands, gate, ids, lists, pace, state, tasks };
}

const minutes = (t: TestContext, count: number) =>
  t.mock.timers.tick(count * 60_000);

const settled = () => new Promise(setImmediate);

const quiet = () => assert.fail("Nothing failed");

const noNetwork = new OwnedFailure("failed", "No network");

test("Ten asks in 5 minutes give one run, also after a failure and a restart", async (t) => {
  const first = ducky(t);
  for (let i = 0; i < 10; i++) {
    first.tasks.forget(home);
    assert.deepEqual(await first.ids(), ["a", "b"]);
    minutes(t, 0.4);
  }
  assert.equal(first.state.asked.length, 1);
  const second = ducky(t, first);
  assert.deepEqual(await second.ids(), ["a", "b"]);
  assert.equal(second.state.asked.length, 0);

  minutes(t, 1);
  second.state.failure = noNetwork;
  for (let i = 0; i < 10; i++) await assert.rejects(second.ids(), noNetwork);
  assert.equal(second.state.asked.length, 1);
  const third = ducky(t, second);
  await assert.rejects(third.ids(), { reason: "No network" });
  assert.equal(third.state.asked.length, 0);
  minutes(t, 5);
  assert.deepEqual(await third.ids(), ["a", "b"]);
  assert.equal(third.state.asked.length, 1);
});

test("Asks at the same time share a run", async (t) => {
  const { ids, state } = ducky(t);
  await Promise.all([ids(), ids(), ids()]);
  assert.equal(state.asked.length, 1);
});

test("Only a click on this computer, and a change of the commands, run it before", async (t) => {
  const { commands, ids, pace, state } = ducky(t);
  await ids();
  minutes(t, 1);
  pace.clicked(false);
  await ids();
  assert.equal(state.asked.length, 1);
  pace.clicked(true);
  minutes(t, 1);
  await ids();
  await ids();
  assert.equal(state.asked.length, 2);
  commands[list] = { ...commands[list], revision: 2, list: "new-list" };
  await ids();
  await ids();
  assert.deepEqual(state.asked.slice(2), [["new-list"]]);
});

test("A change does not get the answer of the commands from before", async (t) => {
  const { commands, ids, state } = ducky(t);
  let go = () => {};
  state.hold = new Promise((resolve) => (go = resolve));
  const before = ids();
  await settled();
  commands[list] = { ...commands[list], revision: 2, list: "new-list" };
  state.rows = [row("new")];
  const after = ids();
  go();
  assert.deepEqual(await before, ["a", "b"]);
  assert.deepEqual(await after, ["new"]);
});

test("A slow list holds back nobody else", async (t) => {
  const { state, tasks } = ducky(t);
  let go = () => {};
  state.hold = new Promise((resolve) => (go = resolve));
  // A page and the check of each minute do not wait.
  await assert.rejects(tasks.list(home, quiet), StillReading);
  await assert.rejects(
    waits.run({ patient: true }, () => tasks.list(home)),
    StillReading,
  );
  assert.equal((await tasks.list(homeOf(other))).listed.length, 2);
  go();
  await settled();
  assert.equal((await tasks.list(home, quiet)).listed.length, 2);
  // Then planned work gets the list too.
  await waits.run({ patient: true }, () => tasks.list(home));
  assert.equal(state.asked.length, 2);
});

test("A failure keeps the last list and its age", async (t) => {
  const { state, tasks } = ducky(t);
  await tasks.list(home);
  const readAt = tasks.readAt(home);
  minutes(t, 6);
  state.failure = noNetwork;
  await tasks.list(home, quiet);
  await settled();
  const heard: [unknown, number][] = [];
  const { listed } = await tasks.list(home, (...late) => heard.push(late));
  assert.equal(listed.length, 2);
  const [[error, at]] = heard;
  assert.equal(at, readAt);
  assert.equal(tasks.readAt(home), readAt);
  assert.equal(
    tasks.explain(error, undefined, at),
    "My own list: No network This data was read 6 minutes ago.",
  );
  await assert.rejects(tasks.wrote(`mylist:${list}:a`));
  await assert.rejects(tasks.origin(`mylist:${list}:a`));
});

test("A run without an end is a failure after a restart", async (t) => {
  const first = ducky(t);
  first.state.hold = new Promise(() => {});
  void first.ids();
  await settled();
  const second = ducky(t, first);
  await assert.rejects(second.ids(), {
    reason: "Ducky stopped while the command ran.",
  });
  assert.equal(second.state.asked.length, 0);
});

test("A task that leaves the list is not done, and keeps its last text", async (t) => {
  const { state, tasks } = ducky(t);
  const id = `mylist:${list}:b`;
  state.rows = [row("a"), row("b", { text: "Its text" })];
  await tasks.list(home);
  state.rows = [row("a")];
  minutes(t, 6);
  assert.equal(await tasks.state(id), undefined);
  assert.equal((await tasks.detail(id)).completed, false);
  const beside = await tasks.besideList(home, true);
  assert.equal(beside!.peek(id)!.task.linkedOnly, true);
  const origin = await tasks.origin(id);
  assert.ok(origin !== "inside" && origin.body === "Its text");
  await assert.rejects(
    tasks.detail(`mylist:${list}:never`),
    /not in your list/,
  );
  // It comes back as the same task.
  state.rows = [row("a"), row("b")];
  minutes(t, 6);
  assert.equal((await tasks.state(id))?.state, "open");
});

test("What left the list has a limit", async (t) => {
  const { ids, lists, state } = ducky(t);
  const text = "x".repeat(19_000);
  for (const name of ["a", "b", "c"]) {
    state.rows = Array.from({ length: 80 }, (_, i) => row(name + i, { text }));
    await ids();
    minutes(t, 6);
  }
  const { past } = lists.kept(list)!;
  assert.ok(JSON.stringify(past).length < 2_000_200 && past.length > 80);
  assert.equal(past[0].id, "b0");
  for (const name of ["d", "e", "f"]) {
    state.rows = Array.from({ length: 900 }, (_, i) => row(name + i));
    await ids();
    minutes(t, 6);
  }
  assert.equal(lists.kept(list)!.past.length, 1000);
});

test("A pause starts nothing, and keeps the list", async (t) => {
  const { gate, state, tasks } = ducky(t);
  const project = withServices(
    { ...home, sourceId: "/sample" } as never,
    undefined,
  ) as unknown as Parameters<typeof gate.follow>[0][number];
  await tasks.list(home);
  const { tasks: own } = project.services;
  gate.follow([
    {
      services: {
        ...project.services,
        tasks: { ...own, pausedAt: "2026-01-01T00:00:00.000Z" },
      },
    },
  ]);
  minutes(t, 6);
  assert.equal((await tasks.list(home, quiet)).listed.length, 2);
  await assert.rejects(tasks.list(home), Paused);
  assert.equal(state.asked.length, 1);
  gate.follow([project]);
  await tasks.list(home);
  assert.equal(state.asked.length, 2);
});

test("Nothing runs without a confirmation, or for a file of a project", async (t) => {
  const { commands, lists, state, tasks } = ducky(t);
  const id = `mylist:${list}:a`;
  await tasks.list(home);
  const { confirmedAt } = commands[list];
  commands[list] = { ...commands[list], confirmedAt: undefined };
  minutes(t, 6);
  const why = "Confirm the commands of Sample list again.";
  const heard: unknown[] = [];
  await tasks.list(home, (error) => heard.push(error));
  assert.equal((heard[0] as OwnedFailure).reason, why);
  await assert.rejects(tasks.check(home), { reason: why });
  assert.equal(tasks.marks!.ready(id), false);
  await assert.rejects(tasks.marks!.run(id));

  commands[list] = { ...commands[list], confirmedAt };
  lists.whyRefused = async () => "In a project.";
  await assert.rejects(tasks.list(home), { reason: "In a project." });
  await assert.rejects(tasks.marks!.run(id), { reason: "In a project." });
  assert.equal(state.asked.length, 1);
});

test("Mark as done gets the ID as an argument, and checks it again", async (t) => {
  const { commands, state, tasks } = ducky(t);
  assert.ok(tasks.marks!.ready(`mylist:${list}:a/b#1`));
  await tasks.marks!.run(`mylist:${list}:a/b#1`);
  for (const id of ["-rf", "a;b", "../a", "a\nb"])
    await assert.rejects(tasks.marks!.run(`mylist:${list}:${id}`));
  assert.deepEqual(state.asked, [["done $1", "a/b#1"]]);
  commands[list] = { ...commands[list], done: undefined };
  assert.equal(tasks.marks!.ready(`mylist:${list}:a`), false);
});

test("A task that was closed stays closed until a newer list", async (t) => {
  const { ids, lists, tasks } = ducky(t);
  const id = `mylist:${list}:a`;
  await ids();
  minutes(t, 1);
  const at = Date.now();
  lists.closedSince = (time) => new Set(time <= at ? [id] : []);
  assert.equal((await tasks.state(id))?.state, "complete");
  assert.equal(tasks.last(home)![0].completed, true);
  minutes(t, 5);
  assert.equal((await tasks.state(id))?.state, "open");
});

test("A task says only what its line says", async (t) => {
  const { state, tasks } = ducky(t);
  const rows: unknown[] = [
    row("a", { blockedBy: ["b", "gone"], labels: ["bug"], assignee: "Sam" }),
    row("b", { blockedBy: [], state: "done", url: "https://example.com/b" }),
    row("c"),
    "wrong",
  ];
  state.rows = rows as object[];
  const { listed, missing } = await tasks.list(home);
  assert.equal(
    missing?.text,
    "1 line was not understood. Line 4: it must be one JSON object.",
  );
  const [a, b, c] = listed.map(({ task }) => taskForm.parse(task));
  assert.equal(c.relations, undefined);
  assert.deepEqual(a.relations, {
    blockedBy: {
      tasks: [
        {
          ...{ id: `mylist:${list}:b`, title: "b", completed: true },
          url: "https://example.com/b",
        },
      ],
      unchecked: 1,
    },
    blocking: { tasks: [], unchecked: 0 },
  });
  assert.deepEqual(
    b.relations!.blocking.tasks.map((x) => x.title),
    ["a"],
  );
  assert.deepEqual([a.labels, a.assignee, a.text], [["bug"], "Sam", undefined]);
  assert.deepEqual([b.completed, c.url], [true, ""]);
});

test("Who writes in the list decides who the author is", async (t) => {
  const { commands, tasks } = ducky(t);
  const id = `mylist:${list}:a`;
  for (const [writers, standing, isOwner] of [
    ["me", "owner", true],
    ["team", "team", false],
    ["others", "unknown", false],
  ] as const) {
    commands[list] = { ...commands[list], writers };
    const origin = await tasks.origin(id);
    assert.ok(origin !== "inside" && origin.given);
    assert.equal(origin.standing, standing);
    assert.equal(await tasks.wrote(id), isOwner);
    const [first] = tasks.last(home)!;
    assert.equal(!!first.outside, writers === "others");
    // A task that left its list is judged the same way.
    for (const task of [id, `mylist:${list}:gone`])
      assert.equal(await tasks.hasOutside(task), writers === "others");
  }
});
