import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { questionOf } = await import("./drafts.ts");

const at = "2026-03-10T10:00:00.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const asked: BlockEvent = { kind: "asked", at, reason: "You answer first." };

const question = (more: Partial<Block>) =>
  questionOf({
    ...{ id, projectId: id, title: "Task", createdAt: at, steps: [] },
    state: { kind: "waiting", step: "code" },
    blocks: [
      {
        ...{ id, step: "code", agentId: "one", updatedAt: at, at },
        ...{ said: "Which name?", why: "It stopped.", events: [], ...more },
      },
    ],
  } satisfies ShownRun);

test("what the owner writes stays in the field when the Chief of Staff begins to look", () => {
  const before = question({ events: [asked], later: { until: at } });
  assert.ok(before);
  const later = { until: at, passed: at };
  assert.deepEqual(question({ later }), before);
  // It asks the owner after its look, and that is another question.
  assert.notDeepEqual(question({ later, events: [asked] }), before);
});
