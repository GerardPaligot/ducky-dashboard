import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { both, outcome, project, type Side } from "./git-both.fixture.ts";
import { realGit } from "./git.ts";
import { realAuthor, run } from "./real-git.fixture.ts";
import { folder } from "../testing/folder.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

both(
  "The commits between two others, the latest first",
  async (side) => {
    const { git } = side;
    const root = side.at("between");
    side.init(root);
    const first = side.save(root, { "a.txt": "1" });
    const [second, third] = ["Fix: the list | now", "Fix the name"].map(
      (title, i) => {
        side.write(root, { "a.txt": String(i + 2) });
        side.add(root);
        return side.commit(root, title);
      },
    );
    return {
      all: await git.commitsBetween(root, first, third),
      one: await git.commitsBetween(root, second, third),
      none: await git.commitsBetween(root, third, first),
      unknown: await outcome(() =>
        git.commitsBetween(root, "f".repeat(40), third),
      ),
    };
  },
  ({ all, none, one }) => {
    assert.deepEqual(
      all.map((c: { title: string }) => c.title),
      ["Fix the name", "Fix: the list | now"],
    );
    assert.deepEqual([one.length, none], [1, []]);
  },
);

// Two tasks that start from the same commit, and a third place for what they become.
function tasks(side: Side) {
  const { root } = project(side);
  const main = side.id(root);
  const at = (name: string) => {
    const path = side.at(name);
    side.addWorktree(root, path, { create: name, from: main });
    return path;
  };
  return { root, main, at };
}

both(
  "The work of one and of two tasks joins without a checkout",
  async (side) => {
    const { git } = side;
    const { root, main, at } = tasks(side);
    const [a, b, c] = ["a", "b", "c"].map(at);
    const first = side.save(a, { "one.txt": "1\n" });
    const second = side.save(b, { "deep/two.txt": "two\n", new: "n\n" });
    const third = side.save(c, { "one.txt": "other\n" });
    const joined = await git.tryJoin(root, first, second);
    const start = await git.commitJoin(root, joined.tree, [first, second]);
    await git.keepCommit(root, "run", start);
    const kept = await git.commitAt(root, "refs/ducky/early/run");
    const files = await git.statusSince(root, main, start);
    const has = [
      await git.contains(root, start, first),
      await git.contains(root, start, second),
    ];
    const conflict = await git.tryJoin(root, first, third);
    await git.dropCommit(root, "run");
    const again = await outcome(() => git.dropCommit(root, "run"));
    return {
      ...{ paths: joined.paths, files, has, again },
      kept: kept === start,
      gone: await outcome(() => git.commitAt(root, "refs/ducky/early/run")),
      conflict: conflict.paths,
      // The branches stay as they were.
      branches: [side.id(a), side.id(b)],
      merges: [
        await git.hasMerges(root, main, start),
        await git.hasMerges(root, main, first),
        await git.hasMerges(root, start, start),
      ],
      unknown: await outcome(() => git.tryJoin(root, first, "f".repeat(40))),
    };
  },
  (found) => {
    assert.deepEqual(found.paths, []);
    assert.deepEqual(
      found.files.map((f: { path: string }) => f.path),
      ["deep/two.txt", "new", "one.txt"],
    );
    assert.deepEqual([found.has, found.kept], [[true, true], true]);
    assert.deepEqual(found.conflict, ["one.txt"]);
    assert.deepEqual(found.merges, [true, false, false]);
    assert.ok("failed" in found.gone && "failed" in found.unknown);
  },
);

both(
  "The marks of a commit stay the same after a replay, whatever its ID",
  async (side) => {
    const { git } = side;
    const { root, main, at } = tasks(side);
    const [task, other] = ["task", "other"].map(at);
    const old = ["Add it", "Correct it"].map((title, i) => {
      side.write(task, { new: `${i}\n` });
      side.add(task);
      return side.commit(task, title);
    });
    const onto = side.save(other, { "one.txt": "1\n" });
    const before = await git.marksOf(root, main, old[1]);
    const head = side.replay(task, onto, main);
    const after = await git.marksOf(root, onto, head);
    return {
      order: before.map((m) => m.id),
      same: before.map((m, i) => m.mark === after[i].mark),
      ids: before.some((m, i) => m.id === after[i].id),
      one: (await git.markOf(root, old[0])) === before[0].mark,
      titles: before.map((m) => m.mark.split("\0").slice(1)),
      none: await git.marksOf(root, head, head),
      count: after.length,
    };
  },
  (found) => {
    assert.deepEqual([found.same, found.ids], [[true, true], false]);
    assert.deepEqual([found.one, found.none, found.count], [true, [], 2]);
    assert.deepEqual(
      found.titles.map((t: string[]) => t[1]),
      ["Add it", "Correct it"],
    );
  },
);

// Two tasks that change the same line. The second one starts from the code of the first,
// which is then merged in one of three ways.
type Way = "merge" | "squash" | "rebase";

function landed(way: Way, later?: string) {
  const root = join(folder("ways"), "app");
  const save = (files: Record<string, string>, message: string) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(root, name), text);
    realAuthor.add(root);
    return realAuthor.commit(root, message);
  };
  realAuthor.init(root);
  save({ line: "0\n", other: "0\n" }, "Start");
  realAuthor.checkout(root, { create: "first" });
  save({ line: "1\n" }, "First");
  const start = save({ more: "1\n" }, "First again");
  realAuthor.checkout(root, { create: "second" });
  save({ line: "2\n" }, "Second");
  const head = save({ mine: "2\n" }, "Second again");
  if (later) {
    realAuthor.checkout(root, "first");
    save({ line: later }, "Review");
  }
  realAuthor.checkout(root, "main");
  // Something else goes there too.
  save({ other: "9\n" }, "Other work");
  if (way === "merge") realAuthor.merge(root, "first");
  else if (way === "squash") {
    run(root, "merge", "-q", "--squash", "first");
    realAuthor.commit(root, "First (#1)");
  } else {
    realAuthor.checkout(root, "first");
    run(root, "rebase", "-q", "main");
    realAuthor.checkout(root, "main");
    run(root, "merge", "-q", "--ff-only", "first");
  }
  const onto = realAuthor.id(root, "main");
  realAuthor.checkout(root, "second");
  return { root, start, head, onto };
}

const update = ({ onto, root, start }: ReturnType<typeof landed>, way: Way) =>
  way === "merge"
    ? run(root, "merge", "--no-edit", onto)
    : run(
        ...([root, "rebase", "--no-autosquash", "--no-update-refs"] as const),
        ...["--onto", onto, start],
      );

for (const way of ["merge", "squash", "rebase"] as Way[]) {
  test(`After a ${way}, the branch ends with only its own changes`, async () => {
    const work = landed(way);
    const { head, onto, root, start } = work;
    const base = way === "merge" ? undefined : start;
    assert.deepEqual((await realGit.tryJoin(root, onto, head, base)).paths, []);
    update(work, way);
    const now = realAuthor.id(root);
    assert.deepEqual(
      (await realGit.statusSince(root, onto, now)).map((f) => f.path),
      ["line", "mine"],
    );
    assert.equal(await realGit.mergeBase(root, "main", now), onto);
    assert.equal(await realGit.contains(root, now, start), way === "merge");
    const titles = (await realGit.commitsBetween(root, onto, now)).map(
      (c) => c.title,
    );
    if (way !== "merge") assert.deepEqual(titles, ["Second again", "Second"]);
  });

  test(`After a ${way}, a line that the first task changed again is a real conflict`, async () => {
    const work = landed(way, "review\n");
    const { head, onto, root, start } = work;
    const base = way === "merge" ? undefined : start;
    const { paths } = await realGit.tryJoin(root, onto, head, base);
    assert.deepEqual(paths, ["line"]);
    assert.throws(() => update(work, way));
  });
}

test("After a squash, a merge would give a false conflict", async () => {
  const { head, onto, root } = landed("squash");
  const { paths } = await realGit.tryJoin(root, onto, head);
  assert.deepEqual(paths, ["line"]);
});

both(
  "Two merged branches give a third one several common commits",
  async (side) => {
    const { git } = side;
    const { root, main, at } = tasks(side);
    const [a, b, task, other] = ["a", "b", "task", "other"].map(at);
    const first = side.save(a, { "one.txt": "1\n" });
    const second = side.save(b, { "deep/two.txt": "two\n" });
    for (const tree of [task, other])
      for (const commit of [first, second]) side.join(tree, commit);
    const work = side.save(task, { new: "n\n" });
    const latest = side.save(other, { "one.txt": "later\n" });
    const joined = await git.tryJoin(root, latest, work);
    const merged = await git.commitJoin(root, joined.tree, [latest, work]);
    side.join(task, latest);
    return {
      paths: joined.paths,
      files: await git.statusSince(root, main, merged),
      own: await git.statusSince(root, latest, side.id(task)),
    };
  },
  (found) => {
    assert.deepEqual(found.paths, []);
    assert.equal(found.files.length, 3);
    assert.deepEqual(
      found.own.map((f: { path: string }) => f.path),
      ["new"],
    );
  },
);
