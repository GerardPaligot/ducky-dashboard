import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { recommendationOf } from "./asking.ts";
import {
  type Check,
  type CheckEvent,
  type Recommendation,
} from "./schema/checks.ts";
import { type ShownRun } from "./schema/workflows.ts";

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
type Answer = NonNullable<Check["answer"]>;

const advice = (
  answer: Omit<Answer, "at" | "reason"> | undefined,
  events: CheckEvent[] = [],
  local?: ShownRun["local"],
) =>
  recommendationOf({
    local,
    checks: [
      {
        ...{ requestId: id, head: "a".repeat(40), base: "main", at, events },
        ...(answer && { answer: { reason: "No test.", at, ...answer } }),
      },
    ],
  });
const asked = { kind: "asked" as const, at, reason: "Ducky cannot merge." };
const send = (message: string): Recommendation => ({ do: "send", message });

test("Each question comes with what to do", () => {
  // The Chief of Staff asks, and says what it would do.
  for (const recommend of [{ do: "merge" as const }, send("Keep the rows.")])
    assert.deepEqual(
      advice({ kind: "ask", because: "loss", recommend }),
      recommend,
    );
  // It decided, and a rule of Ducky gives it to the owner.
  assert.deepEqual(advice({ kind: "merge" }, [asked]), { do: "merge" });
  assert.deepEqual(advice({ kind: "back" }, [asked]), send("No test."));
});

test("A text of the owner that led to nothing is there again", () => {
  const sent: CheckEvent = {
    ...{ kind: "sent", at, to: "author", requestId: id },
    text: "Keep both.",
  };
  const mine = { ...send("Keep both."), own: true };
  assert.deepEqual(advice({ kind: "merge" }, [sent, asked]), mine);
  assert.deepEqual(advice(undefined, [sent, asked]), mine);
});

test("A recommendation that the owner sent as it was is not their own text", () => {
  const sent = (text: string): CheckEvent => ({
    ...{ kind: "sent", at, to: "author", requestId: id, text },
  });
  const after = (...texts: string[]) =>
    advice(
      { kind: "ask", because: "loss", recommend: send("Keep the rows.") },
      texts.flatMap((text) => [sent(text), asked]),
    );
  const same = send("Keep the rows.");
  assert.deepEqual(after("Keep the rows."), same);
  assert.deepEqual(after("Keep the rows.", "Keep the rows."), same);
  // Also the reason of a check that Ducky did not send any more.
  assert.deepEqual(
    advice({ kind: "back" }, [asked, sent("No test."), asked]),
    send("No test."),
  );
  // A text of the owner stays theirs, also when they send it twice.
  const mine = { ...send("Drop them."), own: true };
  assert.deepEqual(after("Keep the rows.", "Drop them."), mine);
  assert.deepEqual(after("Drop them.", "Drop them."), mine);
});

test("Without a question, nothing is recommended", () => {
  assert.equal(advice({ kind: "merge" }), undefined);
  assert.equal(advice(undefined), undefined);
  assert.equal(
    recommendationOf({ checks: undefined, local: undefined }),
    undefined,
  );
});

test("Work that nobody checked as it is now needs a new check", () => {
  const check = { do: "check" };
  const outdated: CheckEvent[] = [{ kind: "outdated", at }, asked];
  assert.deepEqual(advice({ kind: "merge" }, outdated), check);
  assert.deepEqual(advice({ kind: "back" }, outdated), check);
  const unchecked: CheckEvent = { ...asked, unchecked: true };
  assert.deepEqual(advice({ kind: "merge" }, [unchecked]), check);
  // The check gave no answer.
  assert.deepEqual(advice(undefined, [asked]), check);
});

test("Ducky never recommends a merge while a secret waits for the owner", () => {
  const local = (secrets: number) =>
    ({ secrets }) as NonNullable<ShownRun["local"]>;
  assert.equal(advice({ kind: "merge" }, [asked], local(1)), undefined);
  assert.deepEqual(advice({ kind: "merge" }, [asked], local(0)), {
    do: "merge",
  });
  assert.deepEqual(
    advice({ kind: "back" }, [asked], local(1)),
    send("No test."),
  );
});
