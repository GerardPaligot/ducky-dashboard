import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { realGit } from "./git.ts";
import { bench, type Bench } from "./reading.fixture.ts";
import { realAuthor, run } from "./real-git.fixture.ts";

// What protects the work in the reading folder, with the real Git. `reading.test.ts` has the
// rest.

// The settings of this computer must not change an answer.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const real = () => bench({ ...realAuthor, git: realGit });

const refs = (b: Bench) => run(b.root, "for-each-ref");

// All that the owner could miss there.
const stateOf = (path: string) => ({
  head: run(path, "rev-parse", "HEAD"),
  branch: run(path, "branch", "--show-current"),
  files: run(path, "status", "--porcelain", "--ignored"),
  history: run(path, "reflog", "--format=%H"),
});

test("The folder moves to the latest commit, and the main folder stays the same", async () => {
  const b = real();
  // The owner works on another branch, with a changed file.
  realAuthor.checkout(b.root, { create: "mine" });
  b.write(b.root, { "one.txt": "mine\n" });
  const main = stateOf(b.root);
  const path = await b.settled(b.first);
  const next = b.publish({ "two.txt": "2\n" });
  const look = await b.look(next);
  assert.equal(look.path, path);
  assert.deepEqual(
    [stateOf(path).head, stateOf(path).branch, stateOf(path).files],
    [next, "", ""],
  );
  assert.ok(existsSync(join(path, "two.txt")));
  assert.deepEqual(stateOf(b.root), main);
  assert.equal((await b.trees()).length, 1);
});

// Each one leaves something that a move could lose.
const work: [string, (path: string, b: Bench) => void][] = [
  ["a changed file", (path, b) => b.write(path, { "one.txt": "mine\n" })],
  [
    "a staged file",
    (path, b) => {
      b.write(path, { "one.txt": "mine\n" });
      realAuthor.add(path);
    },
  ],
  ["a new file", (path, b) => b.write(path, { mine: "mine\n" })],
  [
    "an ignored file that the new commit has too",
    (path, b) => b.write(path, { "two.log": "mine\n" }),
  ],
  ["a commit without a branch", (path) => void realAuthor.commit(path, "Mine")],
  [
    "a commit that only its history knows",
    (path) => {
      const { head } = stateOf(path);
      realAuthor.commit(path, "Mine");
      run(path, "checkout", "-q", "--detach", head);
    },
  ],
  ["another branch", (path) => realAuthor.checkout(path, { create: "mine" })],
  [
    "a merge that is not finished",
    (path, b) => {
      const other = realAuthor.commitOn(b.root, b.first, "Other");
      realAuthor.setRef(b.root, "refs/heads/other", other);
      run(path, "merge", "-q", "--no-ff", "--no-commit", "other");
    },
  ],
];

for (const [name, leave] of work)
  test(`With ${name}, nothing moves and the next look makes another folder`, async () => {
    const b = real();
    const path = await b.settled(b.first);
    writeFileSync(join(b.github, "two.log"), "theirs\n");
    run(b.github, "add", "-f", "two.log");
    const next = b.publish({ "two.txt": "2\n" });
    leave(path, b);
    const before = stateOf(path);
    const known = refs(b);
    const look = await b.look(next);
    assert.ok(look.path && look.path !== path);
    assert.deepEqual(stateOf(path), before);
    // Only the branch of the new folder came.
    const added = refs(b)
      .split("\n")
      .filter((ref) => !known.includes(ref));
    assert.deepEqual(
      added.map((ref) => ref.split("\t")[1]),
      ["refs/heads/" + b.folder()!.branch],
    );
    assert.equal(b.folder()!.path, look.path);
    assert.ok(b.stores.reading.list().every((row) => row.path !== path));
    assert.equal((await b.trees()).length, 2);
  });

test("An ignored file that is not in the way stays, and the folder moves", async () => {
  const b = real();
  const path = await b.settled(b.first);
  b.write(path, { "own.log": "mine\n" });
  const next = b.publish({ "two.txt": "2\n" });
  assert.equal((await b.look(next)).path, path);
  assert.equal(stateOf(path).head, next);
  assert.equal(readFileSync(join(path, "own.log"), "utf8"), "mine\n");
});

// The tool made it, and Ducky stopped before it could leave the branch.
async function cutOff(b: Bench) {
  b.making.next = "lost";
  await assert.rejects(b.look(b.first), /did not confirm/);
  const { branch, path } = b.folder()!;
  assert.equal(path, null);
  return { branch, path: b.making.asked[0].path };
}

for (const isBehind of [true, false])
  test(`A folder still on its first branch is used again, ${isBehind ? "also behind" : "at the commit already"}`, async () => {
    const b = real();
    const { branch, path } = await cutOff(b);
    const commit = isBehind ? b.publish({ "two.txt": "2\n" }) : b.first;
    assert.equal((await b.look(commit)).path, path);
    assert.deepEqual([stateOf(path).head, stateOf(path).branch], [commit, ""]);
    assert.equal(realAuthor.id(b.root, branch), b.first);
    assert.equal((await b.trees()).length, 1);
  });

const early: [string, (path: string, b: Bench) => void][] = [
  ["a changed file", (path, b) => b.write(path, { "one.txt": "mine\n" })],
  ["a commit", (path) => void realAuthor.commit(path, "Mine")],
];

for (const [name, leave] of early)
  test(`A folder on its first branch with ${name} stays as it is`, async () => {
    const b = real();
    const { branch, path } = await cutOff(b);
    leave(path, b);
    const before = stateOf(path);
    const look = await b.look(b.publish({ "two.txt": "2\n" }));
    assert.notEqual(look.path, path);
    assert.deepEqual(stateOf(path), before);
    assert.equal(before.branch, branch);
  });
