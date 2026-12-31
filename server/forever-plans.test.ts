import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { needsOwner } from "../shared/roadmaps.ts";
import { type StepState } from "../shared/schema/roadmaps.ts";
import { type Run, type RunState } from "../shared/schema/workflows.ts";
import {
  ends,
  explore,
  failure,
  limits,
  outages,
  storiesOf,
  type Failure,
  type Limits,
  type Node,
} from "./forever-explore.fixture.ts";
import { eventsOf, rules } from "./forever-plans-events.fixture.ts";
import {
  begin,
  between,
  check,
  isSilent,
  letOthersEnd,
  load,
  now,
  plansOf,
  runningOf,
  stepStates,
  untils,
  type PlanKind,
  type PlanWorld,
} from "./forever-plans.fixture.ts";
import { report } from "./forever-prove.fixture.ts";
import { digest } from "./roadmaps-shape.ts";
import { closeWorld, openWorld, other, pass } from "./forever.fixture.ts";
import {
  decideStep,
  type StepFacts,
  type StepPull,
} from "./roadmaps-decide.ts";
import { type Turn } from "./workflows-types.ts";

before(openWorld);
after(closeWorld);

const hour = 3_600_000;

// Every one of the first list with every one of the second.
const each = <A, B>(first: A[], second: B[]) =>
  first.flatMap((a) => second.map((b) => ({ ...a, ...b })));

test("Every step that needs the owner says why, and one whose work is over never waits", () => {
  const at = "2026-01-01T00:00:00.000Z";
  const run = (state: RunState, more: object = {}) =>
    ({ state, next: {}, ...more }) as Run;
  const review = { kind: "waiting", step: "review" } as const;
  const check = {
    ...{ requestId: "1", head: "a", base: "b", at, events: [] },
    answer: { kind: "ask", at, reason: "Because.", question: "Which?" },
  };
  const runs = [
    undefined,
    run({ kind: "waiting", step: "code" }),
    run(review),
    run({ ...review, you: true }),
    run({ ...review, project: "missing" }),
    run({ kind: "stopped", step: "review", at, reason: "It failed." }),
    run({ kind: "ready", at }),
    run({ kind: "ready", at }, { checks: [check] }),
    run({ kind: "ready", at }, { dismissed: true, done: ["code"] }),
  ].map((run) => ({ run }));
  const hidden = { kind: "missing", reason: "Hidden." } as const;
  const turns: { turn: Turn }[] = [
    { turn: { kind: "none" } },
    { turn: { kind: "working" } },
    { turn: { kind: "done", rested: true } },
    { turn: { kind: "done", rested: false } },
    { turn: { kind: "unsure", rested: true, note: "Nobody can tell." } },
    { turn: { kind: "lost", reason: "It failed." } },
    { turn: { kind: "lost", reason: "Hidden.", hidden } },
  ];
  const endings: Pick<StepFacts, "ending" | "wasAsked">[] = [
    { ending: undefined, wasAsked: false },
    { ending: undefined, wasAsked: true },
    { ending: { kind: "finished" }, wasAsked: true },
    { ending: { kind: "open" }, wasAsked: true },
    { ending: { kind: "needsYou", reason: "Which?" }, wasAsked: true },
  ];
  const booleans = [false, true];
  const waits = booleans.flatMap((finished) =>
    booleans.flatMap((merged) =>
      booleans.map((needsMerge) => ({
        ...{ waited: { finished, merged }, needsMerge: needsMerge || merged },
      })),
    ),
  );
  const places = [undefined, "open" as const, "done" as const].map((here) => ({
    here,
  }));
  const steps = booleans.map((finished) => ({
    step: {
      ...{ state: { kind: "working" as const } },
      finished: finished || undefined,
    },
  }));
  const now = 10 * hour;
  const ages = [1, 5].map((h) => ({ now, startedAt: now - h * hour }));
  const pulls: StepPull[] = [
    { kind: "not asked" },
    { kind: "unread" },
    { kind: "read" },
    ...(["OPEN", "CLOSED", "MERGED"] as const).map((state) => ({
      kind: "read" as const,
      found: { number: 7, url: "https://github.com/example/app/pull/7", state },
    })),
  ];
  let count = 0;
  for (const facts of each(
    each(each(turns, endings), each(runs, places)),
    each(waits, each(steps, ages)),
  ) as StepFacts[])
    for (const pull of pulls) {
      count++;
      const { state } = decideStep(facts, pull);
      const said = () => JSON.stringify([facts, pull, state]);
      if (needsOwner(state))
        assert.ok("reason" in state && state.reason?.trim(), said());
      const { ending, run, turn } = facts;
      // Its workflow has limits of its own.
      if (
        turn.kind === "working" &&
        now - facts.startedAt > 4 * hour &&
        (!run || run.dismissed) &&
        pull.kind !== "unread"
      )
        assert.ok(needsOwner(state) || state.kind === "done", said());
      const isAtWork =
        ["none", "working"].includes(turn.kind) ||
        ("rested" in turn && !turn.rested) ||
        ("hidden" in turn && !!turn.hidden) ||
        ending?.kind === "open" ||
        (!run?.dismissed && run?.state.kind === "waiting");
      if (pull.kind !== "unread" && !isAtWork)
        assert.ok(!["working", "review"].includes(state.kind), said());
    }
  assert.ok(count > 50_000, String(count));
});

const flow = { use: "flow" } as const;
const alone = { use: "alone" } as const;

// Several agents work at the same time, so there are many more orders.
const few: Limits = { wrong: 1, acts: 0 };

// What the owner does with one plan is what another one has to survive.
const answers: Limits = { wrong: 0, acts: 2 };

const kinds: [PlanKind, Limits?][] = [
  [{ name: "a step without a workflow", steps: [alone] }],
  [{ name: "a step that says how it ends", steps: [alone], told: true }],
  [{ name: "a step with a workflow", steps: [flow] }],
  [{ name: "a step that stays on this Mac", steps: [{ use: "here" }] }],
  [{ name: "a step with a design", steps: [{ use: "design" }] }],
  [
    {
      name: "a step on another computer",
      steps: [alone, { use: "flow", after: [[1, "finished"]] }],
      elsewhere: true,
    },
    few,
  ],
  [
    {
      name: "a step that waits for the end of another",
      steps: [alone, { use: "flow", after: [[1, "finished"]] }],
    },
    few,
  ],
  [
    {
      name: "a step that waits for the code of another",
      steps: [{ use: "here" }, { use: "here", after: [[1, "code"]] }],
    },
    few,
  ],
  [
    {
      name: "a step that waits for the merge of another",
      steps: [flow, { use: "alone", after: [[1, "merged"]] }],
    },
  ],
  [
    {
      name: "three steps in a row",
      steps: [
        flow,
        { use: "flow", after: [[1, "merged"]] },
        { use: "alone", after: [[2, "finished"]] },
      ],
    },
    few,
  ],
  [
    {
      name: "a step that waits for two others",
      steps: [
        alone,
        flow,
        {
          use: "alone",
          after: [
            [1, "finished"],
            [2, "merged"],
          ],
        },
      ],
    },
    few,
  ],
  ...(["finished", "code", "merged"] as const).map(
    (until): [PlanKind, Limits] => {
      const use = until === "code" ? "here" : "alone";
      return [
        {
          name: `a step that waits until one of another plan ${until === "code" ? "has its code" : `is ${until}`}`,
          steps: [{ use: "alone", waits: [[1, until]] }],
          other: { steps: [{ use }] },
        },
        // Here a workflow goes on too, so there are many more orders.
        until === "code" ? { ...answers, acts: 1 } : answers,
      ];
    },
  ),
  [
    {
      name: "two plans that wait for each other without a circle",
      steps: [alone, { use: "alone", waits: [[1, "finished"]] }],
      other: { steps: [{ use: "alone", waits: [[1, "finished"]] }] },
    },
    { ...answers, acts: 1 },
  ],
];

const stepsOf = (world = now()) => runningOf(world).flatMap((r) => r.steps);

const minutesOfDays = (days: number) => days * 24 * 60;

const shows = (world: PlanWorld) =>
  plansOf(world)
    .flatMap((r) => r.steps)
    .map(({ state, title }) => {
      const more =
        "reason" in state ? state.reason : "note" in state && state.note;
      return `${title.toLowerCase()} is ${state.kind}${more ? `: ${more}` : ""}`;
    })
    .join(", ");

const isTime = (state: StepState) =>
  "reason" in state &&
  !!state.reason &&
  /hours|days have passed/.test(state.reason);

type Failed = Failure<PlanWorld>;
type Nodes = Node<PlanWorld>[];

const isUnsaid = (world: PlanWorld) =>
  stepsOf(world).some(
    ({ state }) =>
      needsOwner(state) && !("reason" in state && state.reason?.trim()),
  );

const unsaid = "it needs you and does not say why";

// Nobody answers any more, and the other engines gave up after 14 days.
async function silence(nodes: Nodes) {
  const failures: Failed[] = [];
  for (const node of nodes) {
    if (!runningOf(node.world).length) continue;
    for (const [name, outage] of Object.entries(outages)) {
      load({ ...node.world, outage });
      for (const minutes of [3, 61, 61, minutesOfDays(1), minutesOfDays(15)]) {
        pass(minutes);
        await check();
      }
      letOthersEnd();
      for (const minutes of [3, 3, minutesOfDays(15), 61, 61]) {
        pass(minutes);
        await check();
      }
      if (isSilent())
        failures.push(failure(node, `30 days ${name}, and ${shows(now())}`));
      else if (isUnsaid(now()))
        failures.push(failure(node, `30 days ${name}, and ${unsaid}`));
    }
  }
  return failures;
}

const waitsForPlugin = (state: StepState) =>
  state.kind === "waiting" && !!state.queue?.tool?.plugin;

// The computer of the work is off for 20 days, or the plugin of its next starts is missing.
// Nothing stops because of that, or once it is back.
async function away(nodes: Nodes, outage: "computer" | "plugin" = "computer") {
  const failures: Failed[] = [];
  for (const node of nodes) {
    if (outage === "computer" && !node.world.kind.elsewhere) return [];
    if (!runningOf(node.world).length) continue;
    load({ ...node.world, outage });
    await check();
    // The agent of a step that started goes on without the plugin, with its own limits.
    // By ID, because one of two plans can end meanwhile.
    const held = new Set(
      stepsOf().flatMap(({ launch, state }) =>
        outage === "computer" || waitsForPlugin(state)
          ? [launch.requestId]
          : [],
      ),
    );
    for (const minutes of [3, 61, 61, minutesOfDays(1), minutesOfDays(19)]) {
      pass(minutes);
      await check();
    }
    load({ ...now(), ...other.ended() });
    for (let i = 0; i < 2; i++) {
      await check();
      pass(3);
    }
    const before = new Map(
      stepsOf(node.world).map((s) => [s.launch.requestId, digest(s.state)]),
    );
    if (
      stepsOf().some(
        ({ launch, state }) =>
          held.has(launch.requestId) &&
          ((isTime(state) && digest(state) !== before.get(launch.requestId)) ||
            // Without its project, nothing starts anyway.
            (!now().gone && waitsForPlugin(state))),
      )
    )
      failures.push(failure(node, `20 days without it → ${shows(now())}`));
  }
  return failures;
}

// A new try goes on, and does not stop for the same reason. Neither does it stop because of a
// time after the owner took 20 days.
async function again(nodes: Nodes) {
  const failures: Failed[] = [];
  for (const node of nodes) {
    const names = () =>
      eventsOf().filter(
        (e) => e.by === "owner" && !/stops|left out/.test(e.name),
      );
    load(node.world);
    for (const { name } of names()) {
      load(node.world);
      pass(minutesOfDays(20));
      await check();
      const event = eventsOf().find((e) => e.name === name);
      // Its answer came too late, for example for a step that was stopped meanwhile.
      if (!event) continue;
      const before = stepsOf();
      const working = new Set(
        now().agents.flatMap((a) => (a.status === "running" ? [a.job] : [])),
      );
      await event.run();
      for (let i = 0; i < 2; i++) {
        await check();
        pass(3);
      }
      const stopped = stepsOf().find((step) => {
        const { afterPlans, key, launch, state, title } = step;
        const old = before.find((s) => s.key === key);
        // Ducky says to the owner why it refuses a new try.
        const isNew = old && old.launch.requestId !== launch.requestId;
        return (
          name.startsWith(title.toLowerCase() + " ") &&
          // The project is still not there, or Ducky refused the click.
          ((isTime(state) &&
            !now().gone &&
            // It worked alone all that time, whatever the owner looked at.
            !working.has(launch.requestId) &&
            JSON.stringify(state) !== JSON.stringify(old?.state)) ||
            (isNew &&
              needsOwner(state) &&
              // Only the owner knows if it can go without the code of the other plan.
              !(
                state.kind === "stopped" &&
                state.lost &&
                afterPlans?.every((w) => w.until === "code")
              )))
        );
      });
      if (stopped)
        failures.push(
          failure(node, `20 days pass → ${name} → ${shows(now())}`),
        );
    }
  }
  return failures;
}

const asks = (nodes: Nodes) =>
  nodes.flatMap((n) => (isUnsaid(n.world) ? [failure(n, unsaid)] : []));

const once = (nodes: Nodes) =>
  nodes.flatMap((n) => n.world.broken.slice(0, 1).map((w) => failure(n, w)));

const seen = new Set<string>();

for (const [kind, most] of kinds)
  test(kind.name, async (t) => {
    const began = performance.now();
    begin(kind);
    const found = await explore(rules, most);
    const { differences, nodes, overs } = found;
    for (const [table, lines] of Object.entries({
      ...{ stepStates, untils, between },
    }))
      for (const [name, line] of Object.entries(lines))
        if (
          typeof line === "function" &&
          [...nodes.map((n) => n.world), ...overs].some(line)
        )
          seen.add(`${table}.${name}`);
    report(t, { name: kind.name, most }, found, began, {
      "key: two situations with the same key differ": differences,
      ends: storiesOf(ends(nodes, (w) => !isSilent(w))),
      silence: storiesOf(await silence(nodes)),
      away: storiesOf(await away(nodes)),
      plugin: storiesOf(await away(nodes, "plugin")),
      again: storiesOf(await again(nodes)),
      asks: storiesOf(asks(nodes)),
      limits: storiesOf(limits(nodes)),
      once: storiesOf(once(nodes)),
    });
  });

test("Every state of a step and of its waits is reached", () => {
  for (const [table, lines] of Object.entries({
    ...{ stepStates, untils, between },
  }))
    for (const [name, line] of Object.entries(lines))
      if (typeof line === "function")
        assert.ok(
          seen.has(`${table}.${name}`),
          `"${name}" of the table "${table}" was never reached.`,
        );
});
