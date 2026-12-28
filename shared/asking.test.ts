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
const asked: CheckEvent = { kind: "asked", at, reason: "Ducky cannot merge." };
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
  assert.deepEqual(
    advice({ kind: "merge" }, [sent, asked]),
    send("Keep both."),
  );
});

test("Without a question or an answer, nothing is recommended", () => {
  assert.equal(advice({ kind: "merge" }), undefined);
  assert.equal(advice(undefined, [asked]), undefined);
  assert.equal(
    recommendationOf({ checks: undefined, local: undefined }),
    undefined,
  );
});

test("An answer about an older commit recommends nothing", () => {
  const events: CheckEvent[] = [{ kind: "outdated", at }, asked];
  assert.equal(advice({ kind: "merge" }, events), undefined);
  assert.equal(advice({ kind: "back" }, events), undefined);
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
