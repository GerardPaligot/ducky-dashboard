import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { results, type ResultFinding } from "../shared/schema/results.ts";
import {
  answer,
  ask,
  checkers,
  merge,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { found, inReview, setPlace, withArchitect } from "./local.fixture.ts";
import {
  automatic,
  byHand,
  lead,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const show = async (w: Pick<World, "get" | "noted" | "project">) => {
  await w.noted();
  const { status, body } = await w.get("results?project=" + w.project.id);
  assert.equal(status, 200, JSON.stringify(body));
  return results.parse(body).findings;
};

const kinds = (all: ResultFinding[]) =>
  all.map((f) => [f.id, f.kind, f.fate, f.unasked]);

async function reviewing(t: TestContext, corrects?: "bugs") {
  const w = await world(t, { ...automatic, final: lead });
  w.state.listed = true;
  w.services.readAssignedPR = async () => undefined;
  await setPlace(w, { in: "github", corrects });
  await setMerger(w, "you");
  const request = await w.reviewing({ ...mergeable, unresolved: 0 });
  await w.noted();
  const [{ requestId: launch }] = request.workflow!.review!;
  const at = new Date().toISOString();
  const text = (n: number, more = {}) => ({
    ...{ id: `90.${n}`, review: 90, at, launch, number: n },
    ...{ kind: "improvement" as const, commit: w.state.pull!.headRefOid! },
    ...more,
  });
  return Object.assign(w, { request, launch, at, text });
}

test("An improvement on GitHub is not asked for until the owner sends it", async (t) => {
  const w = await reviewing(t, "bugs");
  w.state.texts = [w.text(1), w.text(2)];
  w.state.threads = [
    thread(11, {
      ...{ at: w.at, launch: w.launch, number: 3, kind: "bug" },
      ...{ resolved: true, answered: true, fix: "c".repeat(9) },
    }),
  ];
  w.pull({ updatedAt: w.at });
  w.end(w.agent(w.launch));
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  // The ID of a text is its place in the review, and not the one that the click sends.
  assert.deepEqual(kinds(await show(w)), [
    ["11", "bug", "fixed", undefined],
    ["90.1", "improvement", "unknown", true],
    ["90.2", "improvement", "unknown", true],
  ]);
  assert.equal(checkers(w).length, 1, JSON.stringify(await w.run()));
  const { body } = await ask(w);
  assert.deepEqual(
    body.findings.map((f: { id: string; kind: string }) => [f.id, f.kind]),
    [
      ["11", "bug"],
      ["90.1", "improvement"],
      ["90.2", "improvement"],
    ],
  );
  await answer(w, merge);
  await w.observe();
  const sent = await w.post("workflows", {
    ...{ type: "improve", id: w.request.requestId },
    findings: [w.launch + ".1"],
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(
    (await show(w)).map((f) => f.unasked),
    [undefined, undefined, true],
  );
});

test("The part of a finding is kept, and a finding of before has none", async (t) => {
  const w = await reviewing(t);
  w.state.texts = [w.text(1, { part: "documentation" }), w.text(2)];
  w.state.threads = [
    thread(11, {
      ...{ at: w.at, launch: w.launch, number: 3, kind: "bug" },
      ...{ part: "architecture", resolved: true, fix: "c".repeat(9) },
    }),
  ];
  w.pull({ updatedAt: w.at });
  w.end(w.agent(w.launch));
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  const parts = (await show(w)).map((f) => [f.id, f.part]);
  assert.deepEqual(parts, [
    ["11", "architecture"],
    ["90.1", "documentation"],
    ["90.2", undefined],
  ]);
});

test("In Ducky, the part of a finding is kept too", async (t) => {
  const l = await inReview(t, withArchitect);
  l.state.listed = true;
  l.services.readAssignedPR = async () => undefined;
  await l.reviews([found("Two owners.", { part: "architecture" })]);
  await l.observe();
  await l.opens({ unresolved: 0, ...mergeable });
  await l.observe();
  assert.deepEqual(
    (await show(l)).map((f) => f.part),
    ["architecture"],
  );
});

test("With every finding corrected, nothing is said to be not asked for", async (t) => {
  const w = await reviewing(t);
  w.state.texts = [w.text(1)];
  w.pull({ updatedAt: w.at });
  w.end(w.agent(w.launch));
  w.pass(3);
  await w.observe();
  assert.deepEqual(kinds(await show(w)), [
    ["90.1", "improvement", "unknown", undefined],
  ]);
});

test("A text of a Tester is a finding only with a kind", async (t) => {
  const w = await reviewing(t);
  const { requestId: launch } = await byHand(w, "tester");
  w.state.texts = [
    w.text(1, { launch, kind: undefined, number: undefined }),
    w.text(2, { launch }),
  ];
  w.pull({ updatedAt: w.at });
  for (const id of [w.launch, launch]) w.end(w.agent(id));
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.deepEqual(
    (await show(w)).map((f) => f.id),
    ["90.2"],
  );
  const { body } = await ask(w);
  assert.deepEqual(
    body.findings.map((f: { id: string }) => f.id),
    ["90.2"],
  );
});

test("In Ducky, an improvement that is held is not left open", async (t) => {
  const l = await inReview(t, {
    settings: { review: [uuid(2)] },
    prepare: (w) => setPlace(w, { corrects: "bugs" }),
  });
  l.state.listed = true;
  l.services.readAssignedPR = async () => undefined;
  await l.reviews([found("The name is long.", { kind: "improvement" })]);
  await l.observe();
  await l.opens({ unresolved: 0, ...mergeable });
  await l.observe();
  assert.deepEqual(
    (await show(l)).map((f) => [f.kind, f.fate, f.unasked]),
    [["improvement", "open", true]],
  );
});
