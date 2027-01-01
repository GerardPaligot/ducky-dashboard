import "../testing/setup.ts";
import "./fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { type Overlaps } from "../shared/schema/overlaps.ts";
import {
  agentIn,
  digest,
  git,
  having,
  issue,
  project,
  pull,
  repository,
  start,
  text,
  traceGit,
  url,
} from "./overlaps.fixture.ts";
import { folder, temporary } from "../testing/folder.ts";
import { fixture, serve } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const minute = 60_000;

// Each pair as "a b: files", or why it could not be compared.
const summary = ({ list }: Pick<Overlaps, "list">) =>
  list.map(({ sides, result }) => {
    const names = sides.map(({ item }) =>
      item.startsWith("agent-")
        ? item.slice("agent-".length)
        : ("abc"[Number(item.split("/").at(-1)) - 1] ?? item.split("/").at(-1)),
    );
    const files = result.kind === "compared" && result.files.join(" ");
    return `${names.sort().join(" ")}: ${files === false ? "failed" : files}`;
  });

const reasons = ({ list }: Overlaps) =>
  list.map(({ result }) => result.kind === "failed" && result.reason);

test("Only what Git cannot merge is listed, with work that is not committed", async (t) => {
  const f = repository();
  const head = f.commit("a", {
    "shared.txt": text({ 3: "from a" }),
    "new.txt": "from a\n",
  });
  f.write("b", {
    "shared.txt": text({ 3: "from b" }),
    "new.txt": "from b\n",
    "secret.env": "from b\n",
  });
  git(f.tree("b"), "add", "new.txt");
  // The same file as the two others, on other lines.
  f.write("c", {
    "shared.txt": text({ 28: "from c" }),
    "secret.env": "from c\n",
  });
  const s = start(t, f);
  s.state.prs = [pull("a", head)];
  s.state.agents = [agentIn(f, "b"), agentIn(f, "c")];
  assert.equal(await s.show(), undefined);
  const { list, leftOut } = await s.compared();
  assert.deepEqual(leftOut, {});
  const [{ at, ...only }, ...others] = list;
  assert.deepEqual(others, []);
  assert.ok(Date.now() - Date.parse(at) < minute);
  assert.deepEqual(only, {
    projectId: "project",
    sides: [
      { item: "agent-b", taskIds: [issue("b")] },
      { item: url("a"), taskIds: [issue("a")] },
    ],
    outdated: false,
    result: { kind: "compared", files: ["new.txt", "shared.txt"], skipped: [] },
  });
});

test("Lines that conflict with the base are not reported again", async (t) => {
  const f = repository();
  const edits = [
    { "shared.txt": text({ 3: "a", 20: "a" }), "gone.txt": "a\n" },
    { "shared.txt": text({ 3: "b" }), "gone.txt": "b\n" },
    { "shared.txt": text({ 20: "c" }) },
  ];
  const heads = f.commits("refs/heads/main", edits);
  git(f.root, "rm", "-q", "gone.txt");
  writeFileSync(join(f.root, "shared.txt"), text({ 3: "main" }));
  git(f.root, "commit", "-qam", "Later");
  git(f.root, "update-ref", "refs/remotes/origin/main", "HEAD");
  const s = start(t, f);
  s.state.prs = ["11", "12", "13"].map((n, i) => pull(n, heads[i]));
  assert.deepEqual(summary(await s.compared()), ["11 13: shared.txt"]);
});

test("Branches that share commits do not conflict because of them", async (t) => {
  const f = repository();
  const first = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  git(f.tree("b"), "reset", "-q", "--hard", first);
  git(f.tree("c"), "reset", "-q", "--hard", first);
  f.commit("b", { "shared.txt": text({ 3: "a, then b" }) });
  f.commit("c", { "shared.txt": text({ 3: "a", 4: "c", 20: "c" }) });
  const s = start(t, f);
  s.state.agents = ["a", "b", "c"].map((name) => agentIn(f, name));
  // Only what the last two did after the first one can conflict.
  assert.deepEqual(summary(await s.compared()), ["b c: shared.txt"]);
});

test("A comparison changes nothing and runs no program of the repository", async (t) => {
  const f = repository();
  const both = { "asset.bin": "x\n", "table.lock": "x\n" };
  const head = f.commit("a", { ...both, "shared.txt": text({ 3: "a" }) });
  f.commit("b", { "table.lock": "b\n" });
  f.write("b", { "asset.bin": "b\n", "shared.txt": text({ 3: "b" }) });
  writeFileSync(join(f.tree("b"), "untracked.txt"), "b\n");
  rmSync(join(f.tree("b"), "gone.txt"));
  const ran = folder("ran");
  const plant = (key: string, name: string) =>
    git(f.root, "config", key, `touch ${join(ran, name)}; cat`);
  plant("filter.planted.clean", "clean");
  plant("filter.planted.process", "process");
  git(f.root, "config", "filter.planted.required", "true");
  plant("merge.planted.driver", "driver");
  git(
    f.root,
    "config",
    "core.fsmonitor",
    `touch ${join(ran, "watch")}; false #`,
  );
  git(
    f.root,
    "config",
    "hook.planted.command",
    `touch ${join(ran, "setting")} #`,
  );
  git(f.root, "config", "hook.planted.event", "post-index-change");
  const hook = join(f.root, ".git/hooks/post-index-change");
  writeFileSync(hook, `#!/bin/sh\ntouch ${join(ran, "hook")}\n`);
  chmodSync(hook, 0o755);
  const content = () => [f.root, f.tree("a"), f.tree("b")].map(digest);
  const before = content();
  const s = start(t, f);
  s.state.prs = [pull("a", head)];
  s.state.agents = [agentIn(f, "b")];
  const { list } = await s.compared();
  assert.deepEqual(
    list.map(({ result }) => result),
    [
      {
        kind: "compared",
        files: ["shared.txt"],
        skipped: ["table.lock", "asset.bin"],
      },
    ],
  );
  assert.deepEqual(content(), before);
  assert.deepEqual(readdirSync(ran), []);
  // They do run when Git works as usual there.
  execFileSync("git", ["add", "untracked.txt"], { cwd: f.tree("b") });
  assert.ok(readdirSync(ran).includes("hook"));
  // An older Git, such as the one of Ubuntu 24.04, knows no hook in the settings, and refuses
  // this question as a wrong use.
  const asked = ["hook", "list", "post-index-change"];
  const { status } = spawnSync("git", asked, { cwd: f.tree("b") });
  assert.equal(readdirSync(ran).includes("setting"), status !== 129);
});

test("A file that a default driver merges is not compared", async (t) => {
  const f = repository();
  const heads = f.commits("refs/heads/main", [
    { "shared.txt": text({ 3: "a" }) },
    { "shared.txt": text({ 3: "b" }) },
  ]);
  git(f.root, "config", "merge.default", "own");
  git(f.root, "config", "merge.own.driver", "false");
  const s = start(t, f);
  s.state.prs = [pull("11", heads[0]), pull("12", heads[1])];
  const { list } = await s.compared();
  assert.deepEqual(list[0].result, {
    kind: "compared",
    files: [],
    skipped: ["shared.txt"],
  });
});

test("Ten tasks where nothing changed start no merge, and one that changed only its own", async (t) => {
  const f = repository();
  const edits = Array.from({ length: 10 }, (_, i) => ({
    "shared.txt": text({ [i < 2 ? 1 : i * 3]: "task " + i }),
  }));
  const heads = f.commits("refs/heads/main", edits);
  const s = start(t, f);
  s.state.prs = heads.map((head, i) => pull(String(11 + i), head));
  const started = traceGit(t);
  const merges = () => having(started(), "merge-tree");
  assert.deepEqual(summary(await s.compared()), ["11 12: shared.txt"]);
  // Each one with the base, then the 45 pairs.
  assert.equal(merges(), 10 + 45);
  const [{ at }] = (await s.compared()).list;
  assert.equal(merges(), 0);
  const [next] = f.commits(heads[1], [
    { "shared.txt": text({ 2: "task 1", 15: "task 1" }) },
  ]);
  s.state.prs[1] = pull("12", next);
  const known = (await s.show())!.list[0];
  assert.deepEqual([known.at, known.outdated], [at, true]);
  await s.idle();
  assert.deepEqual(summary(await s.compared()), [
    "11 12: shared.txt",
    "12 16: shared.txt",
  ]);
  assert.equal(merges(), 1 + 9);
  // Each pair is tried again on a new base, but the settings are read once.
  git(f.root, "commit", "-q", "--allow-empty", "-m", "Later");
  git(f.root, "update-ref", "refs/remotes/origin/main", "HEAD");
  started();
  await s.compared();
  const again = started();
  assert.equal(having(again, "merge-tree"), 10 + 45);
  assert.equal(having(again, "config"), 1);
});

test("An idle worktree where nothing changed starts two Git processes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = repository();
  f.commit("a", { "shared.txt": text({ 3: "a" }) });
  f.write("b", { "shared.txt": text({ 3: "b" }) });
  const s = start(t, f);
  s.state.agents = [agentIn(f, "a"), agentIn(f, "b")];
  const started = traceGit(t);
  assert.deepEqual(summary(await s.compared()), ["a b: shared.txt"]);
  started();
  t.mock.timers.tick(minute);
  await s.show();
  await s.idle();
  const all = started();
  assert.equal(having(all, "ls-files"), 2);
  assert.equal(having(all, "config"), 2);
  assert.equal(having(all, "rev-parse"), 0);
  // The owner moves the worktree of `a` to other work.
  git(f.tree("a"), "reset", "-q", "--hard", "main");
  assert.deepEqual(summary(await s.compared()), []);
});

test("A project that Git cannot read keeps its overlaps, and does not stop the others", async (t) => {
  const [f, other] = [repository(), repository()];
  const edits = ["one", "two"].map((n) => ({ "shared.txt": text({ 3: n }) }));
  const heads = f.commits("refs/heads/main", edits);
  const away = other.commits("refs/heads/main", edits);
  const s = start(t, f);
  const far = ["21", "22"].map((n, i) =>
    pull(n, away[i], {
      url: "https://github.com/example/other/pull/" + n,
      taskIds: ["example/other#" + n],
    }),
  );
  const near = [pull("11", heads[0]), pull("12", heads[1])];
  s.state.prs = [...far, ...near];
  // The one that fails comes first.
  s.state.more = {
    projects: [
      { ...project(other.root), id: "other", repository: "example/other" },
      project(f.root),
    ],
  };
  const both = ["21 22: shared.txt", "11 12: shared.txt"];
  assert.deepEqual(summary(await s.compared()), both);
  renameSync(other.root, other.root + "-moved");
  // Merged, so its overlap ends.
  s.state.prs = [...far, near[0]];
  assert.deepEqual(summary(await s.compared()), both.slice(0, 1));
  s.state.prs = [...far, ...near];
  assert.deepEqual(summary(await s.compared()), both);
});

test("The worktree of a running agent is read every five minutes, and once when it stops", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = repository();
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  const s = start(t, f);
  s.state.prs = [pull("a", head)];
  const agent = agentIn(f, "b", { status: "running" });
  s.state.agents = [agent];
  const conflict = { "shared.txt": text({ 3: "b" }) };
  const clean = { "shared.txt": text({ 28: "b" }) };
  f.write("b", clean);
  assert.deepEqual(summary(await s.compared()), []);
  f.write("b", conflict);
  agent.updatedAt = "2026-01-02T00:00:00Z";
  t.mock.timers.tick(4 * minute);
  assert.deepEqual(summary(await s.compared()), []);
  t.mock.timers.tick(minute);
  assert.deepEqual(summary(await s.compared()), ["a b: shared.txt"]);
  // A commit does not make it sooner, but the page says that the result is old.
  f.commit("b", clean);
  const working = await s.compared();
  assert.deepEqual(summary(working), ["a b: shared.txt"]);
  assert.equal(working.list[0].outdated, true);
  agent.status = "idle";
  assert.equal((await s.show())!.list[0].outdated, true);
  await s.idle();
  assert.deepEqual(summary(await s.compared()), []);
  // Nobody works there now, so a change of the owner is seen after a minute.
  f.write("b", conflict);
  assert.deepEqual(summary(await s.compared()), []);
  t.mock.timers.tick(minute);
  assert.deepEqual(summary(await s.compared()), ["a b: shared.txt"]);
});

test("The commit of GitHub is compared, or the worktree when it is newer", async (t) => {
  const f = repository();
  const main = git(f.root, "rev-parse", "main");
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  const [other] = f.commits(main, [
    { "shared.txt": text({ 3: "b", 20: "b", 28: "b" }) },
  ]);
  const s = start(t, f);
  const compare = async (github: string) => {
    s.state.prs = [pull("a", github), pull("12", other)];
    const { list } = await s.compared();
    const [overlap] = list;
    const side = overlap?.sides.find(({ item }) => item === url("a"));
    return [summary({ list })[0], side?.local];
  };
  assert.deepEqual(await compare(head), ["12 a: shared.txt", undefined]);
  // The worktree has a commit that GitHub does not have.
  assert.deepEqual(await compare(main), ["12 a: shared.txt", true]);
  // GitHub has one that the worktree does not have.
  git(f.tree("a"), "reset", "-q", "--hard", main);
  assert.deepEqual(await compare(head), ["12 a: shared.txt", undefined]);
  f.write("a", { "shared.txt": text({ 28: "a" }) });
  assert.deepEqual(await compare(main), ["12 a: shared.txt", true]);
  await compare(head);
  assert.deepEqual(reasons((await s.show())!), [
    "GitHub has newer commits of a, and its worktree has work that is not committed.",
  ]);
});

test("A commit of GitHub does not hide one that is not pushed", async (t) => {
  const f = repository();
  const elsewhere = repository();
  const main = git(f.root, "rev-parse", "main");
  // **Update branch** made a commit that is not on this Mac.
  const [far] = elsewhere.commits("refs/heads/main", [{ "far.txt": "far\n" }]);
  f.commit("a", { "shared.txt": text({ 3: "a" }) });
  const [other] = f.commits(main, [{ "shared.txt": text({ 3: "b" }) }]);
  const s = start(t, f, async (store, _root, commit) => {
    git(store, "--git-dir=" + store, "fetch", "-q", elsewhere.root, commit);
  });
  s.state.prs = [pull("a", far), pull("12", other)];
  assert.deepEqual(reasons(await s.compared()), [
    "GitHub has newer commits of a, and its worktree has commits that are not pushed.",
  ]);
  // Without its own commit, the worktree is only behind.
  git(f.tree("a"), "reset", "-q", "--hard", main);
  assert.deepEqual(await s.compared(), { list: [], leftOut: {} });
});

test("A branch in the main checkout is compared, for the last agent there", async (t) => {
  const f = repository();
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  writeFileSync(join(f.root, "shared.txt"), text({ 3: "main" }));
  const s = start(t, f);
  s.state.prs = [pull("a", head)];
  const here = { checkout: f.root, branch: "topic" };
  s.state.agents = [
    agentIn(f, "b", { ...here, updatedAt: "2026-01-02T00:00:00Z" }),
    // It worked on another branch before.
    agentIn(f, "c", here),
  ];
  // The default branch is not the work of a task.
  await s.show();
  await s.idle();
  assert.equal((await s.show())?.list.length ?? 0, 0);
  git(f.root, "switch", "-q", "-c", "topic");
  const { list } = await s.compared();
  assert.deepEqual(summary({ list }), ["a b: shared.txt"]);
  assert.deepEqual(list[0].sides[0].taskIds, [issue("b")]);
});

test("A commit that is not on this Mac is fetched, and a failure is said", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = repository();
  const elsewhere = repository();
  const [far] = elsewhere.commits("refs/heads/main", [
    { "shared.txt": text({ 3: "far" }) },
  ]);
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  const asked: string[] = [];
  let online = false;
  const s = start(t, f, async (store, root, commit) => {
    asked.push(commit);
    assert.equal(root, f.root);
    if (!online) throw Error("secret");
    git(store, "--git-dir=" + store, "fetch", "-q", elsewhere.root, commit);
  });
  s.state.prs = [pull("a", head), pull("12", far)];
  assert.deepEqual(reasons(await s.compared()), [
    "Ducky could not get the latest commit of 12 from GitHub.",
  ]);
  online = true;
  // It does not ask again at each refresh.
  await s.compared();
  assert.deepEqual(asked, [far]);
  t.mock.timers.tick(minute);
  await s.compared();
  assert.deepEqual(summary(await s.compared()), ["12 a: shared.txt"]);
  assert.deepEqual(asked, [far, far]);
  assert.throws(() => git(f.root, "cat-file", "-e", far));
});

test("An unfinished merge, or a base that is not here, is said", async (t) => {
  const f = repository();
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  f.commit("b", { "shared.txt": text({ 3: "b" }) });
  assert.throws(() => git(f.tree("b"), "merge", "a"));
  const s = start(t, f);
  s.state.prs = [pull("a", head)];
  // The third one changed nothing, so it has nothing to compare.
  s.state.agents = [agentIn(f, "b"), agentIn(f, "c")];
  assert.deepEqual(reasons(await s.compared()), [
    "The merge in the worktree of b is not finished.",
  ]);
  s.state.agents = [];
  s.state.prs = [
    pull("a", head, { baseRefName: "release" }),
    pull("b", head, { baseRefName: "release" }),
  ];
  assert.deepEqual(reasons(await s.compared()), [
    "Ducky could not find release, the base of a, on this Mac.",
  ]);
});

test("Work that will not meet is not compared", async (t) => {
  const f = repository();
  const heads = f.commits("refs/heads/main", [
    { "shared.txt": text({ 3: "one" }) },
    { "shared.txt": text({ 3: "two" }) },
  ]);
  f.write("a", { "shared.txt": text({ 3: "a" }) });
  const s = start(t, f);
  const compare = async (
    prs: typeof s.state.prs,
    agents: typeof s.state.agents = [],
    more: typeof s.state.more = {},
  ) => {
    Object.assign(s.state, { prs, agents, more });
    await s.show();
    await s.idle();
    return summary((await s.show()) ?? { list: [] });
  };
  const one = pull("11", heads[0]);
  const two = pull("12", heads[1]);
  const listed = ["11 12: shared.txt"];
  assert.deepEqual(await compare([one, two]), listed);
  assert.deepEqual(await compare([one, { ...two, baseRefName: "next" }]), []);
  assert.deepEqual(await compare([one, { ...two, mine: false }]), []);
  // Merged or closed.
  assert.deepEqual(await compare([one]), []);
  assert.deepEqual(await compare([one, two]), listed);
  const task = { id: issue("a"), title: "Task", url: "" };
  const shared = [one, two].map((pr) => ({ ...pr, taskIds: [task.id] }));
  assert.deepEqual(await compare(shared), []);
  // Both build on the same pull request, so they are in one stack.
  const below = pull("13", heads[0]);
  const onIt = [one, two].map((pr) => ({ ...pr, baseRefName: "13" }));
  assert.deepEqual(await compare([below, ...onIt]), []);

  const agent = agentIn(f, "a");
  const withAgent = ["11 a: shared.txt"];
  assert.deepEqual(await compare([one], [agent]), withAgent);
  const reviewer = {
    requestId: "r",
    projectId: "project",
    agentId: agent.id,
    profile: "reviewer",
  } as NonNullable<typeof s.state.more.assignments>[number];
  assert.deepEqual(
    await compare([one], [agent], { assignments: [reviewer] }),
    [],
  );
  assert.deepEqual(
    await compare([one], [{ ...agent, taskId: "example/other#1" }]),
    [],
  );
  // The lists do not have this issue.
  assert.deepEqual(
    await compare([one], [{ ...agent, taskId: "example/app#999" }]),
    withAgent,
  );
  s.state.over = [agent.id];
  assert.deepEqual(await compare([one], [agent]), []);
  s.state.over = [];
  assert.deepEqual(await compare([one], [agent]), withAgent);
  // Git still lists the worktree.
  rmSync(join(f.tree("a"), ".git"));
  assert.deepEqual(await compare([one], [agent]), []);
});

test("Only the twenty most recent tasks are compared", async (t) => {
  const f = repository();
  const edits = Array.from({ length: 22 }, (_, i) => ({
    "shared.txt": text({ [i + 1 < 21 ? 3 : 20]: "task " + i }),
  }));
  const heads = f.commits("refs/heads/main", edits);
  const s = start(t, f);
  s.state.prs = heads.map((head, i) =>
    pull(String(11 + i), head, {
      taskIds: ["example/app#" + (i + 1)],
      updatedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    }),
  );
  s.state.more = {
    tasks: heads.map((_, i) => ({
      id: "example/app#" + (i + 1),
      title: "Task",
      url: "",
    })),
  };
  const found = await s.compared();
  assert.deepEqual(found.leftOut, { project: 2 });
  const items = new Set(
    found.list.flatMap(({ sides }) => sides.map(({ item }) => item)),
  );
  assert.equal(items.size, 20);
  assert.ok(!items.has(url("11")) && !items.has(url("12")));
});

test("The page has its answer while a comparison runs", async (t) => {
  const f = repository();
  const heads = f.commits("refs/heads/main", [
    { "shared.txt": text({ 3: "one" }) },
    { "shared.txt": text({ 3: "two" }) },
  ]);
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const far = "f".repeat(40);
  const s = start(t, f, async () => {
    await gate;
    throw Error("secret");
  });
  s.state.prs = [pull("11", heads[0]), pull("12", heads[1])];
  await s.compared();
  s.state.prs[1] = pull("12", far);
  const known = await s.show();
  assert.deepEqual(summary(known!), ["11 12: shared.txt"]);
  // The comparison waits for the commit, and the page does not.
  const again = (await s.show())!.list[0];
  assert.deepEqual([again.outdated, again.result.kind], [true, "compared"]);
  open();
  await s.idle();
  assert.match(String(reasons((await s.show())!)), /latest commit of 12/);
});

test("A store lasts a day, or until macOS removes it, and none is left at the end", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = repository();
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  f.write("b", { "shared.txt": text({ 3: "b" }) });
  const s = start(t, f);
  const agent = agentIn(f, "b", { status: "running" });
  s.state.prs = [pull("a", head)];
  s.state.agents = [agent];
  const compare = async () => {
    assert.deepEqual(summary(await s.compared()), ["a b: shared.txt"]);
    const [store, ...others] = s.stores();
    assert.deepEqual(others, []);
    return store;
  };
  const first = await compare();
  rmSync(join(temporary, first), { recursive: true });
  const second = await compare();
  assert.notEqual(second, first);
  t.mock.timers.tick(25 * 60 * minute);
  assert.equal(await compare(), second);
  agent.status = "idle";
  assert.notEqual(await compare(), second);
  await s.close();
  assert.deepEqual(s.stores(), []);
});

test("A task that started early overlaps only with its own changes", async (t) => {
  const f = repository();
  const first = f.commit("a", { "shared.txt": text({ 3: "from a" }) });
  git(f.tree("b"), "reset", "-q", "--hard", first);
  f.commit("b", { "own.txt": "from b\n" });
  // The earlier task changes the line again, which the update of the other one solves.
  const last = f.commit("a", {
    ...{ "shared.txt": text({ 3: "later" }), "own.txt": "from a\n" },
  });
  f.commit("c", { "shared.txt": text({ 3: "from c" }) });
  const s = start(t, f);
  s.state.prs = [pull("a", last)];
  s.state.agents = [agentIn(f, "b"), agentIn(f, "c")];
  const from = [
    {
      ...{ id: crypto.randomUUID(), taskId: issue("a"), title: "Task" },
      commit: first,
    },
  ];
  const found = async () => summary(await s.compared()).sort();
  assert.deepEqual(await found(), [
    "a b: own.txt",
    "a c: shared.txt",
    "b c: shared.txt",
  ]);
  s.state.early.b = { start: first, depth: 1, from };
  assert.deepEqual(await found(), ["a c: shared.txt"]);
  // The order of the two changes nothing.
  s.state.early = {
    a: { start: first, depth: 1, from: [{ ...from[0], taskId: issue("b") }] },
  };
  assert.ok((await found()).every((pair) => !pair.startsWith("a b")));
  s.state.early = { b: { start: first, depth: 1, from } };
  // A third task that changes the same file as the task itself.
  f.commit("c", { "own.txt": "from c\n" });
  const both = ["a c: own.txt shared.txt", "b c: own.txt"];
  assert.deepEqual(await found(), both);
  // The branch has the merged code since, without the commit that it started from.
  git(f.tree("b"), "rebase", "-q", "--onto", "main", first);
  assert.deepEqual(await found(), both);
  // Git can remove that commit then.
  s.state.early.b = { start: "f".repeat(40), depth: 1, from };
  assert.deepEqual(await found(), both);
});

test("Two tasks that started from the same code can change it in two ways", async (t) => {
  const f = repository();
  const first = f.commit("a", { "new.txt": text({}) });
  const later = f.commit("a", { "other.txt": "from a\n" });
  const s = start(t, f);
  s.state.agents = [agentIn(f, "b"), agentIn(f, "c")];
  const early = (commit: string) => ({
    ...{ start: commit, depth: 1 },
    from: [
      { id: crypto.randomUUID(), taskId: issue("a"), title: "Task", commit },
    ],
  });
  const found = async () => summary(await s.compared());
  for (const [one, two] of [
    [first, first],
    [first, later],
    [later, first],
  ]) {
    git(f.tree("b"), "reset", "-q", "--hard", one);
    git(f.tree("c"), "reset", "-q", "--hard", two);
    s.state.early = { b: early(one), c: early(two) };
    f.commit("b", { "new.txt": text({ 3: "from b" }) });
    f.commit("c", { "new.txt": text({ 9: "from c" }) });
    assert.deepEqual(await found(), []);
    f.commit("c", { "new.txt": text({ 3: "from c" }) });
    assert.deepEqual(await found(), ["b c: new.txt"]);
  }
});

test("The page of a project has the overlaps", async (t) => {
  const f = fixture();
  const other = join(f.tree, "..", "other");
  memory.addWorktree(f.root, other, { create: "other" });
  writeFileSync(join(f.tree, "new.txt"), "topic\n");
  writeFileSync(join(other, "new.txt"), "other\n");
  f.pr.mine = true;
  for (const task of f.state.tasks)
    task.projects = [{ id: "7", name: "Input" }];
  f.paseo.workspaces.push({
    ...{ workspaceId: "other", name: "Other", project: "App", cwd: other },
  });
  f.paseo.agents.push(
    f.paseoAgent("author", {
      ...{ workspaceId: "other", cwd: other, labels: { asana: "43" } },
    }),
  );
  const s = await serve(t, f);
  let found: Overlaps | undefined;
  while (!found?.list.length) {
    await setTimeout(20);
    found = (await s.project()).overlaps;
  }
  const [{ at, ...only }] = found.list;
  assert.ok(at);
  assert.deepEqual(only, {
    projectId: s.projectId,
    sides: [
      { item: "author", taskIds: ["43"] },
      { item: f.pr.url, taskIds: ["42"], local: true },
    ],
    outdated: false,
    result: { kind: "compared", files: ["new.txt"], skipped: [] },
  });
  // Pushed and read, so nothing is left to do for the agent. Its branch still has no
  // pull request.
  memory.add(other);
  memory.commit(other);
  memory.setRef(other, "refs/remotes/origin/other", "HEAD");
  const settled = async () => {
    const [{ agents }, { overlaps }] = [
      await s.get("snapshot"),
      await s.project(),
    ];
    return [agents[0].progress, overlaps!.list.length];
  };
  assert.deepEqual(await settled(), [{ kind: "finished" }, 1]);
  // It had one, which was closed before the owner asked the agent something else.
  f.state.outcomes = [
    {
      ...{ number: 27, title: "Other", state: "CLOSED" },
      url: "https://github.com/example/app/pull/27",
      closedAt: "2025-12-01T00:00:00Z",
      isCrossRepository: false,
    },
  ];
  assert.deepEqual(await settled(), [{ kind: "finished" }, 0]);
  f.state.outcomes = [];
  // It is compared again in the background.
  while (!(await settled())[1]) await setTimeout(20);
  f.state.completed = ["43"];
  assert.deepEqual(await settled(), [{ kind: "finished" }, 0]);
});
