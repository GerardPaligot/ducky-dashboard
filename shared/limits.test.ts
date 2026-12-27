import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { limitsOf, noPlaceFor, withLimit } from "./limits.ts";
import { type Limits } from "./schema/limits.ts";

const app = "/app";
const other = "/other";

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
    const held = noPlaceFor(id, value, taken, []);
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
    noPlaceFor(id, value, taken, earlier)?.by;
  assert.equal(by(limits(3), [app], [app]), undefined);
  assert.equal(by(limits(3), [app], [app, app]), "mac");
  assert.equal(by(limits(3, 1), [app], [app, app]), undefined);
  assert.equal(by(limits("none", 2), [app], [app], app), "project");
  assert.equal(
    noPlaceFor(other, limits(3), [app], [app, app])!.note,
    "1 of 3 agents are running on this Mac, and a start that waited longer goes first.",
  );
});
