import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { placesFor, placesProblem } from "./run-places.ts";
import { type Entry } from "../../shared/state/work.ts";

const source = (id: string, repository?: string, more: object = {}) => ({
  ...{ id, name: id, repository, orchestrators: ["paseo"], ...more },
});
const dataOf = (...sources: object[]) => ({ sources }) as Snapshot;
const pull = {
  kind: "PR",
  value: { url: "https://github.com/example/app/pull/7" },
} as Entry;
const task = { kind: "Task", value: { id: "42" } } as Entry;

test("A pull request starts only in a project of its repository", () => {
  const data = dataOf(source("a", "Example/App"), source("b", "example/other"));
  assert.deepEqual(
    placesFor(pull, data).map((s) => s.id),
    ["a"],
  );
  assert.equal(placesFor(task, data).length, 2);
  assert.equal(placesProblem(pull, data), undefined);
});

test("Without a project that fits, the button says what to add", () => {
  for (const entry of [pull, task])
    assert.equal(placesProblem(entry, dataOf()), "Add a project first.");
  assert.equal(
    placesProblem(pull, dataOf(source("b", "example/other"))),
    "Add the project of this pull request first.",
  );
});

test("A tool that is silent stops a choice only when no other project can start", () => {
  const outage = { reason: "Paseo is silent.", blocked: true };
  const silent = source("a", "example/app", { outage });
  assert.equal(placesProblem(pull, dataOf(silent)), "Paseo is silent.");
  const other = source("b", "example/app");
  assert.equal(placesProblem(pull, dataOf(silent, other)), undefined);
});
