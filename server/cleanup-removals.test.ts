import "../testing/setup.ts";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { test, type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  isRemoving,
  worktreeGroup,
  worktreeRun,
} from "../shared/schema/worktrees.ts";
import { memory } from "./repositories.fixture.ts";
import { type Services } from "./services.ts";
import { openProjects } from "./storage/projects.ts";
import {
  old,
  real,
  inMemory,
  fixture,
  type Fixture,
  until,
  serve,
  used,
  visit,
  confirm,
  kept,
  addSubmodule,
  mark,
  owned,
} from "./cleanup.fixture.ts";

const inSubmodule: [string, (f: Fixture, path: string) => unknown][] = [
  [
    "on the branch that is checked out",
    (f, path) => {
      f.commit(join(path, "library"));
      f.git(path, "add", "library");
      f.commit(path);
      f.push("topic");
    },
  ],
  [
    "under a tag",
    (f, path) => {
      const module = join(path, "library");
      f.git(module, "checkout", "-q", "--detach");
      f.commit(module);
      f.git(module, "tag", "v1");
      f.git(module, "checkout", "-q", "main");
    },
  ],
  [
    "in a submodule that is not checked out any more",
    (f, path) => {
      const module = join(path, "library");
      f.git(module, "checkout", "-q", "-b", "side");
      f.commit(module);
      f.git(module, "checkout", "-q", "main");
      f.git(path, "submodule", "deinit", "-f", "library");
    },
  ],
];

for (const [name, prepare] of inSubmodule)
  test(`Paseo does not remove a commit ${name}`, async (t) => {
    const f = fixture();
    const path = addSubmodule(f);
    f.paseo.own.push(path);
    const { find, remove } = await serve(t, f);
    prepare(f, path);
    const row = await find(path);
    assert.deepEqual([row.group, row.files, row.commits], ["risk", 0, 1]);
    assert.match(row.note ?? "", /submodule/);
    assert.equal((await remove(confirm(row))).state, "stayed");
    await kept(f, path);
  });

const changes: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  ["a new file", /not committed/, (f, path) => f.write(path, "new")],
  ["a new commit", /commit changed/, (f, path) => f.commit(path)],
  [
    "a new agent",
    /agent is working/,
    (f, path) =>
      f.paseo.agents.push(f.agent("one", path, { status: "running" })),
  ],
  [
    "a missing folder",
    /folder is gone/,
    (_, path) => rmSync(path, { recursive: true }),
  ],
];

for (const [name, expected, change] of changes)
  test(`A removal stops after ${name}`, async (t) => {
    // The next tests have the same with the real Git, at a later moment.
    const isNext = during.some(([other]) => other === name);
    const f = fixture(isNext ? inMemory : real);
    const path = f.add("topic");
    f.paseo.own.push(path);
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.removable, true);
    change(f, path);
    const { state, reason } = await remove(confirm(row));
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    assert.ok((await f.on.git.worktrees(f.root)).has(path));
    assert.deepEqual(f.paseo.writes, []);
  });

const during: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  ["a new commit", /commit changed/, (f, path) => f.commit(path)],
  [
    "a new agent",
    /agent is working/,
    (f, path) =>
      f.paseo.agents.push(f.agent("one", path, { status: "running" })),
  ],
  ["a tool that stopped", /check Paseo/, (f) => (f.paseo.down = true)],
  ["a choice to keep it", /chose to keep it/, (f, path) => mark(f, path)],
];

const duringRecent: typeof during = [
  ...during,
  [
    "an agent that came and went",
    /used in the last hour/,
    (f, path) => visit(f, path, 0),
  ],
];

for (const [group, name, expected, change] of [
  ...during.map((row) => ["safe", ...row] as const),
  ...duringRecent.map((row) => ["recent", ...row] as const),
])
  test(`A removal of a ${group} worktree stops after ${name} while GitHub answers`, async (t) => {
    const f = fixture();
    const path = used(f, "topic", group === "safe" ? 24 * 30 : 2);
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.group, group);
    const has = f.github.branches.has.bind(f.github.branches);
    let done = false;
    f.github.branches.has = (branch) => {
      if (!done) change(f, path);
      done = true;
      return has(branch);
    };
    const { state, reason } = await remove(confirm(row));
    assert.ok(done);
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    await kept(f, path);
  });

test("A request to send work keeps the worktree until its agent answers", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  f.paseo.own.push(path);
  f.paseo.workspaces.push({
    workspaceId: "topic",
    name: "Topic",
    project: "App",
    cwd: path,
  });
  f.paseo.agents.push(f.agent("one", path, { workspaceId: "topic" }));
  const dbPath = join(f.tmp, "ducky.sqlite");
  const { find, remove } = await serve(t, f, [f.root], dbPath);
  const row = await find(path);
  assert.equal(row.group, "safe");
  openProjects(dbPath).reservePublication(
    {
      requestId: "00000000-0000-4000-8000-000000000001",
      agentId: "one",
      sourceId: f.root,
      status: "uncertain",
      createdAt: old.toISOString(),
      previousUpdate: old.toISOString(),
    },
    "digest",
  );
  assert.equal((await find(path)).group, "active");
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A folder that came back is not forgotten", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const { find, remove } = await serve(t, f);
  execFileSync("mv", [path, path + "-away"]);
  const row = await find(path);
  assert.equal(row.group, "missing");
  execFileSync("mv", [path + "-away", path]);
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /folder is back/);
  await kept(f, path);
});

test("Each tool removes its own worktrees without force, and the branches stay", async (t) => {
  const f = fixture();
  const names = ["paseo", "orca", "git"];
  const [paseo, orca, plain] = names.map((name) => f.add(name, 1));
  names.forEach(f.push);
  f.paseo.own.push(paseo);
  // Orca lists every worktree of the repository.
  f.orca.own.push(paseo, orca);
  const { list, remove, removeAll } = await serve(t, f);
  // Records every Git command of the server, then runs it.
  const bin = folder("git");
  const commandLog = join(bin, "log");
  const { PATH } = process.env;
  const gitPath = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${commandLog}'\nexec '${gitPath}' "$@"\n`,
    { mode: 0o755 },
  );
  t.after(() => (process.env.PATH = PATH));
  process.env.PATH = bin + ":" + PATH;
  const rows = (await list()).worktrees.filter((w) => w.id !== f.root);
  assert.deepEqual(
    new Map(rows.map((w) => [w.id, w.manager])),
    new Map([
      [paseo, "paseo"],
      [orca, "orca"],
      [plain, undefined],
    ]),
  );
  for (const { state } of await removeAll(rows.map(confirm)))
    assert.equal(state, "removed");
  for (const path of [paseo, orca, plain]) assert.ok(!existsSync(path));
  assert.deepEqual(
    names.map((name) => f.git(f.root, "rev-parse", name)).sort(),
    rows.map((w) => w.head).sort(),
  );
  assert.deepEqual(f.paseo.writes, [["worktree", "archive", paseo, "--json"]]);
  assert.deepEqual(f.orca.writes, [
    ["worktree", "rm", "--worktree", "path:" + orca],
  ]);
  const commands = readFileSync(commandLog, "utf8").split("\n");
  assert.deepEqual(
    commands.filter((c) => c.includes("worktree remove")),
    // Without a tool, Ducky asks Git. The others are what the tools do here.
    [plain, orca, paseo].map((path) => "worktree remove " + path),
  );
  for (const command of commands)
    assert.doesNotMatch(command, /(^| )(--force|-f|--delete-branch|-D)( |$)/);
  const { state, reason } = await remove(confirm(rows[0]));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /does not list/);
});

test("A tool that leaves the folder is not believed, and the next removal still works", async (t) => {
  const f = fixture();
  const stuck = f.add("stuck");
  const next = f.add("next");
  f.paseo.own.push(stuck);
  f.paseo.ignores = true;
  const { findAll, remove } = await serve(t, f);
  const [first, second] = await findAll(stuck, next);
  const { state, reason } = await remove(confirm(first));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /^Paseo did not remove it\./);
  assert.ok(existsSync(stuck));
  assert.equal((await remove(confirm(second))).state, "removed");
  assert.ok(!existsSync(next));
});

test("A removal that stopped halfway is not reported as removed or kept", async (t) => {
  const f = fixture();
  const forgotten = f.add("forgotten");
  const listed = f.add("listed");
  const half = f.add("half");
  f.paseo.own.push(forgotten, listed, half);
  const run = f.paseo.run;
  f.paseo.run = async (args) => {
    if (args[1] !== "archive") return run(args);
    if (args[2] === listed) {
      rmSync(listed, { recursive: true });
      return { status: "archived" };
    }
    if (args[2] === half) {
      rmSync(join(half, "readme"));
      throw Error("secret");
    }
    await run(args);
    mkdirSync(forgotten);
    throw Error("secret");
  };
  const { findAll, removeAll } = await serve(t, f);
  const reasons = [
    /folder is still there/,
    /Git still lists it/,
    /some files are deleted/,
  ];
  const rows = await findAll(forgotten, listed, half);
  const results = await removeAll(rows.map(confirm));
  for (const [i, { state, reason }] of results.entries()) {
    assert.equal(state, "unconfirmed");
    assert.match(reason ?? "", reasons[i]);
  }
});

test("A removal needs the exact request", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find, post } = await serve(t, f);
  const request = confirm(await find(path));
  const many = Array.from({ length: 251 }, () => request);
  for (const body of [
    ...[[], [{ id: path }], [{ ...request, force: true }], many].map(
      (worktrees) => ({ place: {}, worktrees }),
    ),
    { worktrees: [request] },
    request,
  ])
    assert.equal((await post("worktrees/remove", body)).status, 400);
  await kept(f, path);
});

// Three safe worktrees that Paseo removes, each one when the test lets it.
async function several(t: TestContext, more: Partial<Services> = {}) {
  const f = fixture(inMemory);
  const paths = ["one", "two", "three"].map((name) => f.add(name));
  f.paseo.own.push(...paths);
  const gates: (() => void)[] = [];
  const { run } = f.paseo;
  f.paseo.run = async (args) => {
    if (args[1] === "archive")
      await new Promise<void>((resolve) => gates.push(resolve));
    return run(args);
  };
  const started = (count: number) => until(() => gates.length >= count);
  const dbPath = join(f.tmp, "db.sqlite");
  const start = () => serve(t, f, [f.root], dbPath, more);
  const server = await start();
  const rows = await server.findAll(...paths);
  const ask = (worktrees = rows.map(confirm)) =>
    server.post("worktrees/remove", { place: {}, worktrees });
  return { ...f, ...server, paths, rows, gates, started, start, ask };
}

test("Removals go on one at a time without the page, and give the result of each", async (t) => {
  const f = await several(t);
  const sizes = await until(f.sizes, (sizes) => !sizes.measuring);
  assert.equal(await f.run(), null);
  const answer = await f.ask();
  assert.equal(answer.status, 200);
  const { id, results } = worktreeRun.parse(answer.body);
  assert.deepEqual(
    results.map((r) => r.worktree.id),
    f.paths,
  );
  assert.ok(isRemoving(answer.body));
  await f.started(1);
  assert.ok(f.paths.every(existsSync));

  // Another device asks for one of them, and one tries to forget the run.
  const second = await f.ask([confirm(f.rows[2])]);
  assert.equal(second.status, 409);
  assert.match(second.body.error, /already removing worktrees.*try again/);
  assert.equal((await f.post("worktrees/dismiss", { id })).status, 409);
  assert.deepEqual(
    (await f.run())!.results.map((r) => r.state),
    ["removing", "waiting", "waiting"],
  );

  // No request from here. The check that follows the last removal waits.
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  t.after(() => go());
  memory.onAsk((name, cwd) =>
    name === "statusOf" && cwd === f.root ? held : undefined,
  );
  f.gates[0]();
  await f.started(2);
  assert.deepEqual(f.paths.map(existsSync), [false, true, true]);
  writeFileSync(join(f.paths[2], "new"), "");
  // Paseo answers and leaves the folder.
  f.paseo.ignores = true;
  f.gates[1]();
  const done = (await until(f.run, (run) => !isRemoving(run)))!;
  assert.equal(f.gates.length, 2);
  assert.equal(done.id, id);
  assert.deepEqual(
    done.results.map((r) => [r.state, r.freed]),
    [
      ["removed", sizes.sizes[f.paths[0]]],
      ["stayed", undefined],
      ["stayed", undefined],
    ],
  );
  assert.ok(done.results[0].freed);
  assert.match(done.results[1].reason!, /^Paseo did not remove it/);
  assert.match(done.results[2].reason!, /not committed.*kept/);
  assert.equal(done.results[0].reason, undefined);
  // The list without it is there at once, and a new check already runs.
  const { list, checking } = await f.known();
  assert.equal(checking, true);
  assert.ok(!list!.worktrees.some((w) => w.id === f.paths[0]));
  go();

  const gone = await f.remove(confirm(f.rows[0]));
  assert.equal(gone.state, "stayed");
  assert.match(gone.reason!, /does not list/);
});

test("The result stays until the owner dismisses it", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find, remove, run, post } = await serve(t, f);
  await remove(confirm(await find(path)));
  const dismiss = async (body: object) =>
    (await post("worktrees/dismiss", body)).status;
  const { id } = (await run())!;
  assert.equal(await dismiss({}), 400);
  assert.equal(await dismiss({ id, all: true }), 400);
  // Another device dismisses an older one.
  assert.equal(await dismiss({ id: crypto.randomUUID() }), 200);
  assert.equal((await run())?.id, id);
  assert.equal(await dismiss({ id }), 200);
  assert.equal(await run(), null);
  assert.equal(await dismiss({ id }), 200);
});

test("After a restart, nothing continues and Ducky says what it did not finish", async (t) => {
  const f = await several(t);
  await f.ask();
  await f.started(1);
  f.gates[0]();
  await f.started(2);
  await f.close();
  const { run, find, close } = await f.start();
  const { id, results } = (await run())!;
  assert.deepEqual(
    results.map((r) => r.state),
    ["removed", "unconfirmed", "stayed"],
  );
  assert.match(results[1].reason!, /stopped during this removal/);
  assert.match(results[2].reason!, /before it started this one.*kept/);
  // The removal that ran ends after the server.
  f.gates[1]();
  await until(() => !existsSync(f.paths[1]));
  await setTimeout(50);
  assert.equal(f.gates.length, 2);
  assert.equal((await find(f.paths[2])).group, "safe");

  assert.equal((await run())?.id, id);
  await close();
  assert.deepEqual((await (await f.start()).run())?.results, results);
});

test("An agent leaves the page with its worktree", async (t) => {
  const f = await several(t, { shared: true });
  f.paseo.agents.push(f.agent("one", f.paths[0]));
  await f.ask();
  await f.started(1);
  const agents = async () => {
    const page = await (await fetch(f.origin + "/api/snapshot")).json();
    return page.agents.map((a: { id: string }) => a.id);
  };
  assert.deepEqual(await agents(), ["one"]);
  f.paseo.agents.pop();
  f.gates[0]();
  await f.started(2);
  assert.deepEqual(await agents(), []);
});

test("A restart for an update waits for one removal, and stops the others", async (t) => {
  let sending = 0;
  let restarting = false;
  const hold = () => {
    if (restarting) return;
    sending++;
    return () => void sending--;
  };
  const f = await several(t, { updates: { hold } as Services["updates"] });
  await f.ask();
  await f.started(1);
  assert.equal(sending, 1);
  restarting = true;
  f.gates[0]();
  const { results } = (await until(f.run, (run) => !isRemoving(run)))!;
  assert.deepEqual(
    results.map((r) => r.state),
    ["removed", "stayed", "stayed"],
  );
  assert.match(results[1].reason!, /restart for an update.*kept/);
  assert.equal(sending, 0);
  assert.equal(f.gates.length, 1);
  assert.deepEqual(f.paths.map(existsSync), [false, true, true]);
});

// What makes a recent worktree stay, and the reason that a removal then gives. The other
// reasons are in `cleanup.quick.test.ts`.
const stops: [
  string,
  RegExp,
  (f: ReturnType<typeof owned>, path: string) => unknown,
][] = [
  [
    "it has a commit that is not on GitHub",
    /commits.*not on GitHub/,
    (f) => f.github.branches.delete("topic"),
  ],
  [
    "an agent is running there",
    /agent is working/,
    (f, path) =>
      f.paseo.agents.push(f.agent("one", path, { status: "running" })),
  ],
];

for (const [name, expected, prepare] of stops)
  test(`A recent worktree stays when ${name}`, async (t) => {
    const f = owned(t, real);
    const path = used(f, "topic", 2);
    const { find, list, remove } = await f.start();
    assert.equal((await find(path)).group, "recent");
    prepare(f, path);
    const row = (await list()).worktrees.find((w) => w.branch === "topic");
    assert.ok(row);
    assert.equal(row.removable, false);
    // Selected before that, but at the commit and the path that it has now.
    const { state, reason } = await remove({
      ...confirm(row),
      group: "recent",
    });
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    assert.doesNotMatch(reason ?? "", /secret/);
    assert.ok(existsSync(path));
    assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
  });

test("The main checkout and one with submodules are never recent", async (t) => {
  const f = fixture();
  const path = addSubmodule(f);
  for (const cwd of [f.root, path]) visit(f, cwd, 2);
  const { find, findAll, removeAll } = await serve(t, f);
  const rows = await findAll(f.root, path);
  const results = await removeAll(
    rows.map((row) => ({ ...confirm(row), group: "recent" })),
  );
  for (const [i, note] of [/main checkout/, /submodules/].entries()) {
    assert.deepEqual([rows[i].group, rows[i].removable], ["active", false]);
    assert.equal(results[i].state, "stayed");
    assert.match(results[i].reason ?? "", note);
    await kept(f, rows[i].id);
  }
  // Paseo can remove them.
  f.paseo.own.push(path);
  assert.equal((await find(path)).group, "recent");
});

test("Only a request for a recent worktree removes one, and its branch stays", async (t) => {
  const f = fixture();
  const path = used(f, "topic", 2);
  const { find, remove, removeAll } = await serve(t, f);
  const row = await find(path);
  const others = worktreeGroup.options.filter((group) => group !== "recent");
  const results = await removeAll(
    others.map((group) => ({ ...confirm(row), group })),
  );
  for (const [i, group] of others.entries()) {
    assert.equal(results[i].state, "stayed", group);
    assert.match(
      results[i].reason ?? "",
      group === "missing" ? /folder is back/ : /used in the last 7 days/,
      group,
    );
  }
  await kept(f, path);

  assert.equal((await remove(confirm(row))).state, "removed");
  assert.ok(!existsSync(path));
  assert.ok(!(await f.on.git.worktrees(f.root)).has(path));
  assert.equal(f.on.id(f.root, "topic"), row.head);
});

test("A removal reads the task again, and says how much space it freed", async (t) => {
  const f = owned(t, real);
  f.tasks.set("1", "complete");
  const path = f.add("topic");
  writeFileSync(join(path, "ignored"), Buffer.alloc(300_000, 1));
  f.launched(path, { taskId: "1" });
  const { find, remove, sizes: readSizes } = await f.start();
  const row = await find(path);
  assert.equal(row.group, "safe");
  const measured = async () =>
    (await until(readSizes, (sizes) => !sizes.measuring)).sizes[path]!;
  const size = await measured();
  assert.ok(size >= 300_000 && size < 600_000, String(size));

  f.tasks.set("1", "open");
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /task is not complete.*kept/);
  await kept(f, path);

  f.tasks.set("1", "complete");
  await find(path);
  assert.equal(await measured(), size);
  assert.deepEqual(await remove(confirm(row)), {
    worktree: confirm(row),
    state: "removed",
    freed: size,
  });
  assert.ok(!existsSync(path));
});

test("A removal reads the pull request again", async (t) => {
  const f = owned(t, real);
  f.pulls.set("topic", "CLOSED");
  const path = f.add("topic");
  const { find, remove } = await f.start();
  const row = await find(path);
  assert.deepEqual([row.group, row.reason], ["safe", "pr-closed"]);
  f.pulls.set("topic", "OPEN");
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /pull request is still open/);
  await kept(f, path);
});

test("A removal stops when the owner keeps the worktree at the last moment", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const run = f.paseo.run;
  let checks = 0;
  f.paseo.run = async (args) => {
    // The second check of a removal is after the answer of GitHub.
    if (args[0] === "project" && ++checks === 2) mark(f, path);
    return run(args);
  };
  const { find, remove } = await serve(t, f);
  checks = -100;
  const row = await find(path);
  checks = 0;
  const { state, reason } = await remove(confirm(row));
  // One more for the check that follows.
  assert.equal(checks, 3);
  assert.equal(state, "stayed");
  assert.match(reason!, /chose to keep it/);
  await kept(f, path);
});
