import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Findings } from "../shared/findings.ts";
import { type FindingKind } from "../shared/schema/finding-kinds.ts";
import { type Run } from "../shared/schema/workflows.ts";
import {
  followImproved,
  foundIn,
  giveBack,
  improvedOnce,
  resumeImproved,
} from "./improvements.ts";
import { type Facts, type Turn } from "./workflows-types.ts";
import { uuid } from "./workflows.fixture.ts";

const [launch, at] = [uuid(1), "2026-01-02T00:00:00.000Z"];
const [now, before] = ["b".repeat(40), "a".repeat(40)];
const next = { review: [{ requestId: launch }] } as unknown as Run["next"];
const asked = { requestId: uuid(3), at, findings: [launch + ".1"] };

const aRun = (more: Partial<Run>) =>
  ({ next, state: { kind: "waiting", step: "fix" }, ...more }) as Run;

const facts = (fix: Turn, more: Partial<Facts> = {}, code?: Turn) =>
  ({
    ...{ pull: { number: 7 }, ...more },
    turns: { fix, code: code ?? { kind: "done", rested: true } },
  }) as unknown as Facts;

const none: Turn = { kind: "none" };
const lost: Turn = { kind: "lost", reason: "The agent failed." };
const hidden = {
  ...{ ...lost, hidden: { kind: "silent", reason: "Paseo is off." } },
} as Turn;

test("Only an improvement in the text is to read, and an old review leaves no note", () => {
  const text = (number: number, kind: FindingKind, commit = now) => ({
    ...{ id: `90.${number}`, review: 90, at, launch, number, kind, commit },
  });
  const read = (...texts: ReturnType<typeof text>[]) => {
    const found = { head: now, threads: [], texts } as unknown as Findings;
    const { inText, toRead } = foundIn(aRun({ corrects: "bugs" }), found, now);
    return [inText, toRead];
  };
  assert.deepEqual(read(text(1, "improvement")), [false, [launch + ".1"]]);
  // A reviewer put a bug there, against its rules.
  assert.deepEqual(read(text(1, "bug")), [true, []]);
  assert.deepEqual(read(text(1, "bug", before)), [false, []]);
});

test("A correction starts once, when the author rests and GitHub answers", () => {
  const follow = () => ({ kind: "ready" }) as const;
  const decided = (...given: Parameters<typeof facts>) =>
    followImproved(facts(...given), follow).kind;
  const working: Turn = { kind: "working" };
  assert.equal(decided(none), "start");
  assert.equal(decided(none, {}, working), "waiting");
  assert.equal(decided(none, { pull: "unread" }), "waiting");
  assert.equal(decided(working), "ready");
});

test("A correction ends only after its agent started and ended", () => {
  const run = aRun({ improved: [asked] });
  const ended = (fix: Turn, given = run) => !!improvedOnce(given, facts(fix));
  assert.equal(ended({ kind: "done", rested: true }), true);
  assert.equal(ended(none), false);
  assert.equal(ended({ kind: "working" }), false);
  assert.equal(ended({ kind: "done", rested: true }, aRun({})), false);
});

test("Resume gives improvements back only after a stop at their correction", () => {
  const stopped = (step: "fix" | "conflicts") =>
    resumeImproved(
      aRun({
        improved: [asked],
        state: { kind: "stopped", step, reason: "It failed.", at },
      }),
    );
  assert.equal(stopped("fix")!.improved!.at(-1)!.resumed, true);
  assert.equal(stopped("conflicts"), undefined);
  assert.equal(resumeImproved(aRun({ improved: [asked] })), undefined);
});

test("What nobody can tell about its agent gives nothing back", () => {
  const run = aRun({ improved: [{ ...asked, resumed: true }] });
  const back = (fix: Turn, more?: Partial<Facts>, given = run) =>
    giveBack(given, facts(fix, more))?.improved!.at(-1);
  const over = { ...asked, resumed: true, findings: [], done: true };
  assert.deepEqual(back(none), over);
  assert.deepEqual(back(lost), over);
  // Its tool or its project does not answer now.
  assert.equal(back(hidden), undefined);
  const project = { kind: "missing", reason: "No folder." } as const;
  assert.equal(back(none, { project }), undefined);
  assert.equal(back({ kind: "working" }), undefined);
  assert.equal(back(lost, {}, aRun({ improved: [asked] })), undefined);
});
