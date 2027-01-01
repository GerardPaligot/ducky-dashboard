import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { countFindings } from "../../shared/local.ts";
import { type LocalFinding } from "../../shared/schema/local.ts";
import { type CheckProof } from "../../shared/schema/proofs.ts";
import { type LocalReport } from "../../shared/schema/reports.ts";
import { folder } from "../../testing/folder.ts";
import { openLocal } from "./local.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-01-02T00:00:00.000Z";
const commit = "a".repeat(40);
const proof = { way: "run", how: "npm test", result: "It fails." } as const;

test("The counts of every task are those of its findings", (t) => {
  const store = openLocal(join(folder("local"), "ducky.sqlite"));
  t.after(() => store.close());
  const review = (run: number, all: Partial<LocalFinding>[]) => {
    const of = { runId: uuid(run), at, commit };
    const id = uuid(100 + run);
    const findings = all.map((more, i): LocalFinding => ({
      ...{ ...of, id: `${id}.${i + 1}`, reviewer: id },
      ...{ type: "fix", text: "The list is empty.", ...more },
    }));
    store.addReview({ ...of, id }, "digest", findings);
  };
  const fixed = { kind: "fixed", at, commit } as const;
  const refused = { kind: "refused", at, reason: "It is asked." } as const;
  review(1, [
    ...[{}, { answer: fixed }, { answer: fixed }, { answer: refused }],
    ...[{ secret: true as const, answer: fixed }, { secret: true as const }],
    { secret: true, replacedAt: at },
    ...(["bug", "test", "improvement"] as const).map((kind) => ({
      ...{ kind, answer: fixed },
    })),
    { kind: "improvement", toRead: true },
    { kind: "improvement", toRead: true, askedAt: at },
    { kind: "improvement", toRead: true, askedAt: at, answer: fixed },
  ]);
  review(2, [{ answer: refused }]);
  review(3, []);
  const counts = store.counts();
  for (const run of [1, 2])
    assert.deepEqual(
      counts.get(uuid(run)),
      countFindings(store.findings(uuid(run))),
    );
  const { fixedImprovements, secrets, toRead } = counts.get(uuid(1))!;
  assert.deepEqual([fixedImprovements, secrets, toRead], [2, 2, 1]);
  // Without a finding, there is no row to count.
  assert.equal(counts.size, 2);
});

test("The texts of a report go away, and its state and its commit stay", (t) => {
  const path = join(folder("local"), "ducky.sqlite");
  const store = openLocal(path);
  t.after(() => store.close());
  const report = (id: number, run: number): LocalReport => ({
    ...{ id: uuid(id), runId: uuid(run), profile: "tester", at, commit },
    ...{ state: "partly", findings: 0 },
    checked: [{ what: "The order", how: "npm test", result: "It passes." }],
    notChecked: [{ what: "The page", why: "No browser." }],
    criteria: [{ number: 1, about: "The order", state: "met" }],
    told: [{ number: 1, line: 2, state: "met", proven: false }],
    said: [{ number: 1, kind: "bug", about: "The list is empty.", proof }],
    tests: { caught: 0, of: 1, notTried: 0 },
    bugs: [{ about: "The order is reversed" }],
    followed: [{ kind: "skill", from: "project", name: "start-plants" }],
    notFollowed: [{ rule: "Ask for a review", why: "Ducky forbids it." }],
  });
  const [first, other] = [report(10, 1), report(20, 2)];
  assert.equal(store.addReport(first, "one"), true);
  // The first one counts.
  assert.equal(store.addReport({ ...first, findings: 9 }, "two"), false);
  store.addReport(other, "other");
  assert.equal(store.reportDigest(first.id), "one");
  assert.deepEqual(store.reports(uuid(1)), [first]);
  const { bugs, checked, criteria, notChecked, said, ...others } = first;
  const { followed, notFollowed, ...head } = others;
  assert.ok(bugs && checked && criteria && notChecked && said);
  assert.ok(followed && notFollowed);
  assert.deepEqual(store.reportHeads().get(uuid(1)), [head]);
  assert.deepEqual(store.withText().toSorted(), [uuid(1), uuid(2)]);
  store.forget(uuid(1));
  assert.deepEqual(store.reports(uuid(1)), [head]);
  assert.deepEqual(store.reports(uuid(2)), [other]);
  assert.deepEqual(store.withText(), [uuid(2)]);
  assert.equal(store.reportDigest(first.id), "one");
});

test("No proof is left once the texts went away, and the kind stays", (t) => {
  const store = openLocal(join(folder("local"), "ducky.sqlite"));
  t.after(() => store.close());
  const of = { runId: uuid(1), at, commit };
  const id = uuid(10);
  store.addReview({ ...of, id }, "digest", [
    {
      ...{ ...of, id: id + ".1", reviewer: id, type: "fix" },
      ...{ text: "The list is empty.", kind: "bug", proof },
    },
  ]);
  store.forget(uuid(1));
  const [finding] = store.findings(uuid(1));
  assert.equal(finding.kind, "bug");
  assert.deepEqual([finding.text, finding.proof], [undefined, undefined]);
});

test("A report from before the proofs gives its criteria without a proof", (t) => {
  const path = join(folder("local"), "ducky.sqlite");
  const earlier = openLocal(path);
  const report: LocalReport = {
    ...{ id: uuid(10), runId: uuid(1), profile: "tester", at, commit },
    ...{ state: "checked", checked: [], notChecked: [] },
    criteria: [
      { number: 1, about: "The order", state: "met" },
      { number: 4, about: "The name", state: "not met" },
    ],
  };
  earlier.addReport(report, "one");
  earlier.addReport({ ...report, id: uuid(11), criteria: undefined }, "two");
  earlier.close();
  // The next release opens it.
  const store = openLocal(path);
  t.after(() => store.close());
  const told = [
    { number: 1, line: 1, state: "met", proven: false },
    { number: 4, line: 4, state: "not met", proven: false },
  ];
  const check = () => {
    const [old, none] = store.reportHeads().get(uuid(1))!;
    assert.deepEqual(old.told, told);
    assert.equal(none.told, undefined);
  };
  check();
  assert.deepEqual(store.reports(uuid(1))[0].criteria, report.criteria);
  // Its numbers stay without its texts.
  store.forget(uuid(1));
  assert.equal(store.reports(uuid(1))[0].criteria, undefined);
  check();
});

test("The last list of a workflow keeps its numbers once its texts went away", (t) => {
  const store = openLocal(join(folder("local"), "ducky.sqlite"));
  t.after(() => store.close());
  const code = { kind: "code", how: "a.ts", result: "It is there." } as const;
  const list: CheckProof = {
    ...{ runId: uuid(1), requestId: uuid(2), at, commit },
    rows: [
      {
        ...{ number: 2, about: "The order", state: "works" },
        ...{ from: uuid(3), of: 1, why: "Only a text changed." },
      },
      { number: 1, about: "The name", state: "works", proof: code },
      { number: 3, about: "The order again", sameAs: 2 },
    ],
  };
  store.saveProof({ ...list, rows: [] });
  store.saveProof(list);
  assert.deepEqual(store.proof(uuid(1)), list);
  assert.equal(store.proof(uuid(9)), undefined);
  const bare = {
    ...list,
    rows: [
      { number: 2, state: "works", from: uuid(3), of: 1 },
      { number: 1, state: "works", proven: true },
      { number: 3, sameAs: 2 },
    ],
  };
  assert.deepEqual(store.proofHeads(), new Map([[uuid(1), bare]]));
  assert.deepEqual(store.withText(), [uuid(1)]);
  store.forget(uuid(1));
  assert.deepEqual(store.proof(uuid(1)), bare);
  assert.deepEqual(store.withText(), []);
});

test("An older release reads a report with a proof", (t) => {
  const store = openLocal(join(folder("local"), "ducky.sqlite"));
  t.after(() => store.close());
  const other = { kind: "other", ...proof } as const;
  store.addReport(
    {
      ...{ id: uuid(10), runId: uuid(1), profile: "tester", at, commit },
      ...{ state: "checked", checked: [], notChecked: [] },
      criteria: [{ number: 1, about: "The order", state: "met", proof: other }],
      told: [{ number: 1, line: 1, state: "met", proven: true }],
    },
    "one",
  );
  // What release 30 of the format reads of a criterion.
  const before = z.object({
    ...{ id: z.uuid(), runId: z.uuid(), commit: z.string() },
    state: z.enum(["checked", "partly", "unchecked"]),
    criteria: z.array(
      z.object({
        ...{ number: z.number(), about: z.string() },
        state: z.enum(["met", "not met", "not checked"]),
      }),
    ),
  });
  const [report] = store.reports(uuid(1));
  const read = before.parse(JSON.parse(JSON.stringify(report)));
  assert.deepEqual(read.criteria, [
    { number: 1, about: "The order", state: "met" },
  ]);
});
