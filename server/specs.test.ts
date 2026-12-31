import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realGit } from "./git.ts";
import { realAuthor as author, run } from "./real-git.fixture.ts";
import { hiddenFiles, hideFolder, hideSpec, narrowRules } from "./specs.ts";

// What keeps a design out of a pull request, with the real Git. `designs.test.ts` has the
// rest with the repository in memory.

const design = "specs/issue-1.md";

// A project with these files, and a worktree with a design.
function project(files: Record<string, string> = {}) {
  const tmp = folder("specs");
  const [root, tree] = [join(tmp, "app"), join(tmp, "tree")];
  const write = (cwd: string, more: Record<string, string>) => {
    for (const [path, text] of Object.entries(more)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    }
  };
  author.init(root);
  write(root, { readme: "1", ...files });
  author.add(root);
  author.commit(root);
  author.addWorktree(root, tree, { create: "topic" });
  write(tree, { [design]: "The plan." });
  return {
    ...{ root, tree, write },
    hide: () =>
      hideSpec({ disk: diskHere, git: realGit }, tree, design, "HEAD"),
    // What a commit of everything would have.
    added: () => run(tree, "add", "--dry-run", ".").split("\n").filter(Boolean),
    rules: () =>
      readFileSync(join(root, ".git/info/exclude"), "utf8")
        .split("\n")
        .filter((line) => line && !line.startsWith("#")),
  };
}

test("A design is in no commit, and the file of rules in the project stays as it is", async () => {
  const p = project();
  assert.deepEqual(p.added(), [`add '${design}'`]);
  assert.equal(await p.hide(), undefined);
  assert.deepEqual(p.added(), []);
  assert.equal(await p.hide(), undefined);
  assert.deepEqual(p.rules(), ["/specs/"]);
  assert.equal(run(p.root, "status", "--porcelain"), "");
});

test("Only the design is hidden when the project has other files in the folder", async () => {
  const p = project({ "specs/team.md": "1" });
  assert.equal(await p.hide(), undefined);
  p.write(p.tree, { "specs/other.md": "1" });
  assert.deepEqual(p.added(), ["add 'specs/other.md'"]);
});

test("The other files show again when the project gets the folder later", async () => {
  const p = project();
  await p.hide();
  p.write(p.root, { "specs/team.md": "1" });
  run(p.root, "add", "-f", ".");
  const commit = author.commit(p.root);
  await narrowRules({ disk: diskHere, git: realGit }, p.root, commit, [design]);
  assert.deepEqual(p.rules(), ["/specs/", "!/specs/", "/" + design]);
  p.write(p.tree, { "specs/other.md": "1" });
  assert.deepEqual(p.added(), ["add 'specs/other.md'"]);
});

test("A rule of the project that includes the design is said", async () => {
  const p = project({ ".gitignore": "!specs/\n!specs/**\n" });
  assert.match((await p.hide()) ?? "", /rule of this project .*\.gitignore/);
  assert.deepEqual(p.added(), [`add '${design}'`]);
});

test("The files that Git hides are named, except those that the main checkout has too", async () => {
  const p = project({ ".gitignore": "*.local\nbuild/\n" });
  await p.hide();
  for (const cwd of [p.root, p.tree]) p.write(cwd, { "same.local": "1" });
  p.write(p.tree, {
    "edited.local": "1",
    "build/out.js": "1",
    "specs/notes.md": "1",
  });
  assert.deepEqual(
    (
      await hiddenFiles(
        { disk: diskHere, git: realGit },
        p.tree,
        design,
        p.root,
      )
    ).sort(),
    ["build/", "edited.local", "specs/notes.md"],
  );
});

test("The images of a test are in no commit, also in a worktree that is used again", async () => {
  const p = project();
  const image = { "ducky-screenshots/1-home-wide-after.png": "1" };
  p.write(p.tree, image);
  assert.equal(p.added().length, 2);
  await hideFolder(
    { disk: diskHere, git: realGit },
    p.tree,
    "ducky-screenshots",
  );
  await hideFolder(
    { disk: diskHere, git: realGit },
    p.tree,
    "ducky-screenshots",
  );
  assert.deepEqual(p.added(), [`add '${design}'`]);
  assert.deepEqual(p.rules(), ["/ducky-screenshots/"]);
  p.write(p.root, image);
  assert.equal(run(p.root, "status", "--porcelain"), "");
});
