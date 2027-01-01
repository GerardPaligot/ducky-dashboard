import "../testing/setup.ts";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { folder } from "../testing/folder.ts";
import * as designs from "./forever-designs.fixture.ts";
import * as designEvents from "./forever-designs-events.fixture.ts";
import {
  explore,
  play,
  settle,
  storyOf,
  type Limits,
  type Node,
  type Rules,
} from "./forever-explore.fixture.ts";
import * as results from "./forever-results.fixture.ts";
import { waitsForOwner } from "./forever-rules.fixture.ts";
import { rules as workflowRules } from "./forever-search.fixture.ts";
import { kinds, type KindName } from "./forever-tables.fixture.ts";
import {
  begin,
  changesBefore,
  closeWorld,
  crashAfter,
  openWorld,
  type World,
} from "./forever.fixture.ts";
import { world } from "./workflows.fixture.ts";

before(openWorld);
after(closeWorld);

type Known = Pick<World, "agents" | "broken" | "launches" | "merges" | "talks">;

// What Ducky did between two situations, in a few words.
const didOf = (from: Known, to: Known) =>
  [
    ...to.launches
      .slice(from.launches.length)
      .map((l) => l.profile + (l.existingAgentId ? " again" : "")),
    to.merges.length > from.merges.length && "merge",
    to.talks.length > from.talks.length && "talk",
  ]
    .filter(Boolean)
    .join();

// One situation for each thing that Ducky does, at each place where it does it.
function pick<W extends Known>(
  nodes: Node<W>[],
  placeOf: (world: W) => string,
) {
  const found = new Map<string, { from: Node<W>; name: string }>();
  for (const from of nodes)
    for (const { event, to } of from.next) {
      if (to.from !== from) continue;
      const places = [placeOf(from.world), placeOf(to.world)];
      const key = [...places, didOf(from.world, to.world)].join(" → ");
      if (!found.has(key)) found.set(key, { from, name: event.name });
    }
  return [...found.values()];
}

function proveCrashes<W extends Known>(
  name: string,
  {
    rules,
    start,
    limits,
    placeOf,
    asks,
    last,
  }: {
    rules: Rules<W>;
    start: () => unknown;
    limits: Limits;
    placeOf: (world: W) => string;
    // Whether the owner has to act, or it is over.
    asks: (world: W) => boolean;
    // Without it, nobody asks the owner yet.
    last?: string;
  },
) {
  test(`A crash after each change ends as without it: ${name}`, async (t) => {
    await start();
    const { nodes } = await explore(rules, limits);
    const picked = pick(nodes, placeOf);
    const failures = new Set<string>();
    // A start that nobody confirmed can leave another history behind, with the same end.
    const shows = () => {
      const world = rules.now();
      const works = world.agents.filter((a) => a.status === "running");
      return `${placeOf(world)}, ${works.length} at work`;
    };
    let crashes = 0;
    for (const { from, name } of picked) {
      const story = () => `${storyOf(from)} → ${name}`;
      const begin = async () => {
        crashAfter();
        rules.load(from.world);
        await rules
          .eventsOf()
          .find((e) => e.name === name)!
          .run();
      };
      await begin();
      const many = 1_000_000;
      crashAfter(many);
      await settle(rules, story);
      const end = shows();
      const changes = many - changesBefore();
      for (let k = 0; k < changes; k++) {
        await begin();
        crashAfter(k);
        await settle(rules, story).catch(() => {});
        crashAfter();
        crashes++;
        await settle(rules, story);
        // A start that nobody confirmed needs the owner some minutes later.
        for (let i = 0; i < 12 && shows() !== end && !asks(rules.now()); i++) {
          rules.pass(10);
          await settle(rules, story);
        }
        const event = rules.eventsOf().find((e) => e.name === last);
        if (event && shows() !== end && !asks(rules.now())) {
          await event.run();
          await settle(rules, story);
        }
        const now = rules.now();
        const crash = `${story()} → a crash after ${k} of ${changes} changes`;
        for (const what of now.broken) failures.add(`${crash}: ${what}`);
        if (shows() !== end && !asks(now))
          failures.add(
            `${crash}: it ends with ${shows()}, and not with ${end}`,
          );
      }
    }
    t.diagnostic(`${name}: ${picked.length} situations, ${crashes} crashes`);
    assert.equal(failures.size, 0, "\n" + [...failures].slice(0, 5).join("\n"));
  });
}

// The stories go on after these words.
const ofWorkflow = (
  name: KindName,
  { last, ...limits }: Limits & { last?: string },
  ...words: string[]
) =>
  proveCrashes([name, words.at(-1)].filter(Boolean).join(", "), {
    last,
    ...{
      rules: workflowRules,
      async start() {
        begin({ name, ...kinds[name] });
        if (words.length) await play(workflowRules, ...words);
      },
    },
    limits,
    // Its author works in the first two steps, and both say the same on a plan.
    placeOf: ({ run: { state } }) =>
      `${state.kind} ${"step" in state ? state.step.replace("open", "code") : ""}`,
    asks: (world) => !!world.run.dismissed || waitsForOwner(world),
  });

const few = { wrong: 1, acts: 0 };

ofWorkflow("everything on", { wrong: 0, acts: 0 });
ofWorkflow("merged by Ducky", few);
ofWorkflow("an early start", { wrong: 0, acts: 0 });
ofWorkflow("reviewed in Ducky", few);
// The owner is asked about a lost message once the slow reviewer ended.
ofWorkflow("a slow reviewer in Ducky", {
  ...few,
  last: "the reviewer 2 finds nothing",
});
// The Chief of Staff then looks, and can say that nothing is left to do.
ofWorkflow(
  "merged by you, with answers",
  { wrong: 0, acts: 0 },
  ...["the task, ends with nothing", "the author writes the code"],
  ...["opens the pull request", "CI passes", "sends the work back"],
  "who got the work back ends with nothing",
);
// The time of the owner ends: the recommendation goes out, and a blocked agent is looked at.
ofWorkflow(
  "answers after the owner",
  { wrong: 0, acts: 1 },
  ...["the task, ends with nothing", "the author writes the code"],
  ...["opens the pull request", "CI passes", "asks the owner"],
);
ofWorkflow(
  "answers after the owner",
  { wrong: 0, acts: 1 },
  "the task, ends with nothing",
  "the author asks inside its turn",
);

proveCrashes("a design", {
  rules: designEvents.rules,
  start: () =>
    designs.begin({
      name: "a design",
      ...{ lead: true, answers: true, opinion: true, flow: true },
    }),
  limits: few,
  placeOf: ({ view }) => `${view?.state.kind}`,
  asks: (world) => designs.isOver(world) || designs.waitsForOwner(world),
});

proveCrashes("a design that the owner approves first", {
  rules: designEvents.rules,
  start: () =>
    designs.begin({
      name: "a design that the owner approves first",
      ...{ lead: "later", answers: "later", flow: true },
    }),
  limits: { wrong: 0, acts: 1 },
  placeOf: ({ view }) => `${view?.state.kind}`,
  asks: (world) => designs.isOver(world) || designs.waitsForOwner(world),
});

proveCrashes("a result", {
  rules: results.rules,
  start: () => results.begin({ name: "a result", lead: true }),
  limits: few,
  placeOf: (world) => `${results.result(world).events.at(-1)?.kind}`,
  asks: (world) => results.isOver(world) || results.waitsForOwner(world),
});

test("A real start and a real message reach their tool once, also after a crash just then", async (t) => {
  closeWorld();
  const w = await world(t, { openPR: true });
  const copy = join(folder("crash"), "ducky.db");
  // What a crash leaves, from the moment when the tool has the request.
  const crashDuring = async (
    run: () => Promise<unknown>,
    // What happens while Ducky is away.
    meanwhile = () => {},
  ) => {
    rmSync(copy, { force: true });
    w.state.answer = async () => {
      w.state.answer = undefined;
      w.sql("VACUUM INTO ?", copy);
    };
    await run();
    assert.ok(existsSync(copy), "The tool got nothing.");
    await w.restart(() => {
      for (const end of ["", "-wal", "-shm"])
        rmSync(w.dbPath + end, { force: true });
      copyFileSync(copy, w.dbPath);
      meanwhile();
    });
    for (let i = 0; i < 4; i++) {
      await w.observe();
      w.pass(3);
    }
  };
  const request = w.approved();
  await crashDuring(() => w.launch(request));
  // The page sends a click again after a lost answer.
  await w.launch(request);
  assert.equal(w.state.started.length, 1);
  w.write(request);
  // The agent rests again before Ducky is back, so it could get the message once more.
  await crashDuring(
    () => w.observe(),
    () => w.end(w.agent(request.requestId)),
  );
  assert.equal(w.state.sent.length, 1);
  // Its workflow goes on once the pull request is there.
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.sent.length, 1);
});
