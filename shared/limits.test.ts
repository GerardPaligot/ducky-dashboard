import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { limitsOf, noPlaceFor, withLimit } from "./limits.ts";
import { type Limits } from "./schema/limits.ts";

const app = "/app";
const other = "/other";

const at = (...ids: (string | undefined)[]) =>
  ids.map((sourceId) => ({ sourceId }));

const limits = (running: Limits["running"], own?: number): Limits => ({
  running,
  account: 90,
  projects: own ? [{ sourceId: app, running: own, reviewers: 6 }] : [],
});

test("The first values are three agents and six reviewers, also after a change of the other one", () => {
  assert.deepEqual(limitsOf(undefined, app), { sourceId: app, reviewers: 6 });
  const one = withLimit(undefined, {
    ...{ type: "project", sourceId: app, running: 2 },
  });
  assert.deepEqual([one.running, one.account], [3, 90]);
  assert.deepEqual(limitsOf(one, app), {
    ...{ sourceId: app, running: 2, reviewers: 6 },
  });
  assert.equal(limitsOf(one, other).running, undefined);
});

test("The text names the limit that is reached, and how many agents have a place", () => {
  const said = (value: Limits, taken: (string | undefined)[], id = app) => {
    const held = noPlaceFor({ sourceId: id }, value, at(...taken), []);
    return held && `${held.by}: ${held.note}`;
  };
  assert.equal(said(limits(3), [app, app]), undefined);
  // Its project can be gone.
  assert.equal(
    said(limits(3), [app, other, undefined]),
    "mac: 3 of 3 agents are running on this Mac.",
  );
  assert.equal(
    said(limits(3, 2), [app, app]),
    "project: 2 of 2 agents are running in this project.",
  );
  assert.equal(said(limits(3, 2), [app, app], other), undefined);
  assert.equal(
    said(limits(2, 5), [app, other]),
    "mac: 2 of 2 agents are running on this Mac.",
  );
  assert.equal(
    said(limits(1), [app, app]),
    "mac: 2 agents are running on this Mac, and the limit is 1 now.",
  );
  const many = Array<string>(50).fill(app);
  assert.equal(said(limits("none"), many), undefined);
  assert.equal(
    said(limits("none", 1), [app]),
    "project: 1 of 1 agent is running in this project.",
  );
});

test("Those that waited longer get the free places first, unless their project is full", () => {
  const by = (value: Limits, taken: string[], earlier: string[], id = other) =>
    noPlaceFor({ sourceId: id }, value, at(...taken), at(...earlier))?.by;
  assert.equal(by(limits(3), [app], [app]), undefined);
  assert.equal(by(limits(3), [app], [app, app]), "mac");
  assert.equal(by(limits(3, 1), [app], [app, app]), undefined);
  assert.equal(by(limits("none", 2), [app], [app], app), "project");
  assert.equal(
    noPlaceFor({ sourceId: other }, limits(3), at(app), at(app, app))!.note,
    "1 of 3 agents are running on this Mac, and a start that waited longer goes first.",
  );
});

test("Each computer has its own places, and a project counts all its agents", () => {
  const computer = "computer-1a2b3c4d";
  const there = { sourceId: app, computer };
  const here = { sourceId: app };
  const full = [there, there, there];
  assert.equal(noPlaceFor(here, limits(3), full, []), undefined);
  assert.equal(noPlaceFor(there, limits(1), [here, here], []), undefined);
  assert.deepEqual(
    noPlaceFor(there, limits(3), full, [], "The Linux computer"),
    {
      ...{ by: "mac", full: computer },
      note: "3 of 3 agents are running on The Linux computer.",
    },
  );
  assert.equal(
    noPlaceFor(there, limits("none", 2), [here, here], [])!.by,
    "project",
  );
  const more = withLimit(limits(3), {
    ...{ type: "computer", id: computer, running: "none" },
  });
  assert.equal(noPlaceFor(there, more, full, []), undefined);
  assert.equal(noPlaceFor(here, more, [here, here, here], [])!.by, "mac");
});
