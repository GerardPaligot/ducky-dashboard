import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { git, repository, text } from "./overlaps.fixture.ts";
import { fetchCommit, openTrials } from "./trials.ts";

async function open(t: TestContext, root: string, fetch = fetchCommit) {
  const trials = await openTrials(root, fetch, new AbortController().signal);
  t.after(trials.remove);
  return trials;
}

test("A change of the same size, made in the same second as the commit, is read", async (t) => {
  const f = repository();
  const trials = await open(t, f.root);
  const head = f.commit("a", { "shared.txt": text({ 3: "a" }) });
  f.write("a", { "shared.txt": text({ 3: "b" }) });
  // A copy of the index that is newer than the change could hide it.
  await setTimeout(1100);
  const changed = await trials.read(f.tree("a"));
  assert.notEqual(changed.commit, head);
  // Nothing changed since, so it is not read again.
  assert.equal(await trials.read(f.tree("a"), changed), changed);
  f.write("a", { "shared.txt": text({ 3: "a" }) });
  assert.equal((await trials.read(f.tree("a"), changed)).commit, head);
});

test("A file that is a folder on the other side has its own name", async (t) => {
  const f = repository();
  const trials = await open(t, f.root);
  f.write("a", { "gone.txt": "changed\n" });
  rmSync(join(f.tree("b"), "gone.txt"));
  mkdirSync(join(f.tree("b"), "gone.txt"));
  f.write("b", { "gone.txt/inner.txt": "inner\n" });
  const [a, b] = await Promise.all(
    ["a", "b"].map((n) => trials.read(f.tree(n))),
  );
  const found = await trials.compare(git(f.root, "rev-parse", "main"), a, b);
  assert.deepEqual(found?.files, ["gone.txt"]);
});

test("Another repository inside a worktree is not its work", async (t) => {
  const f = repository();
  const trials = await open(t, f.root);
  const inner = join(f.tree("a"), "inner");
  mkdirSync(inner);
  git(inner, "init", "-q");
  writeFileSync(join(inner, "file.txt"), "inner\n");
  const { commit, head } = await trials.read(f.tree("a"));
  assert.equal(commit, head);
});

test("A commit of origin goes to the store only", async (t) => {
  const f = repository();
  const origin = repository();
  const [far] = origin.commits("refs/heads/main", [{ "far.txt": "far\n" }]);
  git(f.root, "remote", "add", "origin", origin.root);
  const trials = await open(t, f.root);
  assert.equal(await trials.isLocal(far), false);
  assert.equal(await trials.obtain(far), true);
  assert.equal(await trials.isLocal(far), false);
  assert.equal(await trials.obtain("--upload-pack=touch"), false);
  rmSync(origin.root, { recursive: true });
  assert.equal(await trials.obtain("f".repeat(40)), false);
});
