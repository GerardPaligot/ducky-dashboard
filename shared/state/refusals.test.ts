import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Refused } from "../schema/refusals.ts";
import { overviewOf } from "./held.ts";
import { refusalQueue, withSeen } from "./refusals.ts";
import { type QueueItem } from "./work.ts";

const at = (minute: number) => `2026-01-02T10:0${minute}:00.000Z`;

const refused = (more: Partial<Refused> = {}): Refused => ({
  ...{ agentId: "a", action: "pair", projectId: "p", launch: "l" },
  ...{ botId: "bot", taskId: "example/app#1", at: at(0), lastAt: at(1) },
  ...{ count: 1, seen: 0, ...more },
});

const overview = {
  bots: [{ id: "bot", name: "Implementer" }],
  tasks: [{ id: "example/app#1", title: "Water the plants" }],
} as unknown as Parameters<typeof refusalQueue>[1];

const queue = (...refusals: Refused[]): QueueItem[] =>
  refusalQueue({ refusals }, overview);

test("Three refusals of one agent need the owner, also of different commands", () => {
  const event = refused({ action: "event", lastAt: at(2) });
  for (const few of [
    [],
    [refused({ count: 2 })],
    [refused(), event],
    // Another agent counts alone.
    [refused({ count: 2 }), { ...event, agentId: "b" }],
    [refused({ count: 9, seen: 7 })],
  ])
    assert.deepEqual(queue(...few), []);
  const [item, ...more] = queue(event, refused({ count: 2 }));
  assert.deepEqual(more, []);
  assert.deepEqual(item, {
    entry: {
      kind: "Refused",
      value: {
        ...{ id: "a", projectId: "p", taskId: "example/app#1", at: at(2) },
        title: "Implementer · Water the plants",
        detail: "3 commands are only for you. The last one: ducky event.",
      },
    },
    ...{ reason: "Refused commands", tone: "waiting" },
  });
  // Only what came after the last look counts.
  const [again] = queue(refused({ count: 9, seen: 5, action: "other" }));
  assert.ok(again.entry.kind === "Refused");
  assert.match(again.entry.value.detail, /^4 commands .*: another command\.$/);
});

test("A refusal without a bot or a task has words too", () => {
  const titleOf = (more: Partial<Refused>) =>
    queue(refused({ count: 3, ...more }))[0].entry.value.title;
  assert.equal(titleOf({ botId: "gone", taskId: undefined }), "A bot");
  assert.match(titleOf({ taskId: "example/app#9" }), /^Implementer · .*9/);
});

test("Seen takes away the refusals of this agent only", () => {
  const refusals = [refused({ count: 3 }), refused({ count: 3, agentId: "b" })];
  const data = { refusals } as Parameters<typeof withSeen>[0];
  const left = withSeen(data, "a").refusals!;
  assert.deepEqual(
    left.map((r) => r.agentId),
    ["b"],
  );
});

test("A project has only its own refusals", () => {
  const own = refused();
  const data = {
    refusals: [own, refused({ agentId: "b", projectId: "other" })],
  } as Parameters<typeof overviewOf>[0];
  assert.deepEqual(overviewOf(data, [], "p").refusals, [own]);
  assert.equal(overviewOf(data, []).refusals!.length, 2);
});
