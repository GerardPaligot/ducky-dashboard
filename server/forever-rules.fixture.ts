// What has to be true in every situation of a workflow. Each rule gives the shortest story that
// breaks it, or nothing.
import { askingBlock } from "../shared/blocked.ts";
import { canResume, lacksProject, showRun } from "../shared/workflows-runs.ts";
import {
  check,
  createEngine,
  load,
  now,
  other,
  pass,
  set,
  type World,
} from "./forever.fixture.ts";
import { eventsOf } from "./forever-events.fixture.ts";
import { isOpen } from "./forever-jobs.fixture.ts";
import * as graph from "./forever-explore.fixture.ts";
import { keyOf, type Search } from "./forever-search.fixture.ts";
import { lines, type KindName } from "./forever-tables.fixture.ts";

const minutes = (hours: number) => hours * 60;
const days = (n: number) => minutes(24 * n);

const isOver = ({ run }: World) => !!run.dismissed;

// The task says it, or its agent waits for a permission or an answer in its tool.
export const waitsForOwner = ({ agents, run }: World) =>
  run.state.kind !== "waiting" ||
  !!run.state.you ||
  lacksProject(run) ||
  agents.some((a) => a.status === "waiting" && isOpen(run, a.job));

const shows = ({ run }: World) => {
  const { state } = run;
  if (state.kind === "waiting")
    return `it waits at ${state.step}${state.note ? `: ${state.note}` : ""}`;
  return state.kind === "stopped" ? `it stops: ${state.reason}` : "it is ready";
};

export type Failure = graph.Failure<World>;

const failure = graph.failure<World>;

export const ends = ({ nodes }: Search) =>
  graph.ends(nodes, (world) => isOver(world) || waitsForOwner(world));

export const limits = ({ nodes }: Search) => graph.limits(nodes);

const silences = [...[3, 61, 61, minutes(25), minutes(25), days(15), 61, 61]];

// Why it needs the owner, or undefined when it does not.
const whyOwner = ({ run }: World) => {
  const { state } = run;
  if (state.kind === "stopped") return state.reason;
  return state.kind === "waiting" && (state.you || lacksProject(run))
    ? (askingBlock(run)?.asks.reason ?? state.note ?? "")
    : undefined;
};

const isUnsaid = (world: World) => whyOwner(world)?.trim() === "";

const unsaid = "it needs you and does not say why";

// Nobody answers any more. One engine sees all of it, because it counts some minutes in its
// memory.
export async function silence({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    if (isOver(node.world) || waitsForOwner(node.world)) continue;
    for (const [name, outage] of Object.entries(graph.outages)) {
      load({ ...node.world, outage });
      const engine = createEngine();
      for (const wait of silences) {
        pass(wait);
        await check(engine);
        if (waitsForOwner(now())) break;
      }
      if (!waitsForOwner(now()))
        failures.push(failure(node, `15 days ${name}, and ${shows(now())}`));
      else if (isUnsaid(now()))
        failures.push(failure(node, `15 days ${name}, and ${unsaid}`));
    }
  }
  return failures;
}

// The computer of the work is off for 20 days. No limit counts then, and each one starts again
// once it is back.
export async function away({ kind, nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of kind.elsewhere ? nodes.slice(0, only) : []) {
    if (isOver(node.world) || waitsForOwner(node.world)) continue;
    load({ ...node.world, outage: "computer" });
    const engine = createEngine();
    for (const wait of [3, 61, minutes(25), days(19)]) {
      await check(engine);
      pass(wait);
    }
    await check(engine);
    if (waitsForOwner(now()))
      failures.push(failure(node, `20 days without it, and ${shows(now())}`));
    set(other.ended());
    await check();
    pass(3);
    await check();
    if (isTime(now()))
      failures.push(
        failure(node, `it is back after 20 days → ${shows(now())}`),
      );
  }
  return failures;
}

const waitsForPlugin = ({ run: { state } }: World) =>
  state.kind === "waiting" && !!state.queue?.tool?.plugin;

// The plugin of the next start is missing for 20 days. No limit counts then, and it starts once
// the plugin is back.
export async function unplugged({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    if (isOver(node.world) || waitsForOwner(node.world)) continue;
    load({ ...node.world, outage: "plugin" });
    const engine = createEngine();
    await check(engine);
    if (!waitsForPlugin(now())) continue;
    const { length } = now().launches;
    for (const wait of [3, 61, minutes(25), days(19)]) {
      pass(wait);
      await check(engine);
    }
    if (!waitsForPlugin(now()) || now().launches.length > length)
      failures.push(failure(node, `20 days without it, and ${shows(now())}`));
    set({ outage: undefined });
    await check();
    pass(3);
    await check();
    if (isTime(now()) || waitsForPlugin(now()))
      failures.push(
        failure(node, `it is back after 20 days → ${shows(now())}`),
      );
  }
  return failures;
}

// Each wait for the owner and each stop says why.
export const asks = ({ nodes }: Search) =>
  nodes.flatMap((n) => (isUnsaid(n.world) ? [failure(n, unsaid)] : []));

const isTime = (world: World) =>
  world.run.state.kind === "stopped" &&
  /(days|hours) have passed|did not end after|\d+ hours (for|if)/.test(
    world.run.state.reason,
  );

// After what the owner can do about a stop, Resume goes on.
export async function resume({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  const again = async () => {
    const { run } = now();
    if (!canResume(showRun(run))) return true;
    const before = shows(now());
    await createEngine().handle({ type: "resume", id: run.id });
    pass(1);
    await check();
    return shows(now()) !== before;
  };
  for (const node of nodes.slice(0, only)) {
    const { world } = node;
    if (isOver(world) || world.run.state.kind !== "stopped") continue;
    load(world);
    if (await again()) continue;
    load(world);
    // Such as conflicts that the owner solves first.
    const deeds = eventsOf()
      .filter((e) => e.by === "owner" && !/Resume|dismiss|stops/.test(e.name))
      .map((e) => e.name);
    let goesOn = false;
    for (const name of deeds) {
      load(world);
      await eventsOf()
        .find((e) => e.name === name)!
        .run();
      if ((goesOn = await again())) break;
    }
    if (!goesOn)
      failures.push(failure(node, `you choose Resume → ${shows(world)}`));
  }
  return failures;
}

// The same, once the time of a wait is over.
export async function resumeLate({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    if (isOver(node.world) || waitsForOwner(node.world)) continue;
    load(node.world);
    pass(days(15));
    await check();
    if (!isTime(now()) || !canResume(showRun(now().run))) continue;
    await createEngine().handle({ type: "resume", id: now().run.id });
    pass(1);
    await check();
    if (isTime(now()))
      failures.push(
        failure(node, `15 days pass → you choose Resume → ${shows(now())}`),
      );
  }
  return failures;
}

// What the owner did after a long time never stops because of that time.
export async function acted({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    const { world } = node;
    if (isOver(world) || !waitsForOwner(world)) continue;
    load(world);
    const deeds = eventsOf().filter(
      (e) => e.by === "owner" && !/dismiss|stops/.test(e.name),
    );
    for (const { name } of deeds) {
      load(world);
      pass(days(20));
      // The agents of the first steps have 14 days from the start of the task, as before.
      const isFirst = !world.run.result && !/Resume/.test(name);
      const engine = createEngine();
      await check(engine);
      // An agent that works for that long is late, whatever the owner does.
      const works = world.agents.some((a) => a.status === "running");
      if (works && isTime(now())) continue;
      await eventsOf()
        .find((e) => e.name === name)
        ?.run();
      for (let i = 0; i < 2; i++) {
        await check(engine);
        pass(3);
      }
      // CI has a day of its own, whatever the owner does.
      if (isTime(now()) && !isFirst && !/CI did not/.test(shows(now())))
        failures.push(
          failure(node, `20 days pass → ${name} → ${shows(now())}`),
        );
    }
  }
  return failures;
}

// What Ducky did until now, one number for each kind of it.
const countsOf = ({ launches, merges, publications, run }: World) => [
  ...[launches.length, publications.length, merges.length],
  ...[run.blocks?.length ?? 0, run.checks?.length ?? 0],
  (run.blocks ?? []).reduce((sum, b) => sum + (b.back?.times ?? 0), 0),
];

// Another check of the same situation does nothing again.
export async function repeats({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    if (isOver(node.world)) continue;
    load(node.world);
    const before = countsOf(now());
    await check();
    if (keyOf() === node.key && countsOf(now()).some((n, i) => n > before[i]))
      failures.push(failure(node, "it repeats without any change"));
  }
  return failures;
}

export const once = ({ nodes }: Search) =>
  nodes.flatMap((n) =>
    n.world.broken.slice(0, 1).map((what) => failure(n, what)),
  );

// Every line of the tables that names this kind.
export function visited({ kind, nodes, overs }: Search) {
  const worlds = [...nodes.map((n) => n.world), ...overs];
  const names = new Set(nodes.flatMap((n) => n.next.map((e) => e.event.name)));
  return Object.entries(lines).flatMap(([table, all]) =>
    Object.entries(all).flatMap(([name, line]) => {
      if ("left" in line || !line.by.includes(kind.name as KindName)) return [];
      const isSeen =
        "seen" in line
          ? worlds.some(line.seen)
          : [...names].some((n) => n.includes(line.event));
      return isSeen
        ? []
        : [
            `"${name}" of the table "${table}" was never reached by "${kind.name}".`,
          ];
    }),
  );
}

// While Start planned agents is off, nothing stops because of a new limit, and the work goes
// on after that.
export async function paused({ nodes }: Search, only?: number) {
  const failures: Failure[] = [];
  for (const node of nodes.slice(0, only)) {
    if (isOver(node.world) || waitsForOwner(node.world)) continue;
    load({ ...node.world, outage: "switch" });
    pass(3);
    await check();
    const { state } = now().run;
    if (state.kind !== "waiting" || state.queue?.by !== "switch") continue;
    pass(days(15));
    await check();
    // The first steps count this time, as before.
    if (isTime(now()) && !node.world.run.result) continue;
    set({ outage: undefined });
    pass(3);
    await check();
    if (isTime(now()))
      failures.push(
        failure(node, `15 days with the switch off → ${shows(now())}`),
      );
  }
  return failures;
}
