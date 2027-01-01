import "../testing/setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  backLimit,
  completionState,
  judgeLimit,
} from "../shared/completions.ts";
import { changeLimit, changesOf, returnLimit } from "../shared/approval.ts";
import { afterHours } from "../shared/later.ts";
import * as designs from "./forever-designs.fixture.ts";
import * as designEvents from "./forever-designs-events.fixture.ts";
import {
  ends,
  explore,
  failure,
  limits,
  outages,
  play,
  storiesOf,
  type Failure,
  type Limits,
  type Node,
  type Rules,
} from "./forever-explore.fixture.ts";
import { report } from "./forever-prove.fixture.ts";
import * as results from "./forever-results.fixture.ts";
import {
  closeWorld,
  openWorld,
  other,
  pass,
  services,
  setAgent,
  type World,
} from "./forever.fixture.ts";

before(openWorld);
after(closeWorld);

const minutesOfDays = (days: number) => days * 24 * 60;

// What the rules need to know of a world, next to what the search does.
type Subject<W, E> = {
  rules: Rules<W>;
  lines: Record<string, Record<string, designs.Line<W>>>;
  isOver: (world: W) => boolean;
  waitsForOwner: (world?: W) => boolean;
  // Where it waits, in a few words.
  shows: (world: W) => string;
  // Why it needs the owner. Undefined when it does not.
  why: (world: W) => string | undefined;
  createEngine: () => E;
  check: (engine: E) => Promise<unknown>;
  set: (outage?: World["outage"]) => void;
};

const ofDesigns: Subject<designs.DesignWorld, designs.Engines> = {
  ...{ rules: designEvents.rules, lines: designs.lines },
  ...{ isOver: designs.isOver, waitsForOwner: designs.waitsForOwner },
  shows: ({ designs: [design], view }) =>
    [
      `the design is ${view?.state.kind ?? "unknown"}`,
      view?.opinion?.state?.kind === "working" && "its second opinion works",
      view?.decides === "lead" && "the Chief of Staff decides",
      design.returns?.at(-1) &&
        !design.returns.at(-1)!.settled &&
        "it came back",
      view?.note,
    ]
      .filter(Boolean)
      .join(", "),
  why: ({ view }) => {
    if (!view) return;
    const { state, stuck } = view;
    if (stuck !== undefined) return stuck;
    // The text itself is what the owner reads.
    return state.kind === "missing" ? state.reason : undefined;
  },
  ...{ createEngine: designs.createEngines, check: designs.check },
  set: (outage) => designs.set({ outage }),
};

const ofResults: Subject<
  results.ResultWorld,
  ReturnType<typeof results.createEngine>
> = {
  ...{ rules: results.rules, lines: results.lines },
  ...{ isOver: results.isOver, waitsForOwner: results.waitsForOwner },
  shows: ({ completions: [value] }) =>
    [`the result is ${completionState(value).kind}`, value.hold?.note]
      .filter(Boolean)
      .join(", "),
  why: ({ completions: [value] }) => {
    const state = completionState(value);
    return ["asks", "evaluated", "kept", "silent"].includes(state.kind) &&
      "reason" in state
      ? state.reason
      : state.kind === "question"
        ? state.question
        : undefined;
  },
  ...{ createEngine: results.createEngine, check: results.check },
  set: (outage) => results.load({ ...results.now(), outage }),
};

const unsaid = "it needs you and does not say why";

// Nobody answers any more. One engine sees all of it, because it counts some minutes in its
// memory.
async function silence<W, E>(
  { check, createEngine, rules, set, shows, why, ...of }: Subject<W, E>,
  nodes: Node<W>[],
) {
  const failures: Failure<W>[] = [];
  for (const node of nodes) {
    if (of.isOver(node.world) || of.waitsForOwner(node.world)) continue;
    for (const [name, outage] of Object.entries(outages)) {
      rules.load(node.world);
      set(outage);
      const engine = createEngine();
      for (const minutes of [3, 61, 61, minutesOfDays(1), minutesOfDays(15)]) {
        pass(minutes);
        await check(engine);
      }
      for (const minutes of [3, 61, minutesOfDays(15), 61, 61]) {
        if (of.waitsForOwner()) break;
        pass(minutes);
        await check(engine);
      }
      if (!of.waitsForOwner())
        failures.push(
          failure(node, `30 days ${name}, and ${shows(rules.now())}`),
        );
      else if (why(rules.now())?.trim() === "")
        failures.push(failure(node, `30 days ${name}, and ${unsaid}`));
    }
  }
  return failures;
}

// Whether it names a limit that is over. The time that the owner has is none.
const saysTime = (why?: string) =>
  /\d+ (days|hours)/.test(why?.replace(afterHours, "") ?? "");

// The computer of the work is off for 20 days. No limit counts then, and each one starts again
// once it is back.
async function away<W extends { kind: { elsewhere?: true } }, E>(
  { check, createEngine, rules, set, shows, why, ...of }: Subject<W, E>,
  nodes: Node<W>[],
) {
  const failures: Failure<W>[] = [];
  for (const node of nodes) {
    if (!node.world.kind.elsewhere) return [];
    if (of.isOver(node.world) || of.waitsForOwner(node.world)) continue;
    rules.load(node.world);
    set("computer");
    const engine = createEngine();
    for (const minutes of [3, 61, minutesOfDays(1), minutesOfDays(19)]) {
      await check(engine);
      pass(minutes);
    }
    await check(engine);
    if (of.waitsForOwner())
      failures.push(
        failure(node, `20 days without it, and ${shows(rules.now())}`),
      );
    rules.load({ ...rules.now(), ...other.ended() });
    await rules.check();
    pass(3);
    await rules.check();
    if (saysTime(why(rules.now())))
      failures.push(
        failure(node, `it is back after 20 days → ${shows(rules.now())}`),
      );
  }
  return failures;
}

const works = ({ agents }: { agents: { status: string }[] }) =>
  agents.some((a) => a.status === "running");

// What the owner does after 20 days never ends because of that time.
async function acted<W extends { agents: { status: string }[] }, E>(
  { rules, why, isOver, waitsForOwner }: Subject<W, E>,
  nodes: Node<W>[],
) {
  const failures: Failure<W>[] = [];
  const isOverdue = (world: W) => saysTime(why(world));
  const deeds = () =>
    rules
      .eventsOf()
      .filter((e) => e.by === "owner" && !/stops|skips/.test(e.name));
  for (const node of nodes) {
    if (isOver(node.world) || !waitsForOwner(node.world)) continue;
    rules.load(node.world);
    for (const { name } of deeds()) {
      rules.load(node.world);
      pass(minutesOfDays(20));
      await rules.check();
      // An agent that works for that long is late, whatever the owner does.
      if (works(node.world) && isOverdue(rules.now())) continue;
      const event = deeds().find((e) => e.name === name);
      if (!event) continue;
      await event.run();
      for (let i = 0; i < 2; i++) {
        await rules.check();
        pass(3);
      }
      const reason = why(rules.now());
      if (isOverdue(rules.now()))
        failures.push(failure(node, `20 days pass → ${name} → ${reason}`));
    }
  }
  return failures;
}

const asks = <W, E>({ why }: Subject<W, E>, nodes: Node<W>[]) =>
  nodes.flatMap((n) =>
    why(n.world)?.trim() === "" ? [failure(n, unsaid)] : [],
  );

const once = <W extends { broken: string[] }>(nodes: Node<W>[]) =>
  nodes.flatMap((n) => n.world.broken.slice(0, 1).map((w) => failure(n, w)));

const seen = new Set<string>();

function prove<
  W extends {
    agents: { status: string }[];
    broken: string[];
    kind: { elsewhere?: true };
  },
  E,
>(subject: Subject<W, E>, name: string, begin: () => void, most?: Limits) {
  const { isOver, lines, rules, waitsForOwner } = subject;
  test(name, async (t) => {
    const began = performance.now();
    begin();
    const found = await explore(rules, most);
    const { differences, nodes, overs } = found;
    const worlds = [...nodes.map((n) => n.world), ...overs];
    const names = new Set(
      nodes.flatMap((n) => n.next.map(({ event }) => event.name)),
    );
    for (const [table, all] of Object.entries(lines))
      for (const [state, line] of Object.entries(all))
        if (
          typeof line === "function"
            ? worlds.some(line)
            : typeof line === "string" &&
              [...names].some((name) => name.includes(line))
        )
          seen.add(`${table}.${state}`);
    report(t, { name, most }, found, began, {
      "key: two situations with the same key differ": differences,
      ends: storiesOf(ends(nodes, (w) => isOver(w) || waitsForOwner(w))),
      silence: storiesOf(await silence(subject, nodes)),
      away: storiesOf(await away(subject, nodes)),
      acted: storiesOf(await acted(subject, nodes)),
      asks: storiesOf(asks(subject, nodes)),
      limits: storiesOf(limits(nodes)),
      once: storiesOf(once(nodes)),
    });
  });
}

const ofDesign: [designs.DesignKind, Limits?][] = [
  [{ name: "a design that you approve" }],
  [{ name: "a design whose builder has a workflow", flow: true }],
  [
    { name: "a design that the Chief of Staff approves", lead: true },
    { wrong: 1, acts: 0 },
  ],
  [
    { name: "a design with answers to its Architect", answers: true },
    { wrong: 1, acts: 0 },
  ],
  [
    { name: "a design with a second opinion", opinion: true },
    { wrong: 1, acts: 3 },
  ],
  [
    {
      name: "a design on another computer",
      ...{ lead: true, answers: true, opinion: true, elsewhere: true },
    },
    { wrong: 1, acts: 0 },
  ],
  [
    {
      name: "a design that the owner approves first",
      ...{ lead: "later", answers: "later" },
    },
  ],
  [
    {
      name: "a design with everything on",
      ...{ lead: true, answers: true, opinion: true, flow: true },
    },
    { wrong: 1, acts: 0 },
  ],
];

for (const [kind, most] of ofDesign)
  prove(ofDesigns, kind.name, () => designs.begin(kind), most);

const ofResult: [results.ResultKind, Limits?][] = [
  [{ name: "a result that you complete" }, { wrong: 1, acts: 2 }],
  [{ name: "a result that Ducky completes", lead: true }],
  [{ name: "an agent that found nothing to change", writes: true, lead: true }],
  [{ name: "a result on another computer", lead: true, elsewhere: true }],
  [{ name: "an idea to evaluate", idea: true }],
  [{ name: "an agent whose goal you correct", writes: true, goal: true }],
];

for (const [kind, most] of ofResult)
  prove(ofResults, kind.name, () => results.begin(kind), most);

test("Every state of a design and of a result is reached", () => {
  for (const { lines } of [ofDesigns, ofResults])
    for (const [table, all] of Object.entries(lines))
      for (const [name, line] of Object.entries(all))
        if (typeof line !== "object")
          assert.ok(
            seen.has(`${table}.${name}`),
            `"${name}" of the table "${table}" was never reached.`,
          );
});

const ofDesignRules = designEvents.rules;
const needsOwner = () => designs.waitsForOwner();
const times = <T>(count: number, all: T[]) =>
  Array.from({ length: count }, () => all).flat();

// With one engine. Gives the minutes until the owner has to act.
async function minutesUntilOwner() {
  const engines = designs.createEngines();
  for (let minutes = 0; minutes < 300; minutes++) {
    await designs.check(engines);
    if (needsOwner()) return minutes;
    pass(1);
  }
  assert.fail("The owner never has to act.");
}

test("The Chief of Staff asks for a change only so often", async () => {
  designs.begin({ name: "changes", lead: true });
  await play(
    ofDesignRules,
    ...["the Architect writes", "reading the task, ends with nothing"],
    ...times(changeLimit, ["asks for a change", "the Architect writes"]),
  );
  assert.equal(needsOwner(), false);
  await play(ofDesignRules, "asks for a change");
  assert.equal(needsOwner(), true);
  assert.equal(changesOf(designs.design().checks), changeLimit);
});

test("A builder brings its design back only so often", async () => {
  designs.begin({ name: "returns" });
  await play(
    ofDesignRules,
    ...["the Architect writes", "the owner approves"],
    ...times(returnLimit, [
      ...["the design cannot work", "the Architect writes"],
      "the owner approves",
    ]),
  );
  assert.equal(designs.now().view?.stuck, undefined);
  await play(ofDesignRules, "the design cannot work");
  assert.ok(designs.now().view?.stuck);
  const { launches } = designs.now();
  const got = designs
    .design()
    .returns!.filter(({ id }) => launches.some((l) => l.requestId === id));
  assert.equal(got.length, returnLimit);
});

test("A start that its tool never confirms needs the owner after an hour", async () => {
  designs.begin({ name: "tries", lead: true });
  await play(ofDesignRules);
  designs.set({ file: 1, texts: 1, refuses: true });
  const [architect] = designs.now().agents;
  setAgent(architect.id, { status: "done", completed: true });
  const minutes = await minutesUntilOwner();
  assert.ok(minutes >= 60 && minutes <= 70, String(minutes));
});

// The tool lists its agents, and does not say what they wrote.
async function unread(run: () => Promise<void>) {
  const [tool] = services.orchestrators;
  const { answer } = tool;
  tool.answer = async () => {
    throw Error("private");
  };
  try {
    await run();
  } finally {
    tool.answer = answer;
  }
}

test("Last words that nobody can read hold a design back for ten minutes", () =>
  unread(async () => {
    designs.begin({ name: "reads", answers: true });
    await play(ofDesignRules);
    const [architect] = designs.now().agents;
    setAgent(architect.id, { status: "done", completed: true });
    const minutes = await minutesUntilOwner();
    assert.ok(minutes >= 10 && minutes <= 15, String(minutes));
  }));

test("The same for the last words of its builder", async () => {
  designs.begin({ name: "reads", flow: true });
  await play(ofDesignRules, "the Architect writes", "the owner approves");
  const builder = designs.now().agents.at(-1)!;
  setAgent(builder.id, { status: "done", completed: true });
  await unread(async () => {
    // Its workflow asks for the pull request only then.
    const engines = designs.createEngines();
    let minutes = 0;
    const isHeld = () => {
      const { run } = designs.now();
      return run?.state.kind === "waiting" && run.state.step === "code";
    };
    for (; minutes < 60; minutes++) {
      await designs.check(engines);
      if (!isHeld()) break;
      pass(1);
    }
    assert.ok(minutes >= 10 && minutes <= 15, String(minutes));
  });
});

const ofResultRules = results.rules;

test("The check sends a result back only so often", async () => {
  results.begin({ name: "back", lead: true });
  await play(
    ofResultRules,
    ...["the agent gives its result", "reading the task, ends with nothing"],
    ...times(backLimit, ["sends it back", "the agent gives its result"]),
  );
  assert.equal(results.waitsForOwner(), false);
  await play(ofResultRules, "sends it back");
  assert.equal(completionState(results.result()).kind, "asks");
});

test("A text that changes after each check needs the owner", async () => {
  results.begin({ name: "text", lead: true });
  await play(
    ofResultRules,
    ...["the agent gives its result", "reading the task, ends with nothing"],
  );
  for (let i = 0; i < judgeLimit; i++) {
    assert.equal(completionState(results.result()).kind, "checking");
    await play(ofResultRules, "the text of the task changes", "it is complete");
  }
  assert.equal(completionState(results.result()).kind, "asks");
});
