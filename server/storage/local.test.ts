import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { countFindings } from "../../shared/local.ts";
import { type LocalFinding } from "../../shared/schema/local.ts";
import { folder } from "../../testing/folder.ts";
import { openLocal } from "./local.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-01-02T00:00:00.000Z";
const commit = "a".repeat(40);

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
  ]);
  review(2, [{ answer: refused }]);
  review(3, []);
  const counts = store.counts();
  for (const run of [1, 2])
    assert.deepEqual(
      counts.get(uuid(run)),
      countFindings(store.findings(uuid(run))),
    );
  assert.equal(counts.get(uuid(1))!.secrets, 2);
  // Without a finding, there is no row to count.
  assert.equal(counts.size, 2);
});
