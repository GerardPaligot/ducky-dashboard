import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readyLabel } from "../attention.ts";
import { toTryReason } from "../final.ts";
import { type Block } from "../schema/blocks.ts";
import { type Check } from "../schema/checks.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { reminderOf, waitOf } from "./reminders.ts";
import { key, type Entry, type QueueItem } from "./work.ts";

const id = "00000000-0000-4000-8000-000000000001";
const time = (hour: number) =>
  `2026-01-02T${String(hour).padStart(2, "0")}:00:00.000Z`;
const at = time(10);

const item = (kind: Entry["kind"], value: object, reason = ""): QueueItem => ({
  ...{ entry: { kind, value } as unknown as Entry, reason, tone: "waiting" },
});

const block = (more: Partial<Block> = {}) =>
  ({
    ...{ id, step: "code", at, events: [] },
    ...{ agentId: "a", updatedAt: at, said: "Which one?", why: "It asks." },
    ...more,
  }) as Block;

const asked = (hour: number) => ({
  ...{ kind: "asked" as const, at: time(hour), reason: "Nobody answered." },
});

const run = (more: object): ShownRun =>
  ({
    ...{ id, projectId: id, title: "Sample", createdAt: at, steps: [] },
    state: { kind: "waiting", step: "code" },
    ...more,
  }) as unknown as ShownRun;

const check = (hour: number) =>
  ({
    ...{ requestId: id, head: "a".repeat(40), base: "main", at, events: [] },
    answer: { kind: "ask", at: time(hour), reason: "It is a choice." },
  }) as Check;

const design = (more: object = {}): ShownDesign =>
  ({
    ...{ id, taskId: "1", title: "Sample", createdAt: at },
    state: { kind: "review", version: "one", words: 5 },
    ...more,
  }) as unknown as ShownDesign;

const ready = { kind: "ready", at };

test("Each kind of item gets its own words, or no reminder", () => {
  const steps = [{ title: "One", launchId: id, state: { kind: "held" } }];
  const words: [QueueItem, string | undefined][] = [
    [item("Design", design()), "design to review"],
    [
      item(
        "Design",
        design({
          state: { kind: "missing", reason: "", asks: true },
          blocks: [block({ events: [asked(10)] })],
        }),
      ),
      "question of the designer",
    ],
    [item("Design", design({ stuck: "No." })), "design that cannot work"],
    [item("Roadmap", { state: { kind: "proposed" } }), "plan to approve"],
    [
      item("Roadmap", { state: { kind: "running" }, steps }),
      "plan that needs you",
    ],
    [
      item("Split", { state: { kind: "proposed", at } }),
      "split that needs you",
    ],
    [item("Plan", { state: { kind: "stopped" } }), "planned agent"],
    [item("Workflow", run({ state: ready }), toTryReason), undefined],
    [
      item(
        "Workflow",
        run({ state: { kind: "waiting", step: "code", project: "missing" } }),
      ),
      "project that is not available",
    ],
    [
      item("Workflow", run({ blocks: [block({ events: [asked(10)] })] })),
      "agent that waits for you",
    ],
    [
      item("Workflow", run({ state: ready, checks: [check(10)] })),
      "question of the Chief of Staff",
    ],
    [item("Workflow", run({ state: ready })), "work that is ready"],
    [
      item("Workflow", run({ state: { ...ready, kind: "stopped" } })),
      "workflow that needs you",
    ],
    [item("Result", { events: [] }), "result that needs you"],
    [item("Agent", { status: "waiting" }), "agent that waits for you"],
    [item("Agent", { status: "done" }), undefined],
    [
      item("PR", {}, `No activity · ${readyLabel}`),
      "pull request that is ready",
    ],
    [item("PR", {}, "Review requested"), undefined],
    ...(
      [
        ...["Task", "Lesson", "Compass", "Garden"],
        ...["Branch", "Tool", "Computer", "End"],
        ...["TeamLesson", "Own"],
      ] as const
    ).map((kind): [QueueItem, undefined] => [
      item(kind as Entry["kind"], {}),
      undefined,
    ]),
  ];
  for (const [one, wanted] of words)
    assert.equal(reminderOf(one), wanted, `${one.entry.kind} ${wanted}`);
});

const nothing: Snapshot = { agents: [], errors: {}, prs: [], tasks: [] };

test("The same item for a new reason is another wait, with the time of that reason", () => {
  const waits = (items: QueueItem[]) =>
    items.map((one) => waitOf(one, nothing));
  const differ = (name: string, items: QueueItem[], since?: number[]) => {
    const found = waits(items);
    assert.equal(new Set(found.map((w) => w.id)).size, items.length, name);
    if (since)
      assert.deepEqual(
        found.map((w) => w.since),
        since.map(time),
        name,
      );
  };
  const asks = (...hours: number[]) =>
    run({ blocks: [block({ events: hours.map(asked) })] });
  // The same block asks the owner again, such as after a message that Ducky could not send.
  differ(
    "a block",
    [item("Workflow", asks(11)), item("Workflow", asks(11, 13))],
    [11, 13],
  );
  differ(
    "a final check",
    [11, 12].map((hour) =>
      item("Workflow", run({ state: ready, checks: [check(hour)] })),
    ),
    [11, 12],
  );
  differ("an end", [
    item("Workflow", run({ state: ready })),
    item("Workflow", run({ state: { ...ready, at: time(12) } })),
    item("Workflow", run({ state: { ...ready, kind: "stopped" } })),
  ]);
  const read = (more: object, version = "one") =>
    design({ checks: [{ id, version, at, ...more }] });
  const question = { kind: "ask", at: time(11), reason: "It is a choice." };
  differ("a design", [
    item("Design", design()),
    item("Design", design({ state: { kind: "review", version: "two" } })),
    item("Design", design({ state: { kind: "missing", reason: "" } })),
    item("Design", design({ stuck: "No.", returns: [{ id }] })),
  ]);
  // The Chief of Staff asked, or failed twice.
  differ(
    "a question about a design",
    [
      item("Design", read({ answer: question })),
      item("Design", read({ asked: "It gave no answer.", askedAt: time(12) })),
      item("Design", read({ asked: "It gave no answer.", askedAt: time(13) })),
    ],
    [11, 12, 13],
  );
  // It is about an earlier text, or from before Ducky kept the time.
  for (const old of [
    read({ answer: question }, "zero"),
    read({ asked: "It gave no answer." }),
  ])
    assert.deepEqual(
      waitOf(item("Design", old), nothing),
      waitOf(item("Design", design()), nothing),
    );
  const step = (hour: number) => ({
    ...{ title: "One", launchId: id, stateAt: time(hour) },
    state: { kind: "held", reason: "It stopped." },
  });
  differ("a plan", [
    item("Roadmap", { state: { kind: "proposed" }, createdAt: at }),
    ...[10, 11].map((hour) =>
      item("Roadmap", { state: { kind: "running" }, steps: [step(hour)] }),
    ),
  ]);
  differ("a pull request", [
    item("PR", { url: "", headRefOid: "a" }, readyLabel),
    item("PR", { url: "", headRefOid: "b" }, readyLabel),
  ]);
  differ("a result", [
    item("Result", { createdAt: at, events: [] }),
    item("Result", { createdAt: at, events: [{ at }] }),
  ]);
  differ("a split", [
    item("Split", { state: { kind: "proposed", at } }),
    item("Split", { state: { kind: "questions", at } }),
  ]);
});

test("An agent whose conversation was only opened waits for the same", () => {
  const agent = (updatedAt: string) =>
    waitOf(item("Agent", { id: "a", status: "waiting", updatedAt }), nothing)
      .id;
  assert.equal(agent(time(10)), agent(time(12)));
});

test("The news of an earlier wait never says since when this one is", () => {
  const one = item("Design", design());
  const data: Snapshot = {
    ...nothing,
    activity: [
      {
        ...{ id: 1, kind: "design-ready", item: key(one.entry) },
        ...{ title: "Sample", at: time(1) },
      },
    ],
  };
  assert.equal(waitOf(one, data).since, undefined);
});
