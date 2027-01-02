// Chooses the tests of the short check: the test files that changed, those next to the
// changed code, and those that use a changed script or fixture. It does not follow the
// imports of the other code, because most tests import most of it.
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isQuick } from "../testing/quick.ts";
import { git, isWorktree, root } from "./git.mjs";

const folders =
  "{before,browser,command,deploy,relay,scripts,server,services,shared,testing}/**/";
export const testFiles = folders + "*.test.ts";
export const quickFiles = () =>
  globSync(testFiles, { cwd: root }).filter(isQuick).sort();

const isTest = (file) => file.endsWith(".test.ts");
const isScript = (file) => file.startsWith("scripts/");
const isFixture = (file) => /(^|[./])fixture\.(ts|tsx|mjs)$/.test(file);
const neededByAll =
  /^(package\.json|package-lock\.json|\.nvmrc|tsconfig\.json|testing\/.*)$/;
// Every full run starts with one of these two.
const runners = ["scripts/test.mjs", "scripts/check.mjs"];

// The checks read them each time.
const lists = ["scripts/long-files.json", "scripts/slow-files.json"];

// The other side of a merge that is not committed yet.
function merging() {
  try {
    git("rev-parse", "--verify", "--quiet", "MERGE_HEAD");
    return true;
  } catch {
    return false;
  }
}

// What differs from the commit where the branch left the default one, committed or not.
// During a merge, both sides count, or all that the default branch got would be a change.
export function changes() {
  const sides = merging()
    ? ["origin/HEAD", "HEAD", "MERGE_HEAD"]
    : ["HEAD", "origin/HEAD"];
  const [base] = git("merge-base", ...sides).split("\n");
  const files = [
    git("diff", "--name-only", "-z", "--no-renames", base),
    git("ls-files", "-z", "--others", "--exclude-standard"),
  ];
  return { base, files: files.join("").split("\0").filter(Boolean) };
}

const beside = (name, tests) =>
  tests.filter(
    (test) =>
      test === `${name}.test.ts` ||
      (test.startsWith(name + "-") && !test.slice(name.length).includes("/")),
  );

// `x-new.ts` is a part of `x.ts`, and has its tests.
function besideOrWhole(name, tests) {
  for (let whole = name; ;) {
    const near = beside(whole, tests);
    const shorter = whole.replace(/-[^-/]*$/, "");
    if (near.length || shorter === whole) return near;
    whole = shorter;
  }
}

// If a text names this file, as an import does: its name is at the end of a text between
// quotes. Two files with the same name count for each other, which only runs more tests.
const names = (text, file) =>
  new RegExp(`["'/]${RegExp.escape(basename(file))}["']`).test(text);

// Every file of `among` that uses this one, directly or through another one that is not
// a test.
function usersOf(file, among, read) {
  const found = new Set([file]);
  for (const one of found)
    if (!isTest(one))
      for (const user of among) if (names(read(user), one)) found.add(user);
  found.delete(file);
  return [...found];
}

// The scripts that run the tests: the first ones, and what they name.
function runTests(scripts, read) {
  const found = new Set(runners);
  for (const one of found)
    for (const script of scripts)
      if (names(read(one), script)) found.add(script);
  return found;
}

// Gives the tests to run after the quick ones, or why every test must run. `files` changed.
// `all` has the tests, the fixtures and the scripts, and `read` gives the text of one.
export function choose(files, all, read) {
  const tests = all.filter(isTest);
  const fixtures = all.filter(isFixture);
  const scripts = all.filter(
    (file) => isScript(file) && !isTest(file) && !isFixture(file),
  );
  const running = runTests(scripts, read);
  const chosen = new Set();
  const add = (found) => found.forEach((test) => chosen.add(test));
  for (const file of files) {
    if (isTest(file)) {
      // One that is gone cannot run.
      if (tests.includes(file)) chosen.add(file);
      continue;
    }
    if (lists.includes(file)) continue;
    if (neededByAll.test(file) || running.has(file))
      return { why: `${file} changed` };
    if (isFixture(file)) {
      const usersIn = (one) => usersOf(one, [...tests, ...fixtures], read);
      const users = usersIn(file);
      for (const one of [file, ...users.filter(isFixture)]) {
        const near = beside(one.replace(/\.?fixture\.\w+$/, ""), tests);
        const what = one === file ? "changed" : "imports a changed one";
        if (!near.length && !usersIn(one).some(isTest))
          return { why: `${one} ${what}, and nothing says who uses it` };
        add(near);
      }
      const count = users.filter(isTest).length;
      if (count * 2 > tests.length)
        return {
          why: `${file} changed, and ${count} of ${tests.length} test files use it`,
        };
      add(users.filter(isTest));
      continue;
    }
    const code = /\.(ts|tsx|mjs)$/.test(file);
    const near =
      code || isScript(file)
        ? besideOrWhole(file.replace(/\.\w+$/, ""), tests)
        : [];
    if (isScript(file)) near.push(...usersOf(file, all, read).filter(isTest));
    // Only code can be a script that no test knows.
    if (isScript(file) && !code && !near.length)
      return { why: `${file} changed, and nothing says who uses it` };
    add(near);
  }
  // The quick tests run each time.
  return { tests: [...chosen].filter((test) => !isQuick(test)).sort() };
}

export function nearChanges() {
  if (!isWorktree()) return { why: "this folder is not a Git worktree" };
  let found;
  try {
    found = changes();
  } catch {
    return { why: "Git cannot compare this branch with origin/HEAD" };
  }
  const list = (pattern) => globSync(pattern, { cwd: root });
  const tests = list(testFiles);
  const all = new Set([
    ...tests,
    ...list(folders + "{*.,}fixture.{ts,tsx,mjs}"),
    ...list("scripts/**/*.*"),
  ]);
  const texts = new Map();
  const read = (file) => {
    if (!texts.has(file))
      texts.set(file, readFileSync(join(root, file), "utf8"));
    return texts.get(file);
  };
  return {
    base: found.base,
    all: tests.filter((test) => !isQuick(test)),
    ...choose(found.files, [...all], read),
  };
}
