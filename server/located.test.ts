import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkoutAt, homeOf, located, rootsOf, runsOn } from "./located.ts";

const folder = import.meta.dirname;

// Where the folder of a question begins: the first argument of a call of Git, or the one after
// Git itself. Either can be in a list that is spread.
const begins = /\bgit\.\w+\(\s*(?:\.\.\.\(\[)?|[([]\s*(?:\w+!?\.)*git,\s*/g;

function firstArgument(text: string) {
  let open = 0;
  for (const [i, sign] of [...text].entries()) {
    if (sign === "," && !open) return text.slice(0, i);
    if ("([{".includes(sign)) open++;
    if (")]}".includes(sign) && --open < 0) return text.slice(0, i);
  }
  return text;
}

const foldersIn = (text: string) =>
  [...text.matchAll(begins)].map((found) =>
    firstArgument(text.slice(found.index + found[0].length)).trim(),
  );

const questions = (name: string) =>
  foldersIn(readFileSync(join(folder, name), "utf8"))
    .filter((given) => /\bsourceId\b|\bproject\.id\b/.test(given))
    .map((given) => `${name}: ${given}`);

test("The check reads the folder of each form of a question", () => {
  assert.deepEqual(
    foldersIn(`
      git.head(cwd); services.git.worktrees(project.sourceId);
      git.mergeBase(...([root, a] as const)); isInside(git, at(one, 2), a);
      call(...([services.git, folder] as const));
    `),
    ["cwd", "project.sourceId", "root", "at(one, 2)", "folder"],
  );
});

test("No question to Git gets the first folder of a project", () => {
  const names = readdirSync(folder, { recursive: true, encoding: "utf8" });
  const code = names.filter(
    (name) => name.endsWith(".ts") && !/\.(test|fixture)\.ts$/.test(name),
  );
  assert.ok(code.length > 100);
  // Here the ID is the one of a checkout, which is its folder.
  const allowed =
    /^((orchestrators\/index|progress)\.ts: project|launch-start\.ts: source\.project|runs\.ts: current\.project)\.id$/;
  assert.deepEqual(
    code.flatMap(questions).filter((found) => !allowed.test(found)),
    [],
  );
});

const computer = "computer-0000000a";
const project = { sourceId: "/work/app", workspaceId: "/work/app/main" };
const there = {
  ...{ home: project.sourceId, computer, runs: false },
  ...{ root: computer + ":/work/app", workspaceId: computer + ":/work/app" },
};
type Known = Parameters<typeof runsOn>[0] & Parameters<typeof homeOf>[0];
const knows = (...rows: (typeof there)[]): Known => ({
  checkouts: () => rows,
  checkoutsOf: (home) => rows.filter((row) => row.home === home),
});

test("A project without another folder stays on this Mac", () => {
  const known = knows();
  assert.deepEqual(runsOn(known, project), { computer: undefined });
  assert.deepEqual(checkoutAt(known, project), {
    root: "/work/app",
    workspace: "/work/app/main",
  });
  assert.equal(checkoutAt(known, project, { computer }), undefined);
  assert.deepEqual(rootsOf(known, project), ["/work/app"]);
});

test("Work finds the folder of its own computer, wherever the project runs now", () => {
  const known = knows({ ...there, runs: true });
  assert.deepEqual(runsOn(known, project), { computer });
  assert.equal(checkoutAt(known, project)!.root, there.root);
  assert.equal(checkoutAt(known, project, {})!.root, "/work/app");
  assert.equal(homeOf(known, there.root), "/work/app");
  assert.deepEqual(rootsOf(known, project), ["/work/app", there.root]);
});

test("A project from another computer has no folder on this Mac", () => {
  const known = knows({ ...there, home: there.root, runs: true });
  const own = { sourceId: there.root, workspaceId: there.root };
  assert.equal(checkoutAt(known, own, {}), undefined);
  const refused = located(known, own as Parameters<typeof located>[1], {});
  assert.equal("status" in refused && refused.status, 409);
  assert.deepEqual(rootsOf(known, own), [there.root]);
});
