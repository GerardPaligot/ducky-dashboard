import "../testing/setup.ts";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mergeDaysOf, type MergedWork } from "./merge-days.ts";
import { mergeDays, type ProblemReason } from "./schema/merge-days.ts";

const zone = process.env.TZ;
before(() => {
  process.env.TZ = "Europe/Paris";
});
after(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

type Given = Parameters<typeof mergeDaysOf>[0];

// Without a zone, a time is one of the computer.
const at = (text: string) => new Date(text).toISOString();

const now = Date.parse(at("2026-06-20T15:00"));

const work = (id: number, time: string, ...pulls: number[]): MergedWork => ({
  ...{ taskId: "example/app#" + id, at: at(time) },
  pulls: (pulls.length ? pulls : [id]).map((number) => ({
    ...{ number, at: at(time) },
  })),
});

const caused = (pull: number): ProblemReason => ({
  kind: "caused",
  item: { pull },
});

const daysOf = (merged: MergedWork[], more: Partial<Given> = {}) =>
  mergeDays.parse(
    mergeDaysOf({
      ...{ merged, problems: new Map(), days: 7, now },
      since: "2026-01-01T00:00:00.000Z",
      checked: {
        ...{ from: "2026-01-01T00:00:00.000Z", failed: false },
        to: new Date(now).toISOString(),
      },
      ...more,
    }),
  );

const counts = ({ days }: ReturnType<typeof daysOf>) =>
  Object.fromEntries(
    days.flatMap((d) => (d.merges.length ? [[d.date, d.merges.length]] : [])),
  );

test("7 days touch 8 dates and 30 days 31, and the first is only a part", () => {
  const week = daysOf([]);
  assert.deepEqual([week.merged, week.problems], [0, 0]);
  assert.equal(week.atLeast, undefined);
  assert.deepEqual(
    week.days.map((d) => d.date),
    [13, 14, 15, 16, 17, 18, 19, 20].map((day) => "2026-06-" + day),
  );
  assert.deepEqual(
    week.days.map((d) => !!d.cut),
    [true, ...Array<boolean>(7).fill(false)],
  );
  assert.equal(daysOf([], { days: 30 }).days.length, 31);
});

test("Each merge is on its day of this computer, also around midnight", () => {
  const found = daysOf([
    work(1, "2026-06-17T23:59:59.999"),
    work(2, "2026-06-18T00:00"),
    work(3, "2026-06-18T12:00"),
    work(4, "2026-06-18T23:59"),
  ]);
  assert.deepEqual(counts(found), { "2026-06-17": 1, "2026-06-18": 3 });
  assert.equal(found.merged, 4);
  const [, , , , , { merges }] = found.days;
  assert.deepEqual(
    merges.map((m) => m.pull),
    [4, 3, 2],
  );
});

test("A task counts from the moment when the period starts, not from midnight", () => {
  const found = daysOf([
    work(1, "2026-06-13T14:59:59.999"),
    work(2, "2026-06-13T15:00"),
    // The clock of the code service is ahead.
    work(3, "2026-06-21T00:01"),
  ]);
  assert.deepEqual(counts(found), { "2026-06-13": 1, "2026-06-20": 1 });
  assert.equal(found.merged, 2);
});

test("A change of the clocks moves no merge and leaves no day out", () => {
  for (const [last, changed] of [
    ["2026-03-31", "2026-03-29"],
    ["2026-10-27", "2026-10-25"],
  ]) {
    const next = changed.slice(0, 8) + (Number(changed.slice(8)) + 1);
    const { days, merged } = daysOf(
      [
        work(1, changed + "T00:00"),
        work(2, changed + "T23:59"),
        work(3, next + "T00:00"),
      ],
      { now: Date.parse(at(last + "T12:00")) },
    );
    assert.equal(merged, 3);
    assert.equal(new Set(days.map((d) => d.date)).size, 8);
    assert.equal(days.at(-1)!.date, last);
    assert.deepEqual(
      [changed, next].map(
        (date) => days.find((d) => d.date === date)!.merges.length,
      ),
      [2, 1],
    );
  }
});

test("A day from before the records says so, also with a merge", () => {
  const { days } = daysOf([work(1, "2026-06-14T12:00")], {
    since: at("2026-06-16T10:00"),
  });
  assert.deepEqual(
    days.map((d) => d.recorded),
    ["none", "part", "none", "part", "all", "all", "all", "all"],
  );
});

test("One merge is one problem, with all its reasons and first in its day", () => {
  const reasons: ProblemReason[] = [
    { kind: "reverted", pull: 9 },
    { kind: "broke", commit: "a".repeat(40) },
  ];
  const found = daysOf(
    [
      work(1, "2026-06-18T10:00"),
      work(2, "2026-06-18T11:00"),
      // The same merge closed two tasks.
      work(3, "2026-06-18T10:00", 1),
    ],
    { problems: new Map([[1, reasons]]) },
  );
  assert.deepEqual([found.merged, found.problems], [3, 1]);
  assert.deepEqual(
    found.days[5].merges.map((m) => [m.pull, m.reasons.length]),
    [
      [1, 2],
      [1, 2],
      [2, 0],
    ],
  );
});

test("A task merged twice counts on its last merge, and keeps the problem of the first", () => {
  const twice: MergedWork = {
    ...{ taskId: "example/app#1", at: at("2026-06-18T10:00") },
    pulls: [
      { number: 6, at: at("2026-06-18T10:00") },
      { number: 5, at: at("2026-06-15T10:00") },
      { number: 4, at: at("2026-06-14T10:00") },
      { number: 3, at: at("2026-06-01T10:00") },
    ],
  };
  const found = daysOf([twice], {
    problems: new Map([
      [5, [caused(9)]],
      [3, [caused(8)]],
    ]),
  });
  assert.deepEqual([found.merged, found.problems], [1, 1]);
  assert.deepEqual(
    found.days.flatMap((d) =>
      d.merges.map((m) => [d.date, m.pull, m.counted, m.reasons.length]),
    ),
    [
      ["2026-06-15", 5, false, 1],
      ["2026-06-18", 6, true, 0],
    ],
  );
});

test("The problem of a merge without a known time stays with its task", () => {
  const found = daysOf(
    [
      {
        ...{ taskId: "example/app#1", at: at("2026-06-18T10:00") },
        pulls: [{ number: 6, at: at("2026-06-18T10:00") }, { number: 5 }],
      },
    ],
    { problems: new Map([[5, [caused(9)]]]) },
  );
  assert.deepEqual(found.days[5].merges[0].reasons, [caused(9)]);
  assert.equal(found.problems, 1);
  assert.equal(found.atLeast, undefined);
});

test("Without a check of every merge, the number of problems is the least", () => {
  const one = work(1, "2026-06-18T10:00");
  const [from, to] = [at("2026-06-14T00:00"), at("2026-06-19T00:00")];
  const isLeast = (merged: MergedWork[], checked: Given["checked"]) =>
    !!daysOf(merged, { checked }).atLeast;
  const read = { from, to, failed: false };
  assert.equal(isLeast([one], read), false);
  assert.equal(isLeast([], undefined), true);
  assert.equal(isLeast([], { ...read, failed: true }), true);
  assert.equal(isLeast([{ ...one, pulls: [] }], read), true);
  assert.equal(isLeast([{ ...one, pulls: [{ number: 1 }] }], read), true);
  assert.equal(isLeast([work(1, "2026-06-13T20:00")], read), true);
  assert.equal(isLeast([work(1, "2026-06-19T10:00")], read), true);
  // It is not in these days.
  assert.equal(isLeast([work(1, "2026-06-01T10:00")], read), false);
  assert.equal(isLeast([{ ...one, pulls: [] }], "yours"), false);
});

test("Without a code service, a problem belongs to its task", () => {
  const found = daysOf(
    [
      { ...work(1, "2026-06-18T10:00"), pulls: [] },
      { ...work(2, "2026-06-18T10:00"), pulls: [] },
    ],
    {
      checked: "yours",
      problems: new Map([
        [
          "example/app#1",
          [{ kind: "caused", item: { taskId: "example/app#2" } }],
        ],
      ]),
    },
  );
  assert.deepEqual([found.merged, found.problems], [2, 1]);
});
