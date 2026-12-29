// Chooses the tests of the short check: the test files that changed, and those next to
// the changed code. It follows only the imports of a fixture, because most tests import
// most of the code.
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { git, isWorktree, root } from "./git.mjs";

export const testFiles =
  "{browser,deploy,scripts,server,services,shared,testing}/**/*.test.ts";

const neededByAll =
  /^(package\.json|package-lock\.json|\.nvmrc|tsconfig\.json|(scripts|testing)\/.*(?<!\.test\.ts|\/long-files\.json))$/;

// What differs from the commit where the branch left the default one, committed or not.
function changes() {
  const [base] = git("merge-base", "HEAD", "origin/HEAD").split("\n");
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

// Gives the tests to run, or why every test must run. `read` gives the text of a file.
export function choose(files, tests, fixtures, read) {
  const chosen = new Set();
  // What imports a changed fixture joins them.
  const all = new Set(files);
  for (const file of all) {
    if (neededByAll.test(file)) return { why: `${file} changed` };
    if (tests.includes(file)) chosen.add(file);
    const code = file.match(/^(.*?)(\.?\bfixture)?\.(ts|tsx|mjs)$/);
    if (!code) continue;
    const [, name, fixture] = code;
    let near = beside(name, tests);
    // `server/plans-new.ts` is a part of `server/plans.ts`, and has its tests.
    let whole = name;
    while (!near.length && !fixture && !tests.includes(file)) {
      const shorter = whole.replace(/-[^-/]*$/, "");
      if (shorter === whole) break;
      whole = shorter;
      near = beside(whole, tests);
    }
    if (fixture) {
      const what = files.includes(file) ? "changed" : "imports a changed one";
      if (!near.length)
        return { why: `${file} ${what}, and many tests use it` };
      const end = `/${basename(file)}"`;
      for (const user of [...tests, ...fixtures])
        if (read(user).includes(end)) all.add(user);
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
  const fixtures = globSync("{server,services}/**/{*.,}fixture.ts", {
    cwd: root,
  });
  const read = (file) => readFileSync(join(root, file), "utf8");
  return { base: found.base, all, ...choose(found.files, all, fixtures, read) };
}
