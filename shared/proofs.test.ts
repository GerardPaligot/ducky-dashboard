import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countRows,
  keptRows,
  linesFor,
  problemsOfList,
  problemsOfProof,
  proofLabel,
  proofRows,
  toldOf,
  whyNoMerge,
  whyNoMergeNow,
  type ListFacts,
  type ListInput,
} from "./proofs.ts";
import {
  checkProof,
  criterionProof,
  mostLines,
  sentRows,
  type CriterionProof,
  type SentRow,
} from "./schema/proofs.ts";
import { type ProfileId } from "./schema/profiles.ts";
import {
  localReport,
  reportHead,
  sentReport,
  type Criterion,
  type LocalReport,
} from "./schema/reports.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const old = "a".repeat(40);
const now = "b".repeat(40);

const tried = { way: "run", how: "npm test", result: "It passes." } as const;
const other: CriterionProof = { kind: "other", ...tried };
const range = { middle: 2, min: 1, max: 3 };

const kinds: CriterionProof[] = [
  { kind: "bug", ...tried, before: "It fails." },
  { kind: "bug", ...tried, notSeenBefore: "It needs a slow network." },
  {
    ...{ kind: "speed", ...tried, unit: "ms", runs: 5 },
    ...{ before: range, after: range },
  },
  { kind: "data", ...tried, unit: "rows", before: 3, after: 3, errors: 0 },
  { kind: "screen", ...tried, images: ["Home"] },
  { kind: "screen", ...tried, images: [], video: true },
  { kind: "goal", goal: "Start time" },
  { kind: "code", how: "docs/guide.md", result: "It says so." },
  other,
];

const says = (
  number: number,
  about: string,
  state: Criterion["state"] = "met",
  proof: CriterionProof | undefined = state === "not checked"
    ? undefined
    : other,
): Criterion => ({ number, about, state, proof });

const bare = (number: number, about: string, state: Criterion["state"]) => ({
  ...{ number, about, state },
});

// The reports of one workflow as Ducky takes them, one after the other.
function work(fixed: string[] = []) {
  const input = { reports: [] as LocalReport[], fixed } as ListInput & {
    reports: LocalReport[];
  };
  let minute = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString();
  return {
    input,
    list: () => proofRows(input),
    report(
      criteria: Criterion[],
      { commit = now, profile = "tester" as ProfileId } = {},
      // The list that the bot got, when another report came since.
      seen = proofRows(input),
    ) {
      const id = uuid(100 + input.reports.length);
      input.reports.push({
        ...{ id, runId: uuid(1), profile, at: at(), commit },
        ...{ state: "checked", criteria },
        told: toldOf(criteria, linesFor(criteria, seen, fixed)),
      });
      return id;
    },
    answer(rows: SentRow[], commit = now) {
      input.last = {
        ...{ runId: uuid(1), requestId: uuid(2), at: at(), commit },
        rows: keptRows(rows, proofRows(input), fixed),
      };
    },
    states: () => proofRows(input).rows.map((r) => [r.number, r.state]),
  };
}

const at = (problems: { at: string }[]) => problems.map((p) => p.at);

test("Each kind of proof needs its facts", () => {
  for (const proof of kinds) {
    assert.deepEqual(criterionProof.parse(proof), proof);
    for (const name of Object.keys(proof)) {
      const { [name as "kind"]: _, ...rest } = proof;
      const isWhole = criterionProof.safeParse(rest).success;
      // What can be absent is checked with the rest of the report.
      assert.equal(
        isWhole,
        /^(before|notSeenBefore|video)$/.test(name) &&
          proof.kind !== "speed" &&
          proof.kind !== "data",
        `${proof.kind} ${name}`,
      );
    }
  }
  assert.ok(
    !criterionProof.safeParse({ kind: "ci", check: "a", how: "b" }).success,
  );
});

test("Ducky says what is missing in the proof of a report", () => {
  const goals = [
    {
      ...{ goal: "Start time", before: 3, after: 2, unit: "s", base: old },
    },
  ];
  const problems = (proof: CriterionProof, more = {}) =>
    at(
      problemsOfProof({
        ...{ criteria: [says(1, "One", "met", proof)], goals, ...more },
      }),
    );
  for (const proof of kinds) assert.deepEqual(problems(proof), []);
  const cases: [CriterionProof, string][] = [
    [{ kind: "bug", ...tried }, "before"],
    [{ kind: "bug", ...tried, before: "a", notSeenBefore: "b" }, "before"],
    [
      {
        ...{ kind: "speed", ...tried, unit: "ms", runs: 5, before: range },
        after: { middle: 4, min: 1, max: 3 },
      },
      "after",
    ],
    [{ kind: "screen", ...tried, images: [] }, "images"],
    [{ kind: "goal", goal: "Another" }, "goal"],
  ];
  for (const [proof, name] of cases)
    assert.deepEqual(problems(proof), ["criteria.0.proof." + name]);
  assert.deepEqual(
    problems(
      { kind: "goal", goal: "Start time" },
      {
        goals: [{ ...goals[0], after: null, why: "It does not start." }],
      },
    ),
    ["criteria.0.proof.goal"],
  );
});

test("The criteria of a report have their own numbers and words", () => {
  const problems = (criteria: Criterion[], fixed: string[] = []) =>
    at(problemsOfProof({ criteria }, fixed));
  assert.deepEqual(problems([says(1, "One"), says(1, "Two")]), [
    "criteria.1.number",
  ]);
  assert.deepEqual(problems([says(1, "One"), says(2, " one")]), [
    "criteria.1.about",
  ]);
  assert.deepEqual(problems([says(1, "One", "not checked", other)]), [
    "criteria.0.proof",
  ]);
  assert.deepEqual(problems([says(3, "One")], ["a", "b"]), [
    "criteria.0.number",
  ]);
  assert.deepEqual(problems([says(3, "One")]), []);
});

test("A criterion without a proof is not checked, whatever a bot says", () => {
  const w = work();
  w.report([
    bare(1, "One", "met"),
    bare(2, "Two", "not met"),
    bare(3, "Three", "not checked"),
    says(4, "Four"),
  ]);
  const { rows } = w.list();
  assert.deepEqual(w.states(), [
    [1, "not checked"],
    [2, "not checked"],
    [3, "not checked"],
    [4, "works"],
  ]);
  assert.match(rows[0].why!, /says that it works, without a proof/);
  assert.match(rows[1].why!, /says that it does not work, without a proof/);
  assert.equal(rows[2].why, undefined);
});

test("The latest bot says why a line is not checked", () => {
  const w = work();
  const why = () => w.list().rows[0].why;
  w.report([says(1, "The order", "not checked")]);
  assert.equal(why(), undefined);
  w.report([bare(1, "The order", "met")]);
  assert.match(why()!, /says that it works, without a proof/);
  // It says nothing about why.
  w.report([says(1, "The order", "not checked")]);
  assert.match(why()!, /says that it works, without a proof/);
});

test("The state of a line follows the proofs, by commit and by who gave them", () => {
  const author = { profile: "auto" as const };
  const then = { commit: old };
  const state = (...reports: [Criterion["state"], object?, boolean?][]) => {
    const w = work();
    for (const [state, more, hasProof = true] of reports)
      w.report(
        [hasProof ? says(1, "One", state) : bare(1, "One", state)],
        more,
      );
    const [row] = w.list().rows;
    return [row.state, row.alone];
  };
  assert.deepEqual(state(["met", author]), ["works", true]);
  // On one commit, a failure stays, and the author replaces nobody else.
  assert.deepEqual(state(["not met"], ["met"]), ["does not work", false]);
  assert.deepEqual(state(["met"], ["not met"]), ["does not work", false]);
  assert.deepEqual(state(["met"], ["not met", author]), ["works", false]);
  assert.deepEqual(state(["met", author], ["met"]), ["works", false]);
  // A later commit can change both.
  assert.deepEqual(state(["not met", then], ["met"]), ["works", false]);
  assert.deepEqual(state(["not met", then], ["met", author]), ["works", true]);
  assert.deepEqual(state(["met", then], ["not met", author]), [
    ...["does not work", true],
  ]);
  // Without a proof, only a failure of another commit counts.
  assert.equal(state(["met"], ["not met", {}, false])[0], "works");
  assert.equal(state(["met", then], ["met", {}, false])[0], "works");
  assert.equal(state(["met", then], ["not met", {}, false])[0], "not checked");
});

test("The words join the proofs of two bots, and never the number", () => {
  const w = work();
  w.report([says(1, "The order"), says(2, "The name")]);
  w.report([says(1, "The name "), says(2, "the  Order", "not met")]);
  assert.deepEqual(w.states(), [
    [1, "does not work"],
    [2, "works"],
  ]);
  assert.deepEqual(
    w.list().rows.map((r) => r.proofs.map((p) => p.of)),
    [
      [2, 1],
      [1, 2],
    ],
  );
});

test("The same number with other words is another line", () => {
  const w = work();
  // A nested list that two bots count in different ways, at the same time.
  const seen = w.list();
  w.report([says(1, "The list"), says(2, "Its order")], {}, seen);
  w.report([
    says(1, "The list"),
    says(2, "Its name", "not met"),
    says(3, "Its color"),
    bare(7, "Its size", "not checked"),
  ]);
  const rows = w.list().rows.toSorted((a, b) => a.number - b.number);
  assert.deepEqual(
    rows.map((r) => [r.number, r.about, r.state]),
    [
      [1, "The list", "works"],
      [2, "Its order", "works"],
      [3, "Its color", "works"],
      [7, "Its size", "not checked"],
      // 3 and 7 are of other criteria of this report.
      [8, "Its name", "does not work"],
    ],
  );
});

test("A new line has a number that an answer can name", () => {
  const w = work();
  w.report([says(100, "One"), says(1, "Two")]);
  assert.deepEqual(
    linesFor([says(100, "Three"), says(2, "Four")], w.list()),
    [3, 2],
  );
});

test("A list of a final check replaces the one before, and later reports go on", () => {
  const w = work();
  const from = w.report([
    says(1, "One"),
    says(2, "Two", "not met"),
    says(3, "One again"),
    bare(4, "Four", "not checked"),
  ]);
  const own = { kind: "code", how: "a.ts", result: "It is there." } as const;
  w.answer([
    { number: 1, about: "Other words", state: "works", from, of: 3 },
    { number: 2, about: "Two", state: "works", proof: own },
    { number: 3, sameAs: 1 },
    { number: 4, about: "Four", state: "not checked", why: "On a phone." },
    { number: 5, about: "Five", state: "does not work", why: "It is gone." },
  ]);
  const { removed, rows } = w.list();
  assert.deepEqual(w.states(), [
    [5, "does not work"],
    [4, "not checked"],
    [1, "works"],
    [2, "works"],
  ]);
  const [, , one, two] = rows;
  // Its words stay those that the proofs are about.
  assert.deepEqual([one.about, one.of, one.by?.profile], ["One", 3, "tester"]);
  assert.deepEqual(
    one.proofs.map((p) => p.about),
    ["One again", "One"],
  );
  assert.deepEqual([two.proof, two.commit], [own, now]);
  assert.deepEqual(removed, [{ number: 3, about: "One again", sameAs: 1 }]);
  // The words of a removed line lead to the line that took its place.
  const later = "c".repeat(40);
  w.report([says(9, "One again", "not met"), says(3, "Six")], {
    commit: later,
  });
  assert.deepEqual(w.states(), [
    [1, "does not work"],
    [5, "does not work"],
    [4, "not checked"],
    [2, "works"],
    [6, "works"],
  ]);
  // The next list does not name it, and the line stays removed.
  w.answer(
    w.list().rows.map(({ about, number }) => ({
      ...{ number, about: about!, state: "not checked", why: "No time." },
    })),
    later,
  );
  assert.deepEqual(linesFor([says(3, "One again")], w.list()), [1]);
});

test("Work without a task has only its own criteria", () => {
  const w = work(["The cause", "The checks"]);
  assert.deepEqual(w.states(), [
    [1, "not checked"],
    [2, "not checked"],
  ]);
  w.report([says(2, "Other words")]);
  const [, row] = w.list().rows;
  assert.deepEqual([row.number, row.about], [2, "The checks"]);
  assert.deepEqual(w.states(), [
    [1, "not checked"],
    [2, "works"],
  ]);
});

test("The criteria of work without a task keep their numbers and their words", () => {
  const fixed = ["The cause is named", "The check passes"];
  const w = work(fixed);
  w.report([says(2, "It passes now")]);
  w.answer([
    { number: 1, about: "Mine", state: "not checked", why: "No time." },
    { number: 2, about: "Mine", state: "works", from: uuid(100), of: 2 },
  ]);
  // Also once the texts are gone.
  for (const row of w.input.last!.rows) delete row.about;
  assert.deepEqual(
    w.list().rows.map((r) => [r.number, r.about, r.state]),
    [
      [1, fixed[0], "not checked"],
      [2, fixed[1], "works"],
    ],
  );
});

test("The counts and the label say the same as the list", () => {
  const label = (proven: number, failed: number, unchecked: number) =>
    proofLabel({ proven, failed, unchecked });
  assert.equal(label(0, 0, 0), "No proof yet");
  assert.equal(label(8, 0, 0), "8 of 8 proven");
  assert.equal(label(7, 0, 1), "7 of 8 proven · 1 not checked");
  assert.equal(
    label(5, 1, 2),
    "5 of 8 proven · 1 does not work · 2 not checked",
  );
  assert.equal(label(0, 2, 0), "0 of 2 proven · 2 do not work");
});

test("The heads give the same counts as the whole reports", () => {
  const w = work();
  w.report([says(1, "One"), says(2, "Two", "not met"), says(3, "Three")]);
  w.answer([
    { number: 1, about: "One", state: "works", from: uuid(100), of: 1 },
    { number: 2, about: "Two", state: "does not work", why: "It is gone." },
    { number: 3, sameAs: 1 },
  ]);
  w.report([
    ...[says(1, "Three", "not met"), bare(2, "Two", "met")],
    bare(3, "Four", "not met"),
  ]);
  const { last, reports } = w.input;
  const heads = proofRows({
    reports: reports.map((r) => reportHead.parse(r)),
    last: {
      ...last!,
      rows: last!.rows.map(({ about: _, ...row }) => {
        if ("state" in row) delete row.why;
        return row;
      }),
    },
  });
  assert.deepEqual(countRows(heads.rows), countRows(w.list().rows));
  assert.deepEqual(countRows(heads.rows), {
    ...{ proven: 0, failed: 1, unchecked: 2 },
  });
});

test("Without a proof, a bot takes the place only of what has none", () => {
  const code = { kind: "code", how: "a.ts", result: "It is gone." } as const;
  for (const [own, state, expected] of [
    [undefined, "met", "not checked"],
    [undefined, "not checked", "does not work"],
    [code, "met", "does not work"],
  ] as const) {
    const w = work();
    w.answer([
      {
        ...{ number: 1, about: "One", state: "does not work", why: "No." },
        ...(own && { proof: own }),
      },
    ]);
    w.report([bare(1, "One", state)], { commit: "c".repeat(40) });
    assert.deepEqual(w.states(), [[1, expected]]);
    if (!own) continue;
    // The same once the texts are gone.
    w.input.last!.rows = [{ number: 1, state: "does not work", proven: true }];
    assert.deepEqual(w.states(), [[1, expected]]);
  }
});

test("An answer can have a row for every line that a list can have", () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...{ number: i + 1, about: "One", state: "not checked" },
    }));
  assert.ok(sentRows.safeParse(rows(mostLines)).success);
  assert.ok(!sentRows.safeParse(rows(mostLines + 1)).success);
  const w = work();
  for (const part of [0, 1])
    w.report(Array.from({ length: 50 }, (_, i) => says(i + 1, `${part} ${i}`)));
  assert.equal(w.list().rows.at(-1)!.number, mostLines);
  // The words that it has need no new line.
  assert.deepEqual(linesFor([says(7, "1 49")], w.list()), [mostLines]);
  assert.deepEqual(linesFor([says(7, "New")], w.list()), [mostLines + 1]);
});

test("Without a list in the answer, the current one holds back a merge", () => {
  const w = work();
  const now = () => at(whyNoMergeNow(w.list(), w.input.last));
  assert.deepEqual(now(), []);
  w.report([bare(1, "One", "met"), bare(2, "Two", "not checked")]);
  // No proof and no list yet.
  assert.deepEqual(now(), []);
  w.report([says(1, "One", "not met")]);
  assert.deepEqual(now(), ["proof.0.state", "proof.1.why"]);
  w.answer([
    { number: 1, about: "One", state: "does not work", why: "It is gone." },
    { number: 2, about: "Two", state: "not checked", why: "On a phone." },
  ]);
  assert.deepEqual(now(), ["proof.0.state"]);
  w.report([says(1, "One")], { commit: old });
  assert.deepEqual(now(), []);
  // What a bot only says is no reason.
  w.report([bare(3, "Three", "met")]);
  assert.deepEqual(now(), ["proof.1.why"]);
});

test("A report and a list from before still parse", () => {
  const before = {
    ...{
      id: uuid(3),
      runId: uuid(1),
      profile: "tester",
      at: "2026-01-01T00:00:00.000Z",
    },
    ...{ commit: old, state: "checked", checked: [], notChecked: [] },
    criteria: [bare(1, "One", "met")],
  };
  const report = localReport.parse(before);
  assert.deepEqual(countRows(proofRows({ reports: [report] }).rows), {
    ...{ proven: 0, failed: 0, unchecked: 1 },
  });
  assert.ok(
    checkProof.safeParse({
      ...{ runId: uuid(1), requestId: uuid(2), at: before.at, commit: old },
      rows: [{ number: 1, state: "works", from: uuid(3), of: 1, later: true }],
    }).success,
  );
});

test("The criteria do not count in the length of a report, and have their own", () => {
  const report = (size: number) => ({
    ...{ commit: now, notChecked: [] },
    checked: [{ what: "a", how: "b", result: "c" }],
    criteria: Array.from({ length: size }, (_, i) =>
      says(i + 1, "x".repeat(290), "met", {
        ...{ kind: "code", how: "y".repeat(290), result: "z" },
      }),
    ),
  });
  assert.ok(sentReport.safeParse(report(30)).success);
  const { error } = sentReport.safeParse(report(60));
  assert.match(error!.issues[0].message, /`criteria` has at most 24000/);
});

// One line that works, one that fails and one that nobody checked.
function known() {
  const w = work();
  const from = w.report([
    ...[says(1, "One"), says(2, "Two", "not met")],
    bare(3, "Three", "not checked"),
  ]);
  const then = w.report([says(4, "Four")], { commit: old });
  const right: SentRow[] = [
    { number: 1, about: "One", state: "works", from, of: 1 },
    { number: 2, about: "Two", state: "does not work", from, of: 2 },
    { number: 3, about: "Three", state: "not checked" },
    {
      ...{ number: 4, about: "Four", state: "works", from: then, of: 1 },
      ...{ of: 4, why: "Only a text changed since." },
    },
  ];
  const facts: ListFacts = {
    ...{ list: w.list(), commit: now },
    ci: [
      { name: "Tests", status: "passed" },
      { name: "Lint", status: "failed" },
    ],
  };
  const problems = (more: SentRow[], facts2: Partial<ListFacts> = {}) =>
    at(
      problemsOfList(
        right.map((r) => more.find((m) => m.number === r.number) ?? r),
        { ...facts, ...facts2 },
      ),
    );
  return { from, then, right, facts, problems };
}

test("Ducky refuses a list that its reports contradict", () => {
  const { from, facts, problems, right, then } = known();
  assert.deepEqual(problems([]), []);
  assert.ok(sentRows.safeParse(right).success);
  const one = { number: 1, about: "One", state: "works" } as const;
  const code = { kind: "code", how: "a", result: "b" } as const;
  const ci = (check: string) => ({ kind: "ci" as const, check, how: "a" });
  const cases: [SentRow, string[]][] = [
    [one, ["proof.0.proof"]],
    [{ ...one, from }, ["proof.0.of"]],
    [{ ...one, of: 1, proof: code }, ["proof.0.from"]],
    [{ ...one, from, of: 9 }, ["proof.0.from"]],
    // A report without a proof for it.
    [{ ...one, from, of: 3 }, ["proof.0.from"]],
    [{ ...one, from: uuid(99), of: 1 }, ["proof.0.from"]],
    [{ ...one, from, of: 2 }, ["proof.0.state"]],
    [{ ...one, from: then, of: 4 }, ["proof.0.why"]],
    [{ ...one, proof: code }, []],
    [{ ...one, proof: ci("Tests") }, []],
    [{ ...one, proof: ci("Lint") }, ["proof.0.proof.check"]],
    [{ ...one, proof: ci("None") }, ["proof.0.proof.check"]],
    [{ ...one, state: "does not work" }, ["proof.0.why"]],
    [{ ...one, state: "does not work", from, of: 1 }, ["proof.0.why"]],
    [{ ...one, state: "does not work", from, of: 2 }, []],
    [{ ...one, state: "does not work", why: "It is gone." }, []],
    [{ ...one, state: "not checked", from, of: 1 }, ["proof.0.state"]],
    [{ ...one, state: "not checked", proof: code }, ["proof.0.state"]],
  ];
  for (const [row, expected] of cases)
    assert.deepEqual(problems([row]), expected, JSON.stringify(row));
  const byCi = { ...one, proof: ci("Tests") };
  assert.deepEqual(problems([byCi], { ci: "none" }), ["proof.0.proof"]);
  assert.deepEqual(problems([byCi], { ci: "unread" }), []);
  assert.deepEqual(problems([byCi], { ci: undefined }), [
    "proof.0.proof.check",
  ]);
  const whole = (rows: SentRow[]) => at(problemsOfList(rows, facts));
  assert.deepEqual(whole(right.slice(1)), ["proof"]);
  assert.deepEqual(whole([...right, right[0]]), ["proof.4.number"]);
});

test("A proof of this commit that fails stands until a bot proves the opposite", () => {
  const { facts, from, problems } = known();
  const two = { number: 2, about: "Two" } as const;
  const code = { kind: "code", how: "a", result: "b" } as const;
  const state = ["proof.1.state"];
  const hidden: SentRow[] = [
    { ...two, state: "not checked", why: "No time." },
    { ...two, state: "works", proof: code },
    { ...two, state: "works", proof: { kind: "ci", check: "Tests", how: "a" } },
    // It works in an older commit.
    { ...two, state: "works", from: uuid(101), of: 4, why: "The same." },
    // The failing one itself.
    { ...two, state: "works", from, of: 2 },
  ];
  for (const row of hidden)
    assert.deepEqual(problems([row]), state, JSON.stringify(row));
  assert.deepEqual(problems([{ ...two, state: "works", from, of: 1 }]), []);
  const list = structuredClone(facts.list);
  list.rows.find((r) => r.number === 2)!.proofs[0].commit = old;
  assert.deepEqual(problems([hidden[0]], { list }), []);
  assert.deepEqual(problems([hidden[1]], { list }), []);
});

test("A line that does not work is never removed", () => {
  const { problems, right, facts } = known();
  assert.deepEqual(problems([{ number: 3, sameAs: 1 }]), []);
  assert.deepEqual(problems([{ number: 2, sameAs: 1 }]), ["proof.1.sameAs"]);
  assert.deepEqual(problems([{ number: 3, sameAs: 3 }]), ["proof.2.sameAs"]);
  assert.deepEqual(problems([{ number: 3, sameAs: 9 }]), ["proof.2.sameAs"]);
  // The other one is removed too.
  assert.deepEqual(
    problems([
      { number: 3, sameAs: 4 },
      { number: 4, sameAs: 1 },
    ]),
    ["proof.2.sameAs"],
  );
  assert.deepEqual(
    problems([{ number: 3, sameAs: 1 }], { fixed: ["a", "b", "c", "d"] }),
    ["proof.2.sameAs"],
  );
  // Its row can say that it works, and a proof about this commit still says no.
  const list = structuredClone(facts.list);
  const line = list.rows.find((r) => r.number === 2)!;
  line.state = "works";
  assert.deepEqual(problems([{ number: 2, sameAs: 1 }], { list }), [
    "proof.1.sameAs",
  ]);
  line.proofs[0].commit = old;
  assert.deepEqual(problems([{ number: 2, sameAs: 1 }], { list }), []);
  // A final check said it, or a proof about another commit.
  line.state = "does not work";
  assert.deepEqual(problems([{ number: 2, sameAs: 1 }], { list }), [
    "proof.1.sameAs",
  ]);
  assert.deepEqual(
    at(
      problemsOfList(
        [...right, { number: 5, about: "Five", state: "not checked" }],
        { ...facts, fixed: ["a", "b", "c", "d"] },
      ),
    ),
    ["proof.4.number"],
  );
});

test("A merge needs a list without a failure or a hole that nobody explains", () => {
  const { from } = known();
  const one: SentRow = { number: 1, about: "A", state: "works", from, of: 1 };
  const hole: SentRow = { number: 3, about: "C", state: "not checked" };
  assert.deepEqual(at(whyNoMerge()), ["proof"]);
  assert.deepEqual(at(whyNoMerge([])), ["proof"]);
  assert.deepEqual(whyNoMerge([one, { number: 2, sameAs: 1 }]), []);
  assert.match(whyNoMerge([one, hole])[0].problem, /^Criterion 3 is not chec/);
  assert.deepEqual(whyNoMerge([{ ...hole, why: "On a phone." }]), []);
  assert.match(
    whyNoMerge([{ ...hole, state: "does not work", why: "It is gone." }])[0]
      .problem,
    /^Criterion 3 does not work, so the answer cannot be merge/,
  );
});
