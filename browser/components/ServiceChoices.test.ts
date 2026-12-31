import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { folderRepository } from "../../services/none/index.ts";
import { withoutList } from "../../shared/tasks.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { chosenTasks, listedWith, taskOptions, withoutAgents } =
  await import("./ServiceChoices.tsx");

const root = "/work/app";
const { tracker: own } = withoutList(root);
const labels = (repository: string) =>
  taskOptions(repository).map(([, label]) => label);

test("The issues of a repository leave with its code, and come back with it", () => {
  const without = listedWith({ tracker: "github" }, false);
  assert.deepEqual(without, { tracker: own, lost: "github" });
  assert.deepEqual(listedWith(without, true), { tracker: "github" });
  for (const tracker of ["asana", own, "none"])
    for (const code of [true, false])
      assert.deepEqual(listedWith({ tracker }, code), { tracker });
});

test("Only a folder with a code service offers the issues of its repository", () => {
  const others = ["Asana", "My own list", "None"];
  assert.deepEqual(labels("example/app"), ["GitHub Issues", ...others]);
  assert.deepEqual(labels(folderRepository(root)), others);
});

test("Only a list that the owner must find keeps the form waiting", () => {
  const list = { id: "7", kind: "project", name: "App" } as const;
  assert.deepEqual(chosenTasks(own, undefined, root), withoutList(root));
  assert.deepEqual(chosenTasks("github", undefined, root), {
    tracker: "github",
  });
  assert.equal(chosenTasks("asana", undefined, root), undefined);
  // Its own form says it.
  assert.equal(chosenTasks("mylist", undefined, root), undefined);
  assert.deepEqual(chosenTasks("asana", list, root), {
    ...{ tracker: "asana", kind: "project", id: "7" },
  });
});

test("Without an agent tool, the form names only what is left to read", () => {
  assert.match(
    withoutAgents({ list: true, code: true }),
    / You can still read the tasks and pull requests\.$/,
  );
  assert.equal(
    withoutAgents({ list: false, code: false }),
    "Nothing starts an agent.",
  );
});
