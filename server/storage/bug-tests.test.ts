import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { markedId } from "../../shared/bug-tests.ts";
import { type BugTest } from "../../shared/schema/bug-tests.ts";
import { openBugTests } from "./bug-tests.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-01-10T10:00:00.000Z";
const label = (n: number) => "f-" + String(n).padStart(8, "0");

const job = (n: number) => ({ id: uuid(n), state: "sent" as const });

const record = (n: number, more: Partial<BugTest> = {}): BugTest => ({
  ...{ id: uuid(n), projectId: uuid(1), botId: uuid(2), use: "reviewer" },
  createdAt: at,
  versions: [
    {
      settings: {
        ...{ orchestrator: "paseo", account: "work", provider: "claude" },
      },
      instructions: "",
    },
  ],
  cases: [
    {
      ...{ pull: 7, commit: "a".repeat(40), start: "b".repeat(40) },
      bugs: [
        { id: "B1", findings: ["one"], text: { text: "Invented bug." } },
        { id: "B2", findings: ["2"], comment: 2 },
      ],
      reviews: [
        {
          ...job(n * 10),
          found: [1, 2].map((i) => ({
            ...{ label: label(i), type: "fix" as const, file: "a.ts", line: i },
            text: `Invented finding ${i}.`,
            proof: { way: "code" as const, how: "Read it.", result: "Wrong." },
          })),
        },
      ],
      comparison: job(n * 10 + 1),
      rows: [{ labels: [label(1)] }, { labels: [label(2)] }],
    },
  ],
  state: { kind: "done", at },
  ...more,
});

const findings = (test: BugTest) => test.cases[0].reviews[0].found!;

test("A change reads and writes in one step, and only a running test is running", () => {
  const store = openBugTests(":memory:");
  store.add(record(3, { state: { kind: "running" } }));
  store.add(record(4));
  assert.deepEqual(
    store.running().map((t) => t.id),
    [uuid(3)],
  );
  assert.deepEqual(
    store.of(uuid(1)).map((t) => t.id),
    [uuid(4), uuid(3)],
  );
  const changed = store.change(uuid(3), (known) => ({
    ...known,
    state: { kind: "stopped", at, reason: "You stopped it." },
  }));
  assert.equal(changed!.state.kind, "stopped");
  assert.deepEqual(store.running(), []);
  assert.equal(
    store.change(uuid(3), () => undefined),
    undefined,
  );
  assert.deepEqual(store.get(uuid(3)), changed);
  // An error in the middle changes nothing, and the next change still works.
  assert.throws(() =>
    store.change(uuid(3), () => {
      throw Error("broken");
    }),
  );
  assert.ok(store.change(uuid(3), (known) => ({ ...known, dropped: true })));
  store.close();
});

test("A bug that is taken out can come back, and only in its own checkout", () => {
  const store = openBugTests(":memory:");
  store.takeOut("/a", 7, ["1", "2"]);
  store.takeOut("/a", 7, ["1"]);
  assert.deepEqual([...store.takenOut("/a")].sort(), ["1", "2"]);
  assert.deepEqual([...store.takenOut("/b")], []);
  store.putBack("/a", 7, ["1", "2"]);
  assert.deepEqual([...store.takenOut("/a")], []);
  store.close();
});

test("The texts of an old test go, and its numbers stay", () => {
  const store = openBugTests(":memory:");
  store.add(record(3));
  store.add(record(4, { state: { kind: "running" } }));
  store.add(record(5, { state: { kind: "done", at: "2026-06-01T10:00:00Z" } }));
  const [running, recent] = [store.get(uuid(4)), store.get(uuid(5))];
  store.forgetTexts("2026-05-01T00:00:00.000Z");
  const old = store.get(uuid(3))!;
  assert.equal(JSON.stringify(old).includes("Invented"), false);
  assert.equal(JSON.stringify(old).includes("a.ts"), false);
  assert.equal(JSON.stringify(old).includes("Read it."), false);
  assert.deepEqual(old.cases[0].bugs, [
    { id: "B1", findings: ["one"], textRemoved: true },
    { id: "B2", findings: ["2"], comment: 2 },
  ]);
  assert.deepEqual(
    findings(old).map((f) => [f.label, f.type]),
    [1, 2].map((i) => [label(i), "fix"]),
  );
  assert.equal(old.cases[0].rows!.length, 2);
  assert.deepEqual(store.get(uuid(4)), running);
  assert.deepEqual(store.get(uuid(5)), recent);
  store.close();
});

test("The text of a marked bug stays in each test, until the owner takes it out", () => {
  const store = openBugTests(":memory:");
  const marked = record(3);
  findings(marked)[0].marked = true;
  store.add(marked);
  const id = markedId(uuid(3), label(1));
  const copy = record(4);
  copy.cases[0].bugs = [
    { id: "B1", findings: [id], text: { text: "Invented finding 1." } },
  ];
  store.add(copy);
  const later = "2026-05-01T00:00:00.000Z";
  store.forgetTexts(later);
  assert.deepEqual(
    findings(store.get(uuid(3))!).map((f) => f.text),
    ["Invented finding 1.", undefined],
  );
  assert.equal(
    store.get(uuid(4))!.cases[0].bugs[0].text!.text,
    "Invented finding 1.",
  );
  store.takeOut("/a", 7, [id]);
  store.forgetTexts(later);
  assert.equal(findings(store.get(uuid(3))!)[0].text, undefined);
  assert.equal(findings(store.get(uuid(3))!)[0].marked, true);
  assert.deepEqual(store.get(uuid(4))!.cases[0].bugs[0], {
    ...{ id: "B1", findings: [id], textRemoved: true },
  });
  store.close();
});
