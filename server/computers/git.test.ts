import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { isFolder, pathOf, placeOn } from "../../shared/places.ts";
import { outcome, plain } from "../git-both.fixture.ts";
import { calls } from "../git-calls.fixture.ts";
import { createGit, realGit, type Git } from "../git.ts";
import { realAuthor, run } from "../real-git.fixture.ts";
import { openTrials } from "../trials.ts";
import { isAway } from "./away.ts";
import { diskHere } from "./disk.ts";
import { diskOf, diskOver } from "./disk-there.ts";
import { gitOf } from "./git.ts";
import { computer, linked } from "./helper.fixture.ts";

// The same commits on both sides, whose IDs come from their dates.
const date = "@1700000000 +0000";
Object.assign(process.env, {
  ...{ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
});

function repository() {
  const at = realpathSync(folder("far-git"));
  const [origin, root] = [join(at, "origin"), join(at, "app")];
  realAuthor.init(origin);
  writeFileSync(join(origin, "one.txt"), "one\ntwo\n");
  realAuthor.add(origin);
  realAuthor.commit(origin);
  realAuthor.init(root, origin);
  run(root, "fetch", "-q");
  run(root, "reset", "-q", "--hard", "origin/main");
  run(root, "worktree", "add", "-q", "-b", "topic", root + "-tree");
  writeFileSync(join(root, "new é.txt"), "new\n");
  writeFileSync(join(root, "one.txt"), "one\n2\n");
  return { at, root, head: realAuthor.id(root) };
}

test("Every question to Git has the same answer on another computer", async (t) => {
  const { link } = await linked(t);
  const far = createGit(link.run, link.disk);
  const git = gitOf(realGit, () => far);
  const here = repository();
  const there = repository();
  assert.equal(here.head, there.head);
  const shown = (value: unknown, at: string) =>
    JSON.stringify(plain(value)).replaceAll(at, "AT");
  // In their order, because some of them change the repository.
  for (const [name, call] of Object.entries(calls)) {
    const near = await outcome(() => call(git, here.root, here.head));
    const root = placeOn(computer, there.root);
    const other = await outcome(() => call(git, root, there.head));
    assert.equal(
      shown(other, there.at).replaceAll(computer + ":", ""),
      shown(near, here.at),
      name,
    );
  }
});

test("The folders in an answer say which computer they are on", async (t) => {
  const { link } = await linked(t);
  const far = createGit(link.run, link.disk);
  const git = gitOf(realGit, () => far);
  const { root } = repository();
  const place = placeOn(computer, root);
  const checkout = await git.checkoutOf(place);
  const top = await git.placeOf(place);
  const folders = [
    ...[await git.sharedFolder(place), await git.sharedFolderOf(place)],
    ...[await git.topFolder(place), await git.excludeFile(place)],
    ...[checkout.top, checkout.folder, checkout.shared, top.top, top.folder],
    ...(await git.worktrees(place)).keys(),
  ];
  assert.equal(folders.length, 11);
  for (const found of folders) {
    assert.ok(isFolder(found) && found.startsWith(computer + ":"), found);
    assert.ok(pathOf(found).startsWith(root), found);
  }
});

test("A question is about one computer, and one that is off does not answer", async () => {
  const other = "computer-00000000:/b";
  const place = placeOn(computer, "/a");
  const git = gitOf({ ...realGit, head: async () => "here" } as Git, () => {
    throw Error("No question may arrive.");
  });
  assert.equal(await git.head("/a"), "here");
  await assert.rejects(git.removeWorktree(place, other), /one computer/);
  await assert.rejects(git.removeWorktree("/a", place), /one computer/);
  const { signal } = new AbortController();
  assert.throws(
    () => git.openStore(place, "/store", signal).create(),
    /arrive/,
  );
  assert.throws(() => git.openStore("/a", place, signal), /one computer/);
  const off = gitOf(realGit, () => undefined);
  await assert.rejects(off.head(place), isAway);
});

test("What another computer says never leads to a file of this Mac", async (t) => {
  const { link, home } = await linked(t);
  const disk = diskOf(diskHere, () => link.disk);
  const at = placeOn(computer, home);
  // `join` takes the name of the computer away with it.
  const out = join(at, "../".repeat(30), "secret");
  assert.ok(!isFolder(out));
  for (const ask of [
    ...[() => disk.read(out), () => disk.infos([at, out])],
    ...[() => disk.write(out, "no"), () => disk.list(out)],
  ])
    await assert.rejects(ask, { code: "EINVAL" });
  const lying = diskOver(async () => [{ name: "../../x", kind: "file" }]);
  await assert.rejects(lying.list(home));
});

test("Two tasks are compared on their own computer", async (t) => {
  const { link } = await linked(t);
  const far = createGit(link.run, link.disk);
  const git = gitOf(realGit, () => far);
  const disk = diskOf(diskHere, () => link.disk);
  const { root, head } = repository();
  mkdirSync(join(root, "deep"));
  writeFileSync(join(root, "deep/two.txt"), "2\n");
  writeFileSync(join(root + "-tree", "one.txt"), "one\n3\n");
  const place = placeOn(computer, root);
  const { signal } = new AbortController();
  const trials = await openTrials({ disk, git }, place, signal);
  const [a, b] = [await trials.read(place), await trials.read(place + "-tree")];
  assert.ok(a.folder.startsWith(computer + ":"));
  assert.equal(await trials.read(place, a), a);
  const found = await trials.compare(head, a, b);
  assert.deepEqual(found?.files, ["one.txt"]);
  await trials.remove();
  assert.equal(await trials.exists(), false);
});
