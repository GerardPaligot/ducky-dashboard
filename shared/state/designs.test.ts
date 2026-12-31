import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type DesignCheck, type ShownDesign } from "../schema/designs.ts";
import { designEvents } from "./designs.ts";

const time = (hour: number) => `2026-03-10T${hour}:00:00.000Z`;
const id = "00000000-0000-4000-8000-000000000001";
const version = "a".repeat(64);

const check = (more: Partial<DesignCheck> = {}): DesignCheck => ({
  ...{ id, version, at: time(14), ...more },
});
const approved = check({
  answer: { kind: "approve", at: time(15), reason: "It is clear." },
});

const labels = (
  given: Pick<ShownDesign, "checks" | "later">,
  ...more: [Parameters<typeof designEvents>[1]?]
) =>
  designEvents(
    { state: { kind: "review" }, ...given } as ShownDesign,
    ...more,
  ).map((e) => e.label);

const why =
  "The Chief of Staff decided, because you did not answer for 4 hours.";

test("the history says why the Chief of Staff approved a design of the owner", () => {
  const passed = { version, until: time(14), passed: time(14) };
  assert.ok(labels({ checks: [approved], later: passed }).includes(why));
  // It has not answered yet, or answered before that time.
  assert.ok(!labels({ checks: [check()], later: passed }).includes(why));
  const { passed: _, ...open } = passed;
  assert.ok(!labels({ checks: [approved], later: open }).includes(why));
  assert.ok(!labels({ checks: [approved] }).includes(why));
});

test("the history has the advice that went to the designer without an answer", () => {
  const asked = check({
    answer: {
      ...{ kind: "ask", at: time(15), because: "scope", reason: "Not said." },
      question: "Which rows?",
      recommend: { do: "send", message: "Keep the old rows." },
    },
    later: { until: time(19), passed: time(19) },
    sent: id,
  });
  const goes = (started: boolean, one = asked) =>
    labels({ checks: [one] }, { designer: "Ada", started: () => started }).find(
      (label) => label.includes("Keep the old rows."),
    );
  assert.equal(
    goes(true),
    "Ducky sent this to Ada, because you did not answer for 4 hours: “Keep the old rows.”",
  );
  assert.match(goes(false)!, /^Ducky sends this to Ada soon/);
  assert.equal(goes(true, { ...asked, later: undefined }), undefined);
});
