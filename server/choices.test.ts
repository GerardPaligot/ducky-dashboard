import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Block } from "../shared/schema/blocks.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { changeOf, createChoices, type Made } from "./choices.ts";
import { type Ended } from "./sources/roles.ts";
import { openChoices } from "./storage/choices.ts";
import { openCorrections } from "./storage/corrections.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = uuid(1);
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

type Events = Check["events"];

const asks = {
  ...{ kind: "ask", at: at(1), reason: "It changes the size." },
  ...{ question: "Is a bigger app fine?", because: "scope" },
  recommend: { do: "merge" },
} as const;

const check = (events: Events, answer: object | undefined = asks): Check =>
  ({
    ...{ requestId: uuid(10), head: "a".repeat(40), base: "main", at: at(0) },
    ...{ answer, events },
  }) as Check;

const merged = { kind: "merged", at: at(9), by: "you" } as const;
const sent = (text?: string, more = {}): Events[number] => ({
  ...{ kind: "sent", at: at(2), to: "author", requestId: uuid(11), text },
  ...more,
});

// A finished run, unless the test says otherwise.
const run = (more: Partial<Run>, isOpen = false): Run =>
  ({
    ...{ id: uuid(20), projectId, title: "A private title" },
    ...{ state: { kind: "running" }, pull: { number: 7 } },
    ...(!isOpen && { dismissed: true }),
    ...more,
  }) as unknown as Run;

type World = {
  runs?: Run[];
  designs?: Design[];
  completions?: Completion[];
  roadmaps?: object[];
};

function open({
  completions = [],
  designs = [],
  roadmaps = [],
  runs = [],
}: World = {}) {
  const choices = openChoices(":memory:");
  const engine = createChoices({
    choices,
    corrections: openCorrections(":memory:"),
    workflows: { since: () => runs },
    designs: {
      all: () => designs,
      ofWork: (id: string) => designs.find((d) => d.build.requestId === id),
    },
    completions: { list: () => completions },
    roadmaps: { list: () => roadmaps },
  } as unknown as Parameters<typeof createChoices>[0]);
  return { choices, engine };
}

const ended = (byYou: boolean): Ended[] => [
  { number: 7, state: "merged", createdAt: at(0), at: at(9), byYou },
];

const made = (world: World, byYou = true) => {
  const { choices, engine } = open(world);
  engine.collect(projectId, ended(byYou));
  engine.collect(projectId, ended(byYou));
  return choices
    .of(projectId)
    .map(({ asked, click, kind, said }) => ({ kind, asked, said, click }));
};

const question = "Is a bigger app fine?\nRecommended: merge it.";

test("What the owner wrote to a check counts, and so does a merge after its question", () => {
  const checks = (...events: Events) =>
    made({ runs: [run({ checks: [check(events)] })] });
  assert.deepEqual(checks(merged), [
    { kind: "check", asked: question, said: "Merge it as it is.", click: true },
  ]);
  assert.deepEqual(checks(sent("Make it smaller."), merged), [
    { kind: "check", asked: question, said: "Make it smaller.", click: false },
  ]);
  const again = { kind: "again", at: at(3), text: "Measure it." } as const;
  assert.equal(checks(again)[0].said, "Measure it.");
  const advice = { do: "send", message: "Keep one photo." };
  const [own] = made({
    runs: [
      run({
        checks: [
          check([sent("Keep one photo.")], { ...asks, recommend: advice }),
        ],
      }),
    ],
  });
  assert.equal(own.click, true);
  assert.match(own.asked, /\nRecommended: Keep one photo\.$/);
});

test("A recommendation that went out without the owner corrects no bot", () => {
  const said = (event: Events[number]) =>
    open({ runs: [run({ checks: [check([event])] })] })
      .engine.corrections(projectId)
      .map((c) => c.said);
  assert.deepEqual(said(sent("Make it smaller.")), ["Make it smaller."]);
  assert.deepEqual(said(sent("Its advice.", { late: true })), []);
});

test("What the Chief of Staff, Ducky or a colleague did is no decision of the owner", () => {
  const none = (events: Events, answer?: object, byYou = true) =>
    assert.deepEqual(
      made({ runs: [run({ checks: [check(events, answer)] })] }, byYou),
      [],
    );
  none([merged], undefined, false);
  none([{ ...merged, by: "ducky" }]);
  none([merged], { kind: "merge", at: at(1), reason: "Good." });
  none([{ kind: "asked", at: at(2), reason: "A rule." }, merged], {
    ...{ kind: "merge", at: at(1), reason: "Good." },
  });
  none([merged], { ...asks, talk: true });
  none([sent("In its words.", { talk: true })]);
  none([sent("Its advice.", { late: true })]);
  none([sent()]);
  none([{ kind: "again", at: at(2) }]);
  none([{ kind: "outdated", at: at(2) }, merged]);
  assert.deepEqual(
    made({ runs: [run({ checks: [check([sent("Later.")])] }, true)] }),
    [],
  );
});

const block = (event: object, answers?: object[]): Block =>
  ({
    ...{ id: uuid(30), step: "code", agentId: "a", updatedAt: "", at: at(0) },
    ...{ said: "Which color?", why: "It waits." },
    answer: answers && { at: at(1), answers },
    events: [
      {
        ...{ kind: "sent", at: at(2), by: "you", requestId: uuid(31) },
        ...event,
      },
    ],
  }) as Block;

test("An answer to a blocked agent counts for each question of the owner", () => {
  const reply = (answer: string, question: string, message: string) => ({
    ...{ answer, question, message, reason: "", because: "scope" },
  });
  const replies = [
    reply("ask", "Which color?", "Green."),
    reply("answer", "Which file?", "The first."),
    reply("ask", "Which size?", "Small."),
  ];
  const of = (event: object, answers?: object[]) =>
    made({ runs: [run({ blocks: [block(event, answers)] })] });
  assert.deepEqual(
    of({ text: "all", answers: ["Green.", "The first.", "Big."] }, replies),
    [
      {
        ...{ kind: "block", asked: "Which color?\nRecommended: Green." },
        ...{ said: "Green.", click: true },
      },
      {
        ...{ kind: "block", asked: "Which size?\nRecommended: Small." },
        ...{ said: "Big.", click: false },
      },
    ],
  );
  assert.deepEqual(of({ text: "Blue." }), [
    { kind: "block", asked: "Which color?", said: "Blue.", click: false },
  ]);
  for (const more of [
    { by: "lead" },
    { by: "ducky" },
    { talk: true },
    { unsent: true },
  ])
    assert.deepEqual(of({ text: "Blue.", ...more }), []);
});

const design = (more: object): Design =>
  ({
    ...{ id: uuid(40), projectId, build: { requestId: uuid(20) } },
    checks: [
      {
        ...{ id: uuid(41), version: "v2", events: [] },
        answer: {
          ...{ kind: "ask", reason: "Two ways.", question: "One table?" },
          recommend: { do: "approve" },
        },
      },
    ],
    end: { kind: "approved", at: at(5), version: "v2" },
    ...more,
  }) as unknown as Design;

test("An approval counts after a question about the same version, and a change always", () => {
  const of = (more: object) =>
    made({ runs: [run({})], designs: [design(more)] });
  const asked = "One table?\nRecommended: approve it.";
  assert.deepEqual(of({}), [
    {
      kind: "design",
      asked,
      said: "Approve this design as it is.",
      click: true,
    },
  ]);
  for (const end of [
    { kind: "approved", at: at(5), version: "v2", by: "lead" },
    { kind: "approved", at: at(5), version: "v3" },
    { kind: "skipped", at: at(5) },
    { kind: "stopped", at: at(5) },
  ])
    assert.deepEqual(of({ end }), []);
  const change = (version: string) =>
    changeOf(design({}), {
      ...{ at: at(4), requestId: uuid(42), text: "Use two.", version },
    });
  assert.equal(change("v2").asked, asked);
  assert.equal(change("v1").asked, "What has to change in this design?");
  // It waits until its work is finished.
  for (const isOpen of [true, false]) {
    const { engine } = open({ runs: [run({}, isOpen)], designs: [design({})] });
    engine.record(change("v1"));
    engine.record(change("v1"));
    assert.equal(engine.forPrompt(projectId).length, isOpen ? 0 : 1);
  }
});

test("The answers about a result and a refused plan count, without a title", () => {
  const completion = {
    ...{ id: uuid(50), projectId, title: "A private title" },
    events: [
      {
        ...{ kind: "question", at: at(1), because: "scope" },
        ...{ question: "Which plants?", recommend: "All of them." },
      },
      { kind: "sent", at: at(2), by: "you", requestId: uuid(51), text: "Two." },
      {
        kind: "sent",
        at: at(3),
        by: "check",
        requestId: uuid(52),
        text: "No.",
      },
      // A correction of a goal answers no question.
      {
        ...{ kind: "sent", at: at(3), by: "you", about: "goal" },
        ...{ requestId: uuid(53), text: "Only the small ones." },
      },
      { kind: "over", at: at(4), reason: "Done." },
    ],
  } as unknown as Completion;
  const plan = (state: object) => ({
    ...{ id: uuid(60), projectId, state },
    steps: [{ title: "A private title", reason: "It is faster." }],
  });
  const isOpen = { ...completion, events: completion.events.slice(0, 2) };
  assert.deepEqual(made({ completions: [isOpen] }), []);
  // The owner took the recommendation as it was.
  const [asked, sent, , , over] = completion.events;
  const same = { ...sent, text: "All of them." };
  const taken = {
    ...completion,
    events: [asked, same, over],
  } as unknown as Completion;
  assert.equal(made({ completions: [taken] })[0].click, true);
  const found = made({
    completions: [completion],
    roadmaps: [
      plan({ kind: "refused", at: at(5), reason: "Too early." }),
      { ...plan({ kind: "refused", at: at(5) }), id: uuid(61) },
    ],
  });
  assert.deepEqual(found, [
    {
      ...{ kind: "completion", said: "Two.", click: false },
      asked: "Which plants?\nRecommended: All of them.",
    },
    {
      ...{ kind: "plan", said: "No. Too early.", click: false },
      asked: "Do these steps?\nIt is faster.",
    },
  ]);
});

test("What the owner does with an evaluated idea counts, once for each click", () => {
  const evaluated = {
    ...{ kind: "evaluated", at: at(1), decision: "dont", reason: "Too slow." },
    principles: { state: "against", note: "Offline first." },
    goal: { state: "none", note: "No goal is about it." },
    ...{ test: { state: "no", note: "840 ms." }, proofs: [], details: "All." },
  };
  const left = { kind: "left", at: at(2) };
  const of = (...events: object[]) =>
    made({
      completions: [
        { id: uuid(50), projectId, title: "A private title", events },
      ] as unknown as Completion[],
    });
  const over = { kind: "over", at: at(3), reason: "Another agent." };
  const chose = { ...over, chose: "start" };
  const completed = (by: string) => ({ kind: "completed", at: at(3), by });
  assert.deepEqual(of(evaluated, left), [
    {
      ...{ kind: "evaluation", said: "Leave the task open.", click: true },
      asked:
        "What happens with this idea?\nDon't: Too slow.\n\nPrinciples: Goes against one. Offline first.\n\nGoal: No goal. No goal is about it.\n\nTest: No. 840 ms.",
    },
  ]);
  const said = (...events: object[]) => of(...events).map((c) => c.said);
  assert.deepEqual(said(evaluated, left, chose), [
    "Leave the task open.",
    "Start the work.",
  ]);
  assert.deepEqual(said(evaluated, completed("you")), [
    "Close the task without the work.",
  ]);
  for (const events of [
    [evaluated],
    [evaluated, over],
    [evaluated, completed("elsewhere")],
    [completed("you")],
  ])
    assert.deepEqual(said(...events), []);
});

const choice = (i: number, more: Partial<Made> = {}): Made => ({
  ...{ id: `check:${uuid(100 + i)}:x`, projectId, at: at(i), kind: "check" },
  ...{ asked: "One?", said: `Yes ${i}`, click: false, ...more },
});

test("Ducky keeps a third aside, ten at most, and never fewer than five for a proposal", () => {
  for (const [count, kept] of [
    [5, 0],
    [7, 2],
    [14, 4],
    [15, 5],
    [40, 10],
  ]) {
    const { choices, engine } = open();
    for (let i = 0; i < count; i++) engine.record(choice(i));
    assert.equal(engine.setAside(projectId), kept, String(count));
    const ids = () =>
      choices.of(projectId).flatMap((c) => (c.use === "kept" ? [c.id] : []));
    const before = ids();
    assert.equal(engine.setAside(projectId), kept);
    assert.deepEqual(ids(), before);
    // None of them is in a prompt.
    const given = engine.forPrompt(projectId).map((c) => c.id);
    assert.equal(given.length, count - kept);
    assert.ok(!given.some((id) => before.includes(id)));
    // What a prompt had is not a secret any more.
    assert.equal(engine.setAside(projectId), kept);
    assert.equal(engine.casesFor(projectId).length, kept);
  }
});

test("A merge and an approval can be kept, and what other prompts have cannot", () => {
  const { choices, engine } = open();
  for (let i = 0; i < 9; i++)
    engine.record(choice(i, { id: "plan:" + i, kind: "plan" }));
  const own = [
    ["check:a:merged", "check"],
    ["design:b:approved", "check"],
    ["completion:c", "completion"],
  ] as const;
  own.forEach(([id, kind], i) =>
    engine.record(choice(20 + i, { id, kind, click: true })),
  );
  assert.equal(engine.setAside(projectId), 1);
  const [kept] = choices.of(projectId).filter((c) => c.use === "kept");
  assert.notEqual(kept.kind, "plan");
  engine.judge(kept.id, "principle");
  const again = engine.forPrompt(projectId).find((c) => c.id === kept.id);
  assert.equal(again?.correction, true);
  engine.judge(kept.id, "answer");
  assert.ok(!engine.forPrompt(projectId).some((c) => c.id === kept.id));
});

test("What the Chief of Staff decided alone leaves out the work of a kept decision", () => {
  const alone = (reason: string) =>
    check([], {
      kind: "merge",
      at: at(1),
      reason: "Good.",
      decisions: [reason],
    });
  const runs = [
    run({ checks: [alone("The first.")] }),
    run({ id: uuid(21), checks: [alone("The second.")] }),
    run({ id: uuid(22), checks: [alone("At work.")] }, true),
  ];
  const found = (without: string[]) =>
    JSON.stringify(
      open({ runs }).engine.aloneIn(projectId, new Set(without)),
    ).match(/The first|The second|At work/g);
  assert.deepEqual(found([]), ["The first", "The second"]);
  assert.deepEqual(found([uuid(20)]), ["The second"]);
});
