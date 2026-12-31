import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test, type TestContext } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readChanges, readPatch } from "./changes.ts";
import { realGit } from "./git.ts";

function repository(t: TestContext) {
  const root = folder("changes");
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
      { cwd: root, stdio: "pipe" },
    );
  const write = (path: string, content: string | Buffer) =>
    writeFileSync(join(root, path), content);
  git("init", "-q", "-b", "main");
  write("kept.txt", "one\n");
  write("edited.txt", "one\ntwo\n");
  write("gone.txt", "bye\n");
  write(".gitignore", "secret.env\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  return { root, git, write };
}

test("Changes cover commits, edits and new files since the default branch", async (t) => {
  const { root, git, write } = repository(t);
  assert.deepEqual(
    (await readChanges({ disk: diskHere, git: realGit }, root)).files,
    [],
  );
  write("edited.txt", "one\n2\nthree\n");
  git("commit", "-qam", "work");
  unlinkSync(join(root, "gone.txt"));
  write("new file.txt", "a\nb\n");
  write("picture.bin", Buffer.from([1, 0, 2]));
  write("secret.env", "TOKEN=1\n");
  assert.deepEqual(await readChanges({ disk: diskHere, git: realGit }, root), {
    base: "origin/main",
    files: [
      { path: "edited.txt", status: "changed", added: 2, removed: 1 },
      { path: "gone.txt", status: "deleted", added: 0, removed: 1 },
      { path: "new file.txt", status: "added", added: 2, removed: 0 },
      { path: "picture.bin", status: "added" },
    ],
    hidden: 0,
  });
  assert.match(
    (await readPatch(realGit, root, "edited.txt"))!.patch,
    /^\+three$/m,
  );
  assert.match(
    (await readPatch(realGit, root, "new file.txt"))!.patch,
    /^\+a$/m,
  );
});

test("Only files among the changes can be read", async (t) => {
  const { root, write } = repository(t);
  write("secret.env", "TOKEN=1\n");
  const outside = folder("outside");
  t.after(() => rmSync(outside, { recursive: true }));
  writeFileSync(join(outside, "private.txt"), "hidden words\n");
  symlinkSync(join(outside, "private.txt"), join(root, "link"));
  assert.equal(await readPatch(realGit, root, "secret.env"), undefined);
  assert.equal(await readPatch(realGit, root, "kept.txt"), undefined);
  await assert.rejects(readPatch(realGit, root, join(outside, "private.txt")));
  // Git shows where a link points, never what is there.
  assert.doesNotMatch(
    (await readPatch(realGit, root, "link"))!.patch,
    /hidden words/,
  );
  assert.equal(
    (await readChanges({ disk: diskHere, git: realGit }, root)).files.find(
      (f) => f.path === "link",
    )?.added,
    undefined,
  );
});

test("A repository's own diff command never runs", async (t) => {
  const { root, git, write } = repository(t);
  const ran = join(root, "..", "ducky-ran-" + process.pid);
  git("config", "diff.external", "touch " + ran + " #");
  git("config", "diff.evil.textconv", "touch " + ran + " #");
  write(".gitattributes", "*.txt diff=evil\n");
  write("edited.txt", "changed\n");
  await readChanges({ disk: diskHere, git: realGit }, root);
  assert.match(
    (await readPatch(realGit, root, "edited.txt"))!.patch,
    /^\+changed$/m,
  );
  assert.throws(() => execFileSync("ls", [ran], { stdio: "pipe" }));
});

test("A large patch is cut and says so", async (t) => {
  const { root, write } = repository(t);
  write("edited.txt", "line\n".repeat(60000));
  const { patch, cut } = (await readPatch(realGit, root, "edited.txt"))!;
  assert.equal(cut, true);
  assert.equal(patch.length, 200_000);
});
