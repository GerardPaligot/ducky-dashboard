import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { countFindings } from "../../shared/local.ts";
import { type LocalFinding } from "../../shared/schema/local.ts";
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
    said: [{ number: 1, kind: "bug", about: "The list is empty.", proof }],
    tests: { caught: 0, of: 1, notTried: 0 },
    bugs: [{ about: "The order is reversed" }],
  });
  const [first, other] = [report(10, 1), report(20, 2)];
  assert.equal(store.addReport(first, "one"), true);
  // The first one counts.
  assert.equal(store.addReport({ ...first, findings: 9 }, "two"), false);
  store.addReport(other, "other");
  assert.equal(store.reportDigest(first.id), "one");
  assert.deepEqual(store.reports(uuid(1)), [first]);
  const { bugs, checked, criteria, notChecked, said, ...head } = first;
  assert.ok(bugs && checked && criteria && notChecked && said);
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
