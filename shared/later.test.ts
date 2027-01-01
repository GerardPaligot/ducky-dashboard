import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksInRow } from "./final.ts";
import {
  decidesText,
  finalAdvice,
  unansweredQuestion,
  wentLate,
  whenOf,
} from "./later.ts";
import { type Check, type CheckEvent } from "./schema/checks.ts";
import { type DesignCheck } from "./schema/designs.ts";

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const answer = {
  kind: "ask",
  because: "scope",
  ...{ at, reason: "Not said.", question: "Which rows?" },
  recommend: { do: "send", message: "Keep the old rows." },
} as const;
const check = (more: Partial<Check> = {}): Check => ({
  ...{ requestId: id, head: "a".repeat(40), base: "main", at },
  ...{ events: [], answer, ...more },
});
const late: CheckEvent = {
  ...{ kind: "sent", at, to: "author", requestId: id, late: true },
  text: "Keep the old rows.",
};
const outdated: CheckEvent = { kind: "outdated", at };

test("only an open question that asked in its own check gives its advice", () => {
  type Work = Parameters<typeof finalAdvice>[0];
  const advice = (one = check(), more: Partial<Work> = {}) =>
    finalAdvice({
      ...{ checks: [one], state: { kind: "ready" }, taskId: "42" },
      ...{ pull: { number: 7 }, ...more },
    } as Work);
  assert.equal(advice(), "Keep the old rows.");
  // The owner and the Chief of Staff already talk about it.
  assert.equal(advice(check({ answer: { ...answer, talk: true } })), undefined);
  assert.equal(advice(check({ events: [late] })), undefined);
  assert.equal(advice(check({ answer: undefined })), undefined);
  assert.equal(advice(check(), { dismissed: true }), undefined);
  assert.equal(advice(check(), { taskId: undefined }), undefined);
  assert.equal(advice(check(), { pull: undefined }), undefined);
});

test("only advice that sends the work back can go out, for some reasons", () => {
  type Work = Parameters<typeof finalAdvice>[0];
  const advice = (more: object) =>
    finalAdvice({
      ...{ state: { kind: "ready" }, taskId: "42", pull: { number: 7 } },
      checks: [check({ answer: { ...answer, ...more } })],
    } as Work);
  for (const because of ["scope", "loss", "access"])
    assert.equal(advice({ because }), "Keep the old rows.", because);
  for (const because of ["cost", "injection"])
    assert.equal(advice({ because }), undefined, because);
  assert.equal(advice({ recommend: { do: "merge" } }), undefined);
  assert.equal(advice({ recommend: undefined }), undefined);
  assert.equal(advice({ kind: "back" }), undefined);
});

test("a message counts as the one of the task only when it went out", () => {
  const none = { ofWork: () => undefined };
  const went = (...events: CheckEvent[]) =>
    wentLate({ id, checks: [check({ events })] }, none, () => true);
  assert.equal(went(), false);
  assert.equal(went(late), true);
  assert.equal(went(late, outdated), true);
  assert.equal(went(late, { ...outdated, unsent: true }), false);
  const ofDesign = (started: boolean, more: Partial<DesignCheck> = {}) => {
    const passed = { until: at, passed: at };
    const one = { id, version: "a", at, answer, later: passed, sent: id };
    return wentLate(
      { id },
      { ofWork: () => ({ checks: [{ ...one, ...more }] }) },
      () => started,
    );
  };
  assert.equal(ofDesign(true), true);
  assert.equal(ofDesign(false), false);
  assert.equal(ofDesign(true, { sent: undefined }), false);
  assert.equal(ofDesign(true, { later: { until: at } }), false);
});

test("a message without the owner gives the check no new tries", () => {
  const written = { ...late, late: undefined } as CheckEvent;
  const inRow = (event: CheckEvent) =>
    checksInRow({ checks: [check({ events: [event] }), check(), check()] });
  assert.equal(inRow(late), 3);
  assert.equal(inRow(written), 2);
});

test("the card names the question that had no answer", () => {
  assert.equal(unansweredQuestion({ checks: [check()] }), undefined);
  assert.equal(
    unansweredQuestion({ checks: [check({ events: [late] })] }),
    "Which rows?",
  );
});

test("the time of a decision has its day only when it is not today", () => {
  const evening = new Date(2026, 2, 10, 21, 0).getTime();
  const at = (day: number, hour: number, minute: number) =>
    new Date(2026, 2, day, hour, minute).toISOString();
  assert.equal(whenOf(at(10, 22, 5), evening), "at 22:05");
  assert.equal(whenOf(at(11, 1, 0), evening), "on Wednesday at 1:00");
  assert.equal(
    decidesText({ at, sends: true } as never, "at 22:05"),
    "Ducky sends the work back at 22:05.",
  );
  assert.equal(
    decidesText({ at: "" }, "at 22:05"),
    "The Chief of Staff decides at 22:05.",
  );
});
