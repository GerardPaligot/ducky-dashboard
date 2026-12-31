import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  freeName,
  newNames,
  offerPlace,
  renameProblem,
  usualNumber,
  withRenames,
} from "./bot-names.ts";
import { type Bot } from "./schema/bots.ts";
import { kinds, type KindId } from "./schema/kinds.ts";
import { teamId, type Following } from "./schema/team.ts";

const app = "/app";

const bot = (kind: KindId, name: string, more: Partial<Bot> = {}): Bot => ({
  ...{ id: name, sourceId: app, name, picture: "cat", kind },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "", comments: false },
  ...more,
});

// The new names of a place, by the old ones.
const offered = (
  bots: Bot[],
  sourceId = app,
  follows: Following[] = [],
  isHere = (_: string) => true,
) =>
  newNames(sourceId, { bots, follows }, isHere).map(({ from, to }) => [
    from,
    to,
  ]);

for (const { id, name, firstName } of kinds)
  test(`A bot called ${name} can get the first name of its kind`, () => {
    const same = ["gardener", "chief"].includes(id);
    assert.deepEqual(offered([bot(id, name)]), same ? [] : [[name, firstName]]);
    // It has nothing left to change.
    assert.deepEqual(offered([bot(id, firstName)]), []);
  });

test("A name that is taken gets a number, also with other capitals", () => {
  assert.equal(freeName("Breaker", []), "Breaker");
  assert.equal(freeName("Breaker", ["breaker ", "Breaker 2"]), "Breaker 3");
  assert.deepEqual(
    offered([bot("tester", "Tester"), bot("reviewer", "BREAKER")]),
    [["Tester", "Breaker 2"]],
  );
});

test("The numbers of Ducky stay in their order", () => {
  const bots = ["Tester 10", "Tester 2", "Tester"].map((name) =>
    bot("tester", name),
  );
  assert.deepEqual(offered(bots), [
    ["Tester", "Breaker"],
    ["Tester 2", "Breaker 2"],
    ["Tester 10", "Breaker 3"],
  ]);
});

test("A name that the owner chose stays, and so does a deleted bot", () => {
  const chosen = ["My tester", "tester", "Tester 1", "Tester 02", "Tester  2"];
  assert.deepEqual(offered(chosen.map((name) => bot("tester", name))), []);
  assert.deepEqual(
    offered([
      bot("implementer", "Gardener"),
      bot("tester", "Tester", { deleted: true }),
      bot("tester", "Tester", { sourceId: "/other" }),
    ]),
    [],
  );
});

test("My team takes no name that only a project that follows has", () => {
  const links = (sourceId: string, bots: Following["bots"] = []) => ({
    ...{ sourceId, team: teamId },
    bots,
  });
  const team = bot("tester", "Tester", { sourceId: teamId });
  const theirs = bot("reviewer", "Breaker", { id: "theirs" });
  const other = { ...theirs, sourceId: "/other" };
  const from = { from: "Tester", id: "theirs" };
  const names = (follows: Following[], isHere?: (id: string) => boolean) =>
    offered([team, theirs, other], teamId, follows, isHere)[0][1];
  assert.equal(names([]), "Breaker");
  assert.equal(names([links(app)]), "Breaker 2");
  assert.equal(names([links(app, [{ ...from, as: "own" }])]), "Breaker 2");
  // This one gets its name from My team.
  assert.equal(names([links(app, [from])]), "Breaker");
  // Another project can have the same name.
  assert.deepEqual(
    offered([bot("tester", "Tester"), other], app, [links("/other")]),
    [["Tester", "Breaker"]],
  );
  // Nothing changes in a project outside Ducky.
  assert.equal(
    names([links("/other")], (id) => id !== "/other"),
    "Breaker",
  );
});

test("The owner of a project that follows answers for its team", () => {
  const other = "team-00000000-0000-4000-8000-000000000001" as const;
  for (const team of [teamId, other])
    assert.equal(offerPlace(app, [{ sourceId: app, team, bots: [] }]), team);
  const follows = [{ sourceId: app, team: teamId, bots: [] }];
  assert.equal(offerPlace("/other", follows), "/other");
  assert.equal(offerPlace(app), app);
});

test("The number of a name comes from Ducky, before or after the new names", () => {
  const number = (name: string) => usualNumber({ name, kind: "tester" });
  assert.deepEqual(
    ["Tester", "Breaker", "Tester 2", "Breaker 12"].map(number),
    [1, 1, 2, 12],
  );
  for (const name of ["Night tester", "Breaker 1", "Executor", "Testers"])
    assert.equal(number(name), undefined, name);
});

test("A rename changes only the name", () => {
  const asked = bot("tester", "Tester", { was: "tester", alike: true });
  const other = bot("reviewer", "Reviewer");
  const names = [{ id: asked.id, from: "Tester", to: "Breaker" }];
  assert.deepEqual(withRenames([asked, other], names), [
    { ...asked, name: "Breaker" },
    other,
  ]);
});

test("A rename is refused when a name changed since, and not when it is done", () => {
  const names = [{ id: "one", from: "Tester", to: "Breaker" }];
  const problem = (one: Partial<Bot>, ...others: Bot[]) =>
    renameProblem({ sourceId: app, names }, [
      bot("tester", "Tester", { id: "one", ...one }),
      ...others,
    ]);
  assert.equal(problem({}), undefined);
  assert.equal(problem({ name: "Breaker" }), undefined);
  for (const changed of [
    { name: "Mine" },
    { deleted: true },
    { sourceId: "/other" },
    { id: "two" },
  ])
    assert.match(problem(changed)!, /^These names changed/);
  assert.match(
    problem({}, bot("reviewer", "breaker"))!,
    /^Another bot of this project is called Breaker/,
  );
});
