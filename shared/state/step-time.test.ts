import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import {
  type ShownRoadmap,
  type ShownStep,
  type StepState,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Working } from "../../shared/schema/step-times.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { pullMerged } from "../../shared/workflows-words.ts";
import { waitsSince } from "./needs.ts";
import { runEntry } from "./work.ts";
import {
  scaleOf,
  spokenText,
  timeOf,
  timesOf,
  usualText,
  waitOf,
  waitText,
  worksOf,
  type About,
  type WorkTime,
} from "./step-time.ts";

const minute = 60_000;
const start = Date.UTC(2026, 0, 1);
const at = (minutes: number) =>
  new Date(start + minutes * minute).toISOString();
const range = (from: number, to: number) => ({
  ...{ from: from * minute, to: to * minute },
});

const taskId = "example/app#1";
const runId = "00000000-0000-4000-8000-000000000001";

const work = (
  id: string,
  startedAt: number,
  more: Partial<Working> = {},
): Working => ({
  ...{ id, taskId, use: "reviewer", startedAt: at(startedAt), asked: 0 },
  ...more,
});

const run = (more: Partial<ShownRun> = {}) =>
  ({
    ...{ id: runId, projectId: runId, taskId, title: "Change", steps: [] },
    ...{ createdAt: at(0), state: { kind: "waiting", step: "code" } },
    ...more,
  }) as ShownRun;

type Known = Partial<Snapshot> & {
  working?: Working[];
  waits?: NonNullable<Snapshot["times"]>["waits"];
  runs?: ShownRun[];
};

const data = ({ runs = [], waits = [], working = [], ...more }: Known) =>
  ({
    ...{ agents: [], errors: {}, prs: [], tasks: [] },
    times: { working, waits },
    workflows: { saved: [], runs },
    ...more,
  }) satisfies Snapshot;

const about: About = { taskId };
const now = start + 100 * minute;
const namesOf = (times: WorkTime[]) => times.map((t) => t.id);

test("The latest one, compared with its usual time, comes first", () => {
  const known = data({
    working: [
      work("unknown", 0),
      work("longest", 10, { usual: range(60, 180) }),
      work("latest", 70, { usual: range(5, 20) }),
    ],
  });
  const works = worksOf(about, known, now);
  assert.deepEqual(namesOf(works), ["latest", "longest", "unknown"]);
  assert.deepEqual(
    works.map((w) => w.late),
    [false, false, false],
  );
  assert.deepEqual(timeOf(about, known, now), works[0]);
  assert.equal(worksOf(about, known, now + 11 * minute)[0].late, true);
});

test("A wait for the owner goes before work, and another wait after it", () => {
  const working = [work("one", 90)];
  const waiting = (what: "you" | "ci") =>
    data({
      ...{ working, runs: [run()] },
      waits: [{ runId, for: what, since: at(50) }],
    });
  const kinds = (known: Snapshot) => [
    timeOf(about, known, now)?.kind,
    timesOf(about, known, now).map((t) => t.kind),
  ];
  assert.deepEqual(kinds(waiting("you")), ["wait", ["wait", "work"]]);
  assert.deepEqual(kinds(waiting("ci")), ["work", ["work"]]);
  assert.deepEqual(
    timeOf(about, { ...waiting("ci"), times: undefined }, now),
    undefined,
  );
  const ci = data({
    runs: [run()],
    waits: [{ runId, for: "ci", since: at(50) }],
  });
  assert.deepEqual(kinds(ci), ["wait", ["wait"]]);
  // One agent asks, and another one works.
  const asks = data({
    working: [...working, work("two", 80, { waitsSince: at(95) })],
  });
  assert.deepEqual(kinds(asks), ["wait", ["wait", "work"]]);
});

const block = {
  ...{ id: runId, step: "code", agentId: "a", updatedAt: at(5), at: at(6) },
  ...{ said: "A question?", why: "", events: [] },
  answer: {
    at: at(7),
    answers: [
      {
        ...{ answer: "ask", because: "loss", question: "Is it fine?" },
        ...{ message: "Yes.", reason: "It deletes data." },
      },
    ],
  },
} as unknown as NonNullable<ShownRun["blocks"]>[number];

const design = (more: Partial<ShownDesign>) =>
  ({
    ...{ id: "d", taskId, projectId: runId, title: "Change", path: "a.md" },
    ...{ createdAt: at(0), state: { kind: "working" } },
    ...{ designer: { orchestrator: "paseo" }, builder: { requestId: runId } },
    ...more,
  }) as ShownDesign;

const news = (item: string) => [
  { id: 1, at: at(8), kind: "design-ready" as const, item, title: "Change" },
];

const planned = (state: Plan["state"]) => ({
  paused: false,
  list: [{ id: "p", createdAt: at(3), request: { taskId }, state }] as Plan[],
});

const step = (state: StepState, needsYou = false, stateAt?: string): About => ({
  taskId,
  step: {
    needsYou,
    plan: { state: { kind: "running", at: at(1) } } as ShownRoadmap,
    step: { state, stateAt } as ShownStep,
  },
});

const queue = { since: at(9), by: "mac" as const };
const reason = "It failed.";

const review = {
  state: { kind: "review", version: "v", words: 9 },
  decides: "you",
} as const satisfies Partial<ShownDesign>;

const cases: [
  name: string,
  known: Known,
  expected: [since: number, you: boolean] | undefined,
  about?: About,
][] = [
  [
    "a question inside a turn",
    { working: [work("one", 1, { waitsSince: at(4) })], runs: [run()] },
    [4, true],
  ],
  [
    "the first of two questions",
    {
      working: [
        work("one", 1, { waitsSince: at(6) }),
        work("two", 1, { waitsSince: at(4) }),
      ],
    },
    [4, true],
  ],
  [
    "a question in a work without a task",
    {
      working: [
        work("one", 1, { taskId: undefined, runId, waitsSince: at(4) }),
        work("two", 1, { taskId: undefined, waitsSince: at(3) }),
      ],
    },
    [4, true],
    { workId: runId },
  ],
  ["a question of a workflow", { runs: [run({ blocks: [block] })] }, [6, true]],
  [
    "a question of a designer",
    {
      designs: [
        design({
          ...{ blocks: [{ ...block, step: "design" }] },
          state: { kind: "missing", reason, asks: true },
        }),
      ],
      activity: news("Design:d"),
    },
    [6, true],
  ],
  [
    "a result to decide about",
    {
      completions: [
        {
          ...{ id: runId, taskId, createdAt: at(0) },
          events: [{ kind: "silent", at: at(5), reason }],
        } as unknown as ShownCompletion,
      ],
    },
    [5, true],
  ],
  [
    "a result that its agent still writes",
    {
      completions: [
        { ...{ id: runId, taskId, createdAt: at(0) }, events: [] },
      ] as unknown as ShownCompletion[],
    },
    undefined,
  ],
  [
    "a question of a designer that no agent answers",
    {
      designs: [
        design({
          ...{
            decides: "lead",
            state: { kind: "missing", reason, asks: true },
          },
        }),
      ],
      activity: news("Design:d"),
    },
    [8, true],
  ],
  [
    "a design to approve",
    { designs: [design(review)], activity: news("Design:d") },
    [8, true],
  ],
  ["a design that nobody dated", { designs: [design(review)] }, undefined],
  [
    "a workflow that waits for the owner",
    { runs: [run()], waits: [{ runId, for: "you", since: at(2) }] },
    [2, true],
  ],
  [
    "a workflow that waits for a place",
    { runs: [run()], waits: [{ runId, for: "place", since: at(2) }] },
    [2, false],
  ],
  [
    "a workflow that is dismissed",
    {
      runs: [run({ dismissed: true })],
      waits: [{ runId, for: "ci", since: at(2) }],
    },
    undefined,
  ],
  [
    "a workflow whose task has a new design",
    {
      ...{ runs: [run()], designs: [design({})] },
      waits: [{ runId, for: "you", since: at(2) }],
    },
    undefined,
  ],
  [
    "a workflow whose design is approved",
    {
      ...{
        runs: [run()],
        designs: [design({ state: { kind: "approved", at: at(1) } })],
      },
      waits: [{ runId, for: "you", since: at(2) }],
    },
    [2, true],
  ],
  [
    "a workflow whose pull request is merged",
    {
      runs: [
        run({ state: { kind: "stopped", step: "code", reason: pullMerged } }),
      ],
      waits: [{ runId, for: "you", since: at(2) }],
    },
    undefined,
  ],
  [
    "a work without a task",
    {
      runs: [run({ taskId: undefined })],
      waits: [{ runId, for: "ci", since: at(2) }],
    },
    [2, false],
    { workId: runId },
  ],
  ["a step since the approval", {}, [1, false], step({ kind: "waiting" })],
  [
    "a step that was tried again",
    {},
    [7, false],
    step({ kind: "waiting" }, false, at(7)),
  ],
  [
    "a step that waits for a place",
    {},
    [9, false],
    step({ kind: "waiting", queue }, false, at(7)),
  ],
  ...(["stopped", "unconfirmed", "held"] as const).map(
    (kind): (typeof cases)[number] => [
      `a step that is ${kind}`,
      {},
      [7, true],
      step({ kind, reason }, true, at(7)),
    ],
  ),
  [
    "a step from before the update",
    {},
    undefined,
    step({ kind: "held", reason }, true),
  ],
  [
    "a step tried again, beside its stopped workflow",
    {
      runs: [run({ state: { kind: "stopped", step: "code", reason } })],
      waits: [{ runId, for: "you", since: at(2) }],
    },
    [7, false],
    step({ kind: "waiting" }, false, at(7)),
  ],
  [
    "a step whose ready workflow cannot be merged yet",
    {
      runs: [run({ state: { kind: "ready", at: at(1) } })],
      waits: [{ runId, for: "you", since: at(2) }],
    },
    [2, false],
    step({ kind: "ready" }, false, at(7)),
  ],
  [
    "a step whose ready workflow can be merged",
    {
      runs: [run({ state: { kind: "ready", at: at(1) } })],
      waits: [{ runId, for: "you", since: at(2) }],
    },
    [2, true],
    step({ kind: "ready" }, true, at(7)),
  ],
  [
    "a step that the owner says is done on this Mac",
    {},
    [7, true],
    step({ kind: "ready", here: true } as StepState, false, at(7)),
  ],
  ["a step to merge", {}, [7, true], step({ kind: "ready" }, true, at(7))],
  [
    "a step that cannot be merged yet",
    {},
    [7, false],
    step({ kind: "ready" }, false, at(7)),
  ],
  [
    "a design that waits for a place",
    { designs: [design({ queue })] },
    [9, false],
  ],
  ["a planned agent", { plans: planned({ kind: "waiting" }) }, [3, false]],
  [
    "a planned agent that waits for a place",
    { plans: planned({ kind: "waiting", queue }) },
    [9, false],
  ],
  [
    "a planned agent that did not start",
    {
      plans: planned({ kind: "stopped", reason }),
      activity: news("Plan:p"),
    },
    [8, true],
  ],
];

for (const [name, known, expected, subject = about] of cases)
  test(`Since when it waits: ${name}`, () => {
    const wait = waitOf(subject, data(known));
    assert.deepEqual(
      wait && [wait.since, wait.you],
      expected && [at(expected[0]), expected[1]],
    );
  });

test("The list Needs you says the same as the row", () => {
  const ready = run({ state: { kind: "ready", at: at(1) } });
  // Its CI ran again after it was ready.
  const known = data({
    runs: [ready],
    waits: [{ runId, for: "you", since: at(2) }],
  });
  const since = (value: ShownRun, from: Snapshot) =>
    waitsSince({ entry: runEntry(value), reason: "", tone: "waiting" }, from);
  assert.equal(since(ready, known), waitOf(about, known)?.since);
  assert.equal(since(ready, data({ runs: [ready] })), at(1));
  const asks = run({ blocks: [block] });
  assert.equal(since(asks, data({ runs: [asks] })), at(6));
});

test("A plan that does not run says nothing of its steps", () => {
  const stopped = step({ kind: "waiting" });
  stopped.step!.plan.state = { kind: "stopped", at: at(1) };
  assert.equal(waitOf(stopped, data({})), undefined);
});

test("Every bar of a list has the same scale", () => {
  const known = data({
    working: [
      work("one", 0, { usual: range(1, 10) }),
      work("two", 0, { taskId: "example/app#2", usual: range(20, 90) }),
    ],
  });
  const other = { taskId: "example/app#2" };
  assert.equal(scaleOf([about, other], known), 90 * minute);
  assert.equal(scaleOf([about], known), 30 * minute);
});

test("The time is right just after a sleep, without the waits", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: start + 20 * minute });
  const known = data({ working: [work("one", 0, { asked: 5 * minute })] });
  const length = () => worksOf(about, known, Date.now())[0].ms / minute;
  assert.equal(length(), 15);
  t.mock.timers.setTime(start + 500 * minute);
  assert.equal(length(), 495);
  // The clock of the page can be behind.
  t.mock.timers.setTime(start);
  assert.equal(length(), 0);
});

test("The usual time in words", () => {
  for (const [from, to, text] of [
    [0.2, 3, "usually up to 3 min"],
    [0.1, 0.3, "usually up to 1 min"],
    [1.8, 2.2, "usually about 2 min"],
    [15, 35, "usually 15–35"],
    [21, 134, "usually 21 min–2 h 14 min"],
  ] as const)
    assert.equal(usualText(range(from, to)), text);
});

test("A screen reader says one sentence", () => {
  const time = (ms: number, more: Partial<WorkTime> = {}): WorkTime => ({
    ...{ kind: "work", id: "one", use: "reviewer", late: false },
    ...{ ms: ms * minute, ...more },
  });
  const name = "Review the change";
  assert.equal(
    spokenText(time(22.9, { usual: range(15, 35) }), name),
    "Review the change: 22 min so far, usually 15 to 35 min.",
  );
  assert.equal(
    spokenText(time(300, { usual: range(21, 134), late: true }), name),
    "Review the change: 5 h so far, usually 21 min to 2 h 14 min. Longer than usual.",
  );
  assert.equal(
    spokenText(time(0.5), name),
    "Review the change: under 1 min so far.",
  );
});

test("A wait says who it is for", () => {
  const wait = { kind: "wait", since: at(0) } as const;
  assert.equal(
    waitText({ ...wait, you: true }, start + 120 * minute),
    "Waiting for you for 2 h",
  );
  assert.equal(
    waitText({ ...wait, you: false }, start),
    "Waiting for under 1 min",
  );
});
