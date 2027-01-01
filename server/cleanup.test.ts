import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type Assignment } from "../shared/schema/launch.ts";
import {
  old,
  real,
  inMemory,
  pull,
  fixture,
  type Fixture,
  serve,
  hoursAgo,
  used,
  visit,
  confirm,
  kept,
  addSubmodule,
  owned,
} from "./cleanup.fixture.ts";

test("Each worktree is in the group that tells what would be lost", async (t) => {
  const f = fixture();
  const files = f.add("files");
  f.write(files, "new one");
  f.write(files, " spaced ");
  mkdirSync(join(files, "folder"));
  f.write(files, "folder/a");
  f.write(files, "folder/b");
  f.write(files, "ignored");
  rmSync(join(files, "readme"));
  const commits = f.add("commits", 3);
  const partly = f.add("partly", 1);
  f.push("partly");
  f.commit(partly);
  f.commit(partly);
  const waiting = f.add("waiting", 1);
  f.push("waiting");
  f.github.prs.set("waiting", [pull(f.head(waiting))]);
  const pushed = f.add("pushed", 1);
  f.push("pushed");
  f.write(pushed, "ignored");
  const merged = f.add("merged");
  const gone = f.add("gone", 1);
  rmSync(gone, { recursive: true });
  const recent = f.add("recent");
  f.write(recent, "now", new Date());
  const busy = f.add("busy");
  f.paseo.agents.push(f.agent("one", busy, { status: "running" }));
  const talked = f.add("talked");
  f.paseo.agents.push(
    f.agent("two", talked, { updatedAt: new Date().toISOString() }),
  );
  const { list } = await serve(t, f);
  const { worktrees, errors } = await list();
  assert.deepEqual(errors, []);
  const rows = new Map(worktrees.map((w) => [w.id, w]));
  const facts = (path: string) => {
    const { group, removable, files, commits } = rows.get(path)!;
    return [group, removable, files, commits];
  };
  assert.deepEqual(facts(files), ["risk", false, 5, 0]);
  assert.deepEqual(facts(commits), ["risk", false, 0, 3]);
  assert.deepEqual(facts(partly), ["risk", false, 0, 2]);
  assert.deepEqual(facts(waiting), ["waiting", false, 0, 0]);
  assert.equal(rows.get(waiting)?.pr?.number, 7);
  assert.deepEqual(facts(pushed), ["safe", true, 0, 0]);
  assert.deepEqual(facts(merged), ["safe", true, 0, 0]);
  assert.deepEqual(facts(gone), ["missing", true, undefined, 1]);
  assert.deepEqual(facts(recent), ["active", false, 1, 0]);
  assert.deepEqual(facts(busy), ["active", false, 0, 0]);
  assert.deepEqual(
    rows.get(busy)?.agents.map((a) => a.id),
    ["one"],
  );
  assert.deepEqual(facts(talked), ["active", false, 0, 0]);
  assert.deepEqual(facts(f.root), ["active", false, 0, 0]);
  assert.equal(worktrees.length, 11);
});

test("Only a merged pull request at the same commit proves the work is on GitHub", async (t) => {
  const f = fixture();
  const path = f.add("topic", 2);
  const head = f.head(path);
  f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");

  f.commit(path);
  const next = f.head(path);
  f.github.heads.set(next, [pull(head, { state: "MERGED" })]);
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["risk", 3]);

  f.github.heads.set(next, [pull(next, { state: "CLOSED" })]);
  assert.equal((await find(path)).group, "risk");
});

test("The last fetch is no proof when GitHub does not have the branch any more", async (t) => {
  const f = fixture();
  const path = f.add("topic", 2);
  f.push("topic");
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
  f.github.branches.delete("topic");
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["risk", 2]);
});

test("A branch that moved on GitHub is proof only while it contains the commit", async (t) => {
  const f = fixture();
  const path = f.add("topic", 1);
  const other = f.add("other", 1);
  f.push("topic");
  const head = f.head(path);
  f.github.heads.set(head, []);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "safe");
  // Someone added a commit.
  const next = f.git(path, "commit-tree", "HEAD^{tree}", "-p", head, "-m", "+");
  f.github.branches.set("topic", next);
  assert.equal((await find(path)).group, "safe");
  // Someone forced another history.
  f.github.branches.set("topic", f.head(other));
  const forced = await find(path);
  assert.deepEqual([forced.group, forced.commits], ["risk", 1]);
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A pull request of the branch that a local one follows counts, also with another name", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  f.github.prs.set("renamed", [pull("a".repeat(40))]);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
  // As in a clone. Without it, Git does not know what a branch follows.
  const refs = "+refs/heads/*:refs/remotes/origin/*";
  f.git(path, "config", "remote.origin.fetch", refs);
  f.git(path, "config", "branch.topic.remote", "origin");
  f.git(path, "config", "branch.topic.merge", "refs/heads/renamed");
  const row = await find(path);
  assert.deepEqual([row.group, row.removable], ["waiting", false]);
  assert.equal(row.pr?.number, 7);
});

const doubts: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  [
    "GitHub is down",
    /^GitHub answered with an error/,
    (f) => (f.github.down = true),
  ],
  ["Paseo is down", /check Paseo/, (f) => (f.paseo.down = true)],
  ["Orca is down", /check Orca/, (f) => (f.orca.down = true)],
  [
    "it is locked",
    /git worktree unlock/,
    (f, path) => f.git(f.root, "worktree", "lock", path),
  ],
  [
    "the project has no GitHub origin",
    /no GitHub origin/,
    (f) =>
      f.git(f.root, "config", "remote.origin.url", "https://example.com/app"),
  ],
  [
    "its .git file is gone",
    /\.git file is gone/,
    (_, path) => rmSync(join(path, ".git")),
  ],
  ...["--skip-worktree", "--assume-unchanged"].map(
    (mark): (typeof doubts)[number] => [
      "a changed file is marked " + mark,
      /ignores changes/,
      (f, path) => {
        f.git(path, "update-index", mark, "readme");
        writeFileSync(join(path, "readme"), "changed");
      },
    ],
  ),
  [
    "a rebase is not finished",
    /rebase/,
    (f, path) =>
      mkdirSync(join(f.git(path, "rev-parse", "--git-dir"), "rebase-merge")),
  ],
  [
    "a merge is not finished",
    /merge is not finished/,
    (f, path) =>
      writeFileSync(
        join(f.git(path, "rev-parse", "--git-dir"), "MERGE_HEAD"),
        f.head(path) + "\n",
      ),
  ],
  [
    "a folder cannot be read",
    /could not read everything/,
    (f, path) => {
      mkdirSync(join(path, "closed"));
      f.write(path, "closed/work");
      chmodSync(join(path, "closed"), 0o300);
    },
  ],
  [
    "another repository is inside it",
    /repository is inside it/,
    (f, path) => {
      const inner = join(path, "inner");
      mkdirSync(inner);
      f.git(inner, "init", "-q", "-b", "main");
      f.commit(inner);
      f.git(path, "-c", "advice.addEmbeddedRepo=false", "add", "inner");
      f.commit(path);
      f.push("topic");
    },
  ],
  [
    "a clone replaced its folder",
    /Another repository is in its folder/,
    (f, path) => {
      rmSync(path, { recursive: true });
      f.git(f.tmp, "clone", "-q", f.root, path);
    },
  ],
  [
    "its disk is not connected",
    /disk/,
    (f, path) =>
      writeFileSync(
        join(f.git(path, "rev-parse", "--git-dir"), "gitdir"),
        "/Volumes/ducky-test-absent/topic/.git\n",
      ),
  ],
];

test("A worktree without any of these doubts is safe", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
});

for (const [name, note, prepare] of doubts)
  test(`A worktree is unknown and stays when ${name}`, async (t) => {
    // Orca shows it with the real Git, and so does a removal while Paseo stops.
    const f = fixture(name === "Paseo is down" ? inMemory : real);
    const path = f.add("topic");
    const { list, remove } = await serve(t, f);
    prepare(f, path);
    const row = (await list()).worktrees.find((w) => w.branch === "topic");
    assert.ok(row);
    assert.deepEqual([row.group, row.removable], ["unknown", false]);
    assert.match(row.note ?? "", note);
    // What is wrong, then what the owner can do.
    assert.match(row.note ?? "", /\. .+\.$/);
    assert.doesNotMatch(JSON.stringify(row), /secret/);
    const { state, reason } = await remove(confirm(row));
    assert.equal(state, "stayed");
    assert.match(reason ?? "", note);
    assert.ok(existsSync(path));
    assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
  });

test("A broken worktree inside the main checkout is not read as the main checkout", async (t) => {
  const f = fixture();
  const path = f.add("topic", 0, join(f.root, "ignored"));
  f.write(path, "new");
  rmSync(join(path, ".git"));
  // Git would answer there for the repository around it.
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.deepEqual([row.group, row.files], ["unknown", undefined]);
  assert.equal((await remove(confirm(row))).state, "stayed");
  assert.ok(existsSync(join(path, "new")));
});

test("A project whose worktrees cannot be listed is an error, not an empty list", async (t) => {
  const f = fixture();
  const { list } = await serve(t, f);
  f.paseo.down = f.orca.down = true;
  assert.deepEqual(await list(), {
    worktrees: [],
    errors: [
      {
        project: "app",
        reason:
          "Ducky could not check Paseo and Orca. Paseo answered with an error. Check the local Paseo daemon and CLI. Orca answered with an error. Check the local Orca app and CLI.",
      },
    ],
  });
  f.paseo.down = f.orca.down = false;
  rmSync(join(f.root, ".git"), { recursive: true });
  const { worktrees, errors } = await list();
  assert.deepEqual([worktrees.length, errors.length], [0, 1]);
});

test("Ducky never removes a checkout that something else needs", async (t) => {
  const f = fixture();
  const linked = f.add("linked");
  const outer = f.add("outer");
  const inner = f.add("inner", 0, join(outer, "ignored"));
  f.paseo.workspaces.push({
    workspaceId: "linked",
    name: "Linked",
    project: "App",
    cwd: linked,
  });
  const { post, find, findAll, remove, removeAll } = await serve(t, f);
  const bound = await post("projects", {
    sourceId: f.root,
    workspaceId: linked,
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  assert.equal(bound.status, 200);
  const notes = [/main checkout/, /project in Ducky/, /inside it/];
  const [free, ...rows] = await findAll(inner, f.root, linked, outer);
  assert.equal(free.group, "safe");
  const results = await removeAll(rows.map(confirm));
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    assert.deepEqual([row.group, row.removable], ["kept", false], path);
    const { state, reason } = results[i];
    assert.equal(state, "stayed");
    assert.match(reason ?? "", notes[i]);
    await kept(f, path);
  }

  rmSync(linked, { recursive: true });
  const row = await find(linked);
  assert.deepEqual([row.group, row.removable], ["missing", false]);
  assert.match(row.note ?? "", /project in Ducky.*Restore its folder/);
  assert.equal((await remove(confirm(row))).state, "stayed");
});

test("An agent in a tool that no project uses keeps its worktree", async (t) => {
  const f = fixture(inMemory);
  const topic = f.add("topic");
  const { post, find, removeAll } = await serve(t, f);
  const bound = await post("projects", {
    ...{ sourceId: f.root, workspaceId: f.root, orchestrators: ["orca"] },
    tasks: { tracker: "github" },
  });
  assert.equal(bound.status, 200);
  const free = await find(topic);
  assert.equal(free.group, "safe");
  // The owner starts it in Paseo, not from Ducky.
  f.paseo.agents.push(f.agent("one", topic, { status: "running" }));
  const [{ state }] = await removeAll([confirm(free)]);
  assert.equal(state, "stayed");
  await kept(f, topic);
  assert.equal((await find(topic)).group, "active");
});

test("Submodules keep a worktree, unless Paseo removes it", async (t) => {
  const f = fixture();
  const path = addSubmodule(f);
  const { find } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "kept");
  assert.match(row.note ?? "", /submodules/);
  f.paseo.own.push(path);
  assert.equal((await find(path)).group, "safe");

  // A commit on a branch of the submodule that is not checked out.
  const module = join(path, "library");
  f.git(module, "checkout", "-q", "-b", "side");
  f.commit(module);
  f.git(module, "checkout", "-q", "main");
  const { group, files, commits } = await find(path);
  assert.deepEqual([group, files, commits], ["risk", 0, 1]);
});

test("A submodule at a release that only a tag has is not at risk", async (t) => {
  const f = fixture();
  const path = addSubmodule(f, true);
  f.git(join(path, "library"), "checkout", "-q", "v1");
  f.git(path, "add", "library");
  f.commit(path);
  f.push("topic");
  f.paseo.own.push(path);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["safe", 0]);
  // Git forgets the entry of a missing folder, even with submodules.
  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.removable], ["missing", true]);
  assert.equal((await remove(confirm(missing))).state, "removed");
});

test("Commits that are only in the history of the worktree are at risk", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const amended = f.add("amended", 1);
  f.git(amended, "commit", "-q", "--amend", "--allow-empty", "-m", "Again");
  f.push("amended");
  const { find, remove } = await serve(t, f);
  // The history of the branch keeps the first version.
  assert.equal((await find(amended)).group, "safe");
  f.git(path, "checkout", "-q", "--detach");
  f.commit(path);
  f.commit(path);
  f.git(path, "checkout", "-q", "topic");
  const row = await find(path);
  assert.deepEqual([row.group, row.files, row.commits], ["risk", 0, 2]);
  assert.match(row.note ?? "", /git reflog/);
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);

  // A push cannot save them, so a recent worktree says it too.
  const updatedAt = new Date().toISOString();
  f.paseo.agents.push(f.agent("late", path, { updatedAt }));
  const recent = await find(path);
  assert.deepEqual([recent.group, recent.commits], ["active", 2]);
  assert.match(recent.note ?? "", /last seven days\..*git reflog/);
  f.paseo.agents.pop();

  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.removable], ["missing", false]);
  assert.match(missing.note ?? "", /only in its history.*restore its folder/);
  assert.equal((await remove(confirm(missing))).state, "stayed");
});

test("A missing folder keeps its entry while Git holds other work for it", async (t) => {
  const f = fixture();
  const staged = f.add("staged");
  f.write(staged, "new");
  f.git(staged, "add", "new");
  const merging = f.add("merging");
  const dir = f.git(merging, "rev-parse", "--git-dir");
  writeFileSync(join(dir, "MERGE_AUTOSTASH"), f.head(merging) + "\n");
  const clean = f.add("clean");
  for (const path of [staged, merging, clean])
    rmSync(path, { recursive: true });
  const { findAll, remove, removeAll } = await serve(t, f);
  const [free, ...rows] = await findAll(clean, staged, merging);
  const results = await removeAll(rows.map(confirm));
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    const note = [/staged changes/, /merge is not finished/][i];
    assert.deepEqual([row.group, row.removable], ["missing", false]);
    assert.match(row.note ?? "", note);
    assert.equal(results[i].state, "stayed");
    assert.ok(f.git(f.root, "worktree", "list").includes(path));
  }
  // Its branch stays, so GitHub has nothing to confirm.
  f.github.down = true;
  assert.equal((await remove(confirm(free))).state, "removed");
});

test("Without a branch, GitHub confirms its default branch", async (t) => {
  const f = fixture();
  const path = join(f.tmp, "detached");
  f.git(f.root, "worktree", "add", "-q", "--detach", path);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "safe");
  const head = f.git(f.root, "commit-tree", "HEAD^{tree}", "-m", "Rewritten");
  f.github.branches.set("main", head);
  f.github.heads.set(row.head, []);
  assert.equal((await find(path)).group, "risk");
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A worktree of another project keeps the one around it", async (t) => {
  const f = fixture();
  const other = join(f.tmp, "other");
  mkdirSync(other);
  f.git(other, "init", "-q", "-b", "main");
  f.commit(other);
  const outer = f.add("outer");
  const inner = join(outer, "ignored", "inner");
  f.git(other, "worktree", "add", "-q", "-b", "inner", inner);
  f.write(inner, "new");
  f.paseo.projects.push({
    projectId: "other",
    name: "Other",
    kind: "git",
    path: other,
  });
  f.paseo.workspaces.push({
    workspaceId: "other",
    name: "Other",
    project: "Other",
    cwd: other,
  });
  // Only the first project is enabled.
  const { find, remove } = await serve(t, f);
  const row = await find(outer);
  assert.equal(row.group, "kept");
  assert.match(row.note ?? "", /inside it/);

  const config = join(other, ".git", "config");
  const saved = readFileSync(config, "utf8");
  writeFileSync(config, saved + "[broken\n");
  const unlisted = await find(outer);
  assert.equal(unlisted.group, "unknown");
  assert.match(unlisted.note ?? "", /could not list/);
  assert.equal((await remove(confirm(row))).state, "stayed");
  assert.ok(existsSync(join(inner, "new")));
  await kept(f, outer);
});

test("A missing folder is cleaned only when its commits stay somewhere", async (t) => {
  const f = fixture();
  const branch = f.add("topic", 1);
  const lost = join(f.tmp, "lost");
  f.git(f.root, "worktree", "add", "-q", "--detach", lost);
  f.commit(lost);
  const head = f.head(lost);
  const locked = f.add("locked");
  f.git(f.root, "worktree", "lock", locked);
  for (const path of [branch, lost, locked]) rmSync(path, { recursive: true });
  // Git removes this entry, whoever made the folder.
  f.paseo.own.push(branch);
  const { find, findAll, remove, removeAll } = await serve(t, f);

  const [row, ...others] = await findAll(branch, lost, locked);
  assert.deepEqual([row.group, row.removable], ["missing", true]);
  assert.deepEqual(await remove(confirm(row)), {
    worktree: confirm(row),
    state: "removed",
  });
  assert.deepEqual(f.paseo.writes, []);
  assert.equal(f.git(f.root, "rev-parse", "topic"), row.head);

  for (const row of others)
    assert.deepEqual([row.group, row.removable], ["missing", false]);
  for (const { state } of await removeAll(others.map(confirm)))
    assert.equal(state, "stayed");
  assert.equal(
    f.git(f.root, "worktree", "list", "--porcelain").match(/^worktree /gm)
      ?.length,
    3,
  );

  f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
  assert.equal((await remove(confirm(await find(lost)))).state, "removed");
});

test("A finished task or pull request makes its worktrees safe at once", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open").set("3", undefined);
  f.pulls.set("merged", "MERGED").set("closed", "CLOSED").set(5, "MERGED");
  f.pulls.set(6, "OPEN").set("several", "MERGED");
  f.pulls.set("named", "MERGED").set("later", "MERGED");
  f.details.set("named", { taskIds: ["1", "2"] });
  // The branch went on after this merge.
  const before = new Date(old.getTime() - 86_400_000).toISOString();
  f.details.set("later", { closedAt: before });
  const expected: [string, Partial<Assignment>[], unknown[]][] = [
    ["complete", [{ taskId: "1" }], ["safe", "task-complete", ["1"]]],
    ["merged", [{ taskId: "2" }], ["safe", "pr-merged", ["2"]]],
    ["closed", [], ["safe", "pr-closed", []]],
    // Only its pull request names the tasks.
    ["named", [], ["safe", "pr-merged", ["1", "2"]]],
    ["later", [{ taskId: "2" }], ["active", undefined, ["2"]]],
    // It shares the task of the author through the pull request.
    ["reviewer", [{ prNumber: 5 }], ["safe", "pr-merged", ["1"]]],
    ["fixer", [{ prNumber: 5, taskId: "1" }], ["safe", "task-complete", ["1"]]],
    ["open", [{ taskId: "2" }], ["active", undefined, ["2"]]],
    // The pull request of one task says nothing about the other.
    [
      "several",
      [{ taskId: "1" }, { taskId: "2" }],
      ["active", undefined, ["1", "2"]],
    ],
    ["both", [{ taskId: "1", prNumber: 6 }], ["active", undefined, ["1"]]],
    ["unknown", [], ["active", undefined, []]],
    ["hidden", [{ taskId: "3" }], ["active", undefined, ["3"]]],
    ["unread", [{ taskId: "4" }], ["active", undefined, ["4"]]],
    ["failed", [{ taskId: "1", status: "failed" }], ["active", undefined, []]],
  ];
  const paths = expected.map(([name, launches]) => {
    const path = f.add(name);
    for (const launch of launches) f.launched(path, launch);
    return path;
  });
  const { findAll } = await f.start();
  const rows = await findAll(...paths);
  for (const [i, [name, , wanted]] of expected.entries()) {
    const { group, reason, taskIds } = rows[i];
    assert.deepEqual([group, reason, taskIds?.sort()], wanted, name);
  }
});

test("A finished task does not hide work that would be lost", async (t) => {
  const f = owned(t, real);
  f.tasks.set("1", "complete");
  const files = f.add("files");
  f.write(files, "new", new Date());
  const commits = f.add("commits", 2);
  const busy = f.add("busy");
  f.paseo.agents.push(f.agent("one", busy, { status: "waiting" }));
  const reviewed = f.add("reviewed", 1);
  f.push("reviewed");
  f.github.prs.set("reviewed", [pull(f.head(reviewed))]);
  const paths = [files, commits, busy, reviewed];
  for (const path of paths) f.launched(path, { taskId: "1" });
  const { findAll, removeAll } = await f.start();
  const rows = await findAll(...paths);
  assert.deepEqual(
    rows.map((w) => [w.group, w.removable]),
    [
      ["risk", false],
      ["risk", false],
      ["active", false],
      ["waiting", false],
    ],
  );
  for (const { state } of await removeAll(rows.map(confirm)))
    assert.equal(state, "stayed");
  await kept(f, files);
});

test("After a week, an open or unread task still keeps its worktree", async (t) => {
  const f = owned(t);
  f.tasks.set("2", "open").set("3", undefined);
  f.pulls.set(6, "OPEN");
  f.failing.add("offline");
  const expected: [string, Partial<Assignment>, RegExp | undefined][] = [
    ["open", { taskId: "2" }, /task is not complete/],
    ["unread", { taskId: "4" }, /could not check if its task.*refresh/],
    ["reviewer", { prNumber: 6 }, /pull request is still open/],
    ["offline", {}, /could not check if its pull request.*refresh/],
    // This account cannot see it, so it may be open.
    ["hidden", { taskId: "3" }, /could not check if its task.*refresh/],
    ["free", {}, undefined],
  ];
  // No agent, and all commits are a month old.
  const paths = expected.map(([name, launch]) => {
    const path = join(f.tmp, name);
    f.on.addWorktree(f.root, path, { create: name });
    if (Object.keys(launch).length) f.launched(path, launch);
    return path;
  });
  const { findAll } = await f.start();
  const rows = await findAll(...paths);
  assert.deepEqual(
    rows.map((w) => w.group),
    ["waiting", "unknown", "waiting", "unknown", "unknown", "safe"],
  );
  assert.equal(rows[5].reason, "inactive");
  for (const [i, [name, , note]] of expected.entries())
    if (note) assert.match(rows[i].note ?? "", note, name);
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
});

test("A worktree with nothing to lose is recent from an hour to a week after its last use", async (t) => {
  const f = owned(t);
  const day = 24;
  const expected: [string, number, unknown[]][] = [
    ["now", 0.9, ["active", false, undefined]],
    ["earlier", 1.1, ["recent", true, undefined]],
    ["days", 6.9 * day, ["recent", true, undefined]],
    ["week", 7.1 * day, ["safe", true, "inactive"]],
  ];
  const paths = expected.map(([name, hours]) => used(f, name, hours));
  // An agent counts as much as a commit.
  for (const [name, hours, wanted] of expected.slice(0, 2)) {
    const path = used(f, "visited-" + name, 30 * day);
    visit(f, path, hours);
    expected.push(["visited-" + name, hours, wanted]);
    paths.push(path);
  }
  const rows = await (await f.start()).findAll(...paths);
  for (const [i, [name, hours, wanted]] of expected.entries()) {
    const { group, removable, reason, note, activeAt } = rows[i];
    assert.deepEqual([group, removable, reason], wanted, name);
    assert.equal(note, undefined, name);
    const late = Date.parse(activeAt!) - hoursAgo(hours).getTime();
    assert.ok(Math.abs(late) < 60_000, name);
  }
});

test("The release of a long-lived branch does not finish its worktree", async (t) => {
  const f = owned(t);
  f.pulls.set("develop", "MERGED");
  const path = f.add("develop");
  const row = await (await f.start()).find(path);
  assert.deepEqual([row.group, row.reason], ["active", undefined]);
});
