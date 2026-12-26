// Chooses the tests of the short check: the test files that changed, and those next to
// the changed code. It follows only the imports of a fixture, because most tests import
// most of the code.
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { git, isWorktree, root } from "./git.mjs";

export const testFiles =
  "{browser,deploy,scripts,server,shared,testing}/**/*.test.ts";

const neededByAll =
  /^(package\.json|package-lock\.json|\.nvmrc|tsconfig\.json|(scripts|testing)\/.*(?<!\.test\.ts))$/;

// What differs from the commit where the branch left the default one, committed or not.
function changes() {
  const [base] = git("merge-base", "HEAD", "origin/HEAD").split("\n");
  const files = [
    git("diff", "--name-only", "-z", "--no-renames", base),
    git("ls-files", "-z", "--others", "--exclude-standard"),
  ];
  return { base, files: files.join("").split("\0").filter(Boolean) };
}

// Gives the tests to run, or why every test must run. `read` gives the text of a test.
export function choose(files, tests, read) {
  const chosen = new Set();
  for (const file of files) {
    if (neededByAll.test(file)) return { why: `${file} changed` };
    if (tests.includes(file)) chosen.add(file);
    const code = file.match(/^(.*?)(\.?\bfixture)?\.(ts|tsx|mjs)$/);
    if (!code) continue;
    const [, name, fixture] = code;
    const near = tests.filter(
      (test) =>
        test === `${name}.test.ts` ||
        (test.startsWith(name + "-") && !test.slice(name.length).includes("/")),
    );
    if (fixture) {
      if (!near.length)
        return { why: `${file} changed, and many tests use it` };
      const end = `/${basename(file)}"`;
      near.push(...tests.filter((test) => read(test).includes(end)));
    }
    for (const test of near) chosen.add(test);
  }
  return { tests: [...chosen].sort() };
}

export function nearChanges() {
  if (!isWorktree()) return { why: "this folder is not a Git worktree" };
  let found;
  try {
    found = changes();
  } catch {
    return { why: "Git cannot compare this branch with origin/HEAD" };
  }
  const all = globSync(testFiles, { cwd: root });
  const read = (test) => readFileSync(join(root, test), "utf8");
  return { base: found.base, all, ...choose(found.files, all, read) };
}
