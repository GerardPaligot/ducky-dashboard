import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { garden, goalsText, principlesText } from "./compass.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const files = {
  "docs/principles.md": principlesText,
  "docs/goals.md": goalsText,
};

test("A bot reads the files of the default branch, whatever a branch has", async (t) => {
  const g = await garden(t);
  const first = await g.launch(g.approved());
  assert.doesNotMatch(g.state.started.at(-1)!.prompt, /git show '/);
  assert.equal(first.prompt.includes("principles.md"), false);
  // Only this checkout has them.
  mkdirSync(join(g.root, "docs"), { recursive: true });
  writeFileSync(join(g.root, "docs/principles.md"), principlesText);
  memory.add(g.root, "docs/principles.md");
  memory.commit(g.root, "Local");
  const { principles } = (await g.view()).files;
  assert.equal(principles.state, "missing");
  g.files(files);
  await g.launch(g.approved({ taskId: "example/app#2" }));
  const { prompt } = g.state.started.at(-1)!;
  const commit = memory.id(g.root, "origin/main");
  assert.ok(prompt.includes(`git show '${commit}:docs/principles.md'`));
  assert.ok(prompt.includes(`git show '${commit}:docs/goals.md'`));
});

test("A read that fails holds no agent back", async (t) => {
  const g = await garden(t);
  g.files(files);
  const { textAt } = g.services.git;
  g.services.git.textAt = async () => {
    throw Error("private");
  };
  t.after(() => (g.services.git.textAt = textAt));
  await g.launch(g.approved());
  const { prompt } = g.state.started.at(-1)!;
  assert.doesNotMatch(prompt, /git show '/);
  assert.equal((await g.view()).files.goals.state, "unreadable");
});

test("A start that names no file does not look for them", async (t) => {
  const g = await garden(t);
  g.files(files);
  const { textAt } = g.services.git;
  let reads = 0;
  g.services.git.textAt = (...asked) => {
    reads++;
    return textAt(...asked);
  };
  t.after(() => (g.services.git.textAt = textAt));
  // The proposal reads both, and the start of its agent nothing.
  assert.equal((await g.propose()).status, 200);
  assert.equal(reads, 2);
});
