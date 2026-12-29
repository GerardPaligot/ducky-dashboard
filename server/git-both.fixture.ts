import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realGit, type Git } from "./git.ts";
import { realAuthor } from "./real-git.fixture.ts";
import { createRepositories, type Author } from "./repositories.fixture.ts";

// Runs the same steps in memory and with the real Git, for the tests that compare them.

// The settings of this Mac must not change an answer.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

type Files = Record<string, string | null>;

export interface Side extends Author {
  git: Git;
  tmp: string;
  at: (...names: string[]) => string;
  // Writes these files. Null deletes one.
  write: (cwd: string, files: Files) => void;
  // Adds these files and commits them.
  save: (cwd: string, files?: Files, at?: number) => string;
}

// What the two sides were asked, so that no question is without a check.
export const compared = new Set<string>();

export const watch = <T extends object>(target: T, start = ""): T =>
  new Proxy(target, {
    get(from, name) {
      compared.add(start + String(name));
      return Reflect.get(from, name);
    },
  });

function open(author: Author, git: Git): Side {
  const tmp = folder("both");
  const at = (...names: string[]) => join(tmp, ...names);
  const write = (cwd: string, files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      const path = join(cwd, name);
      if (text === null) rmSync(path, { recursive: true });
      else {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
      }
    }
  };
  return {
    ...author,
    ...{ git: watch(git), tmp, at, write },
    save(cwd, files = {}, time) {
      write(cwd, files);
      author.add(cwd);
      return author.commit(cwd, "Work", time);
    },
  };
}

export const plain = (value: unknown): unknown =>
  value instanceof Map
    ? { map: [...value].map(plain) }
    : value instanceof Set
      ? { set: [...value] }
      : Array.isArray(value)
        ? value.map(plain)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([key, v]) => [key, plain(v)]),
            )
          : value;

// The answer, or how it failed.
export const outcome = async (answer: () => unknown) => {
  try {
    return { answer: await answer() };
  } catch (error) {
    const { code, killed, signal } = error as Record<string, unknown>;
    return { failed: { code, killed, signal } };
  }
};

export type Answers = Record<string, unknown>;

// Runs the same steps on both sides. Each commit has its own name in the answers, and
// the folder is the same.
export function both(
  name: string,
  steps: (side: Side) => Promise<Answers>,
  // What must be there, so that two empty answers do not pass.
  check?: (answers: any) => void,
) {
  test(name, async () => {
    const memory = createRepositories();
    const answers = [];
    for (const side of [open(memory, memory.git), open(realAuthor, realGit)]) {
      const names = new Map<string, string>();
      const commit: Author["commit"] = (...args) => {
        const id = side.commit(...args);
        names.set(id, "commit " + (names.size + 1));
        return id;
      };
      const save: Side["save"] = (...args) => {
        const id = side.save(...args);
        names.set(id, "commit " + (names.size + 1));
        return id;
      };
      const found = await steps({ ...side, commit, save });
      const text = JSON.stringify(plain(found))
        .replaceAll(side.tmp, "TMP")
        .replace(/[0-9a-f]{40}/g, (id) => names.get(id) ?? id);
      // The order of a set says nothing.
      answers.push(
        JSON.parse(text, (key, v) => (key === "set" ? v.sort() : v)),
      );
    }
    const [ours, real] = answers;
    assert.deepEqual(ours, real);
    check?.(real);
  });
}

export const url = "git@github.com:example/app.git";

// A project with origin, and a worktree on the branch topic.
export function project(side: Side) {
  const [github, root, tree] = ["github", "app", "topic"].map((n) =>
    side.at(n),
  );
  side.init(github);
  side.save(github, {
    "one.txt": "one\ntwo\n",
    "deep/two.txt": "2\n",
    ".gitignore": "*.log\n/build/\nsecret.env\n",
  });
  side.init(root, url);
  side.connect(root, github);
  side.fetch(root);
  side.setDefault(root, "main");
  side.reset(root, "origin/main");
  side.addWorktree(root, tree, { create: "topic", from: "origin/main" });
  return { github, root, tree };
}
