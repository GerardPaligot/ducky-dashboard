import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test, type TestContext } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { realGit } from "./git.ts";
import { digest, git, repository, text } from "./overlaps.fixture.ts";
import { openTrials } from "./trials.ts";

async function open(t: TestContext, root: string) {
  const trials = await openTrials(
    { disk: diskHere, git: realGit },
    root,
    new AbortController().signal,
  );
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

test("A fetch uses the settings of the checkout, without its hooks", async (t) => {
  const f = repository();
  const origin = repository();
  const [far] = origin.commits("refs/heads/main", [{ "far.txt": "far\n" }]);
  const ran = folder("ran");
  const ssh = join(ran, "ssh");
  writeFileSync(ssh, '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n');
  chmodSync(ssh, 0o755);
  git(f.root, "config", "core.sshCommand", ssh);
  git(f.root, "config", "ssh.variant", "simple");
  git(f.root, "remote", "add", "origin", "host.invalid:" + origin.root);
  const hook = `touch ${join(ran, "hook")} #`;
  git(f.root, "config", "hook.planted.command", hook);
  git(f.root, "config", "hook.planted.event", "reference-transaction");
  const before = digest(f.root);
  const trials = await open(t, f.root);
  assert.equal(await trials.obtain(far), true);
  assert.equal(await trials.isLocal(far), false);
  assert.deepEqual(digest(f.root), before);
  assert.deepEqual(readdirSync(ran), ["ssh"]);
});

test("A file with a filter is only work when it changed", async (t) => {
  const f = repository();
  // The content in Git is not the content in the worktree, as with Git LFS.
  git(f.root, "config", "filter.planted.clean", "tr A-Z a-z");
  git(f.root, "config", "filter.planted.smudge", "tr a-z A-Z");
  const fresh = f.tree("fresh");
  git(f.root, "worktree", "add", "-q", "-b", "fresh", fresh);
  const asset = join(fresh, "asset.bin");
  assert.equal(readFileSync(asset, "utf8"), "ASSET\n");
  const trials = await open(t, f.root);
  f.write("fresh", { "shared.txt": text({ 3: "fresh" }) });
  const { commit, head, unread } = await trials.read(fresh);
  assert.deepEqual(unread, []);
  assert.notEqual(commit, head);
  // Without the other change, nothing is left.
  git(fresh, "checkout", "-q", "shared.txt");
  assert.equal((await trials.read(fresh)).commit, head);
  // The same size, in the same second.
  writeFileSync(asset, "OTHER\n");
  assert.deepEqual((await trials.read(fresh)).unread, ["asset.bin"]);
  // Git ran the filter for this one, so its content is known.
  git(fresh, "add", "asset.bin");
  assert.deepEqual((await trials.read(fresh)).unread, []);
  writeFileSync(join(fresh, "new.bin"), "NEW\n");
  git(fresh, "add", "-N", "new.bin");
  assert.deepEqual((await trials.read(fresh)).unread, ["new.bin"]);
});
