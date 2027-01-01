// The small look: every few seconds, each tool is asked who still works, with one list for each
// computer. It reads nothing else. An agent that ended, failed or waits asks for a check of its
// work, which decides with the rules of the check of each minute.
import { completionLaunches } from "../shared/completions.ts";
import { justLaunched } from "../shared/launch.ts";
import { agentIdOf, settledAfter } from "../shared/launches.ts";
import { type ComputerId, computerOf } from "../shared/places.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Context } from "./context.ts";
import { undecided } from "./decisions.ts";
import { type Glance } from "./orchestrators/glance.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { why } from "./refreshes.ts";
import { type createSignals, type Seen, type Work } from "./signals.ts";
import { committingOf, openingOf } from "./slots.ts";
import { createStarts } from "./starts.ts";
import { settling } from "./workflows-agents.ts";

export const lookEvery = 5_000;
export const lookAtMost = 60_000;
export const slowAfter = 2_000;
// A tool can write late that a bot finished, and an agent can rest before it reads a message.

// What the look reads of a launch or a message.
type Launch = Pick<
  Assignment,
  | "agentId"
  | "createdAt"
  | "ended"
  | "existingAgentId"
  | "orchestrator"
  | "previousUpdate"
  | "requestId"
  | "terminal"
  | "workflow"
>;

type Watched = {
  launch: Launch;
  agentId: string;
  work: Work;
  // Its end is followed by the two minutes of a task without a pull request.
  completion?: true;
};

type Group = {
  tool: OrchestratorId;
  computer?: ComputerId;
  watched: Watched[];
};

type Timing = { pause: number; busy?: true; timer?: NodeJS.Timeout };

export function createSmallLook(
  ducky: Context & { signals: ReturnType<typeof createSignals> },
) {
  const { completions, designs, projects } = ducky;
  const { signals, workflows } = ducky;
  const starts = createStarts(ducky);
  // What the last look of each launch said. Without one, it counts as at work.
  const states = new Map<string, Glance["state"]>();
  const told = new Set<string>();
  const timings = new Map<string, Timing>();
  let groups = new Map<string, Group>();
  let started = false;
  let closed = false;

  // Everything that a workflow, a design, a final check, a plan or the end of a task waits
  // for, with the last launch or message of each agent.
  function watched(): Watched[] {
    const found = new Map<string, Watched>();
    const add = (
      launch: Launch | undefined,
      work?: Work,
      completion?: true,
    ) => {
      const agentId = launch && (launch.agentId ?? launch.existingAgentId);
      // Nobody can read what one in a terminal does.
      if (!launch || !agentId || launch.terminal) return;
      const of: Work =
        work ??
        (launch.workflow
          ? { kind: "workflow", id: launch.workflow }
          : designs.get(launch.requestId)
            ? { kind: "design", id: launch.requestId }
            : { kind: "workflow", id: launch.requestId });
      const key = of.kind + of.id + agentId;
      const known = found.get(key);
      if (known && known.launch.createdAt > launch.createdAt) return;
      found.set(key, {
        ...{ launch, agentId, work: of },
        completion: completion ?? known?.completion,
      });
    };
    const of = (id?: string) =>
      id === undefined ? undefined : projects.assignment(id);

    for (const run of workflows.runs()) {
      if (!run.dismissed && run.state.kind === "waiting") {
        for (const launch of projects.launchesOfRun(run)) add(launch);
        add(openingOf(run, projects), { kind: "workflow", id: run.id });
        add(committingOf(run, projects), { kind: "workflow", id: run.id });
      }
      for (const { requestId } of ducky.workflowEngine.goingOn(run))
        add(of(requestId), { kind: "workflow", id: run.id });
    }
    const returning = designs
      .latest()
      .filter((d) => d.returns?.some((r) => !r.settled && !r.failed));
    for (const design of [...undecided({ designs, projects }), ...returning]) {
      add(of(design.id));
      // The conversation that reads it starts before any check of it is recorded.
      const talk = ducky.talks.last(design.build.requestId);
      add(of(talk?.id), { kind: "design", id: design.id });
      for (const { id, message } of design.opinions ?? []) {
        add(of(id));
        add(of(message));
      }
      for (const { id, sent } of design.checks ?? []) {
        add(of(id));
        add(of(sent));
      }
    }
    for (const value of completions.open()) {
      // The conversation that checks its result starts before any check of it is sent.
      const talk = ducky.talks.last(value.id);
      for (const id of [value.id, talk?.id, ...completionLaunches(value)])
        add(of(id), { kind: "workflow", id: value.id }, true);
    }
    let launches: Assignment[] | undefined;
    for (const { id, request, state, condition } of starts.list()) {
      if (state.kind !== "waiting" || condition.type !== "agent") continue;
      launches ??= projects.allAssignments();
      // Its agent can have started without Ducky.
      const launch = launches.findLast((a) => agentIdOf(a) === condition.id);
      add(
        launch ?? {
          ...{ requestId: condition.id, agentId: condition.id },
          orchestrator: request.orchestrator,
          createdAt: new Date(0).toISOString(),
        },
        { kind: "plan", id },
      );
    }
    return [...found.values()];
  }

  const isAtWork = ({ launch }: Watched) =>
    !launch.ended && (states.get(launch.requestId) ?? "working") === "working";

  function read() {
    const found = watched();
    groups = new Map(
      [
        ...Map.groupBy(found, ({ launch, agentId }) =>
          [launch.orchestrator, computerOf(agentId) ?? ""].join(" "),
        ),
      ].map(([key, watched]) => [
        key,
        {
          tool: watched[0].launch.orchestrator,
          computer: computerOf(watched[0].agentId),
          watched,
        },
      ]),
    );
    const ids = new Set(found.map((w) => w.launch.requestId));
    for (const id of states.keys()) if (!ids.has(id)) states.delete(id);
  }

  // A computer that is off is asked nothing.
  const isAsked = ({ computer, watched }: Group) =>
    (!computer ||
      !!ducky.services.computers?.on().some((c) => c.id === computer)) &&
    watched.some(isAtWork);

  function signal({ launch, agentId, work, completion }: Watched, now: Glance) {
    const { requestId, previousUpdate, createdAt } = launch;
    // It did not read its message yet.
    if (now.updatedAt === previousUpdate) return;
    states.set(requestId, now.state);
    if (now.state === "working" || launch.ended) return;
    const key = [agentId, work.id, now.state, now.updatedAt].join(" ");
    if (told.has(key)) return;
    told.add(key);
    const state: Seen["state"] = now.state === "rests" ? "ended" : now.state;
    signals.saw({
      ...{ type: "seen", agentId, launchId: requestId, work, state },
      at: new Date().toISOString(),
    });
    const sent = Date.parse(createdAt);
    const end = Date.parse(now.updatedAt);
    if (Date.now() - sent < settling) signals.askAt(work, sent + settling);
    if (Date.now() - end < settling) signals.askAt(work, end + settling);
    // A bot that ended without an answer has no proof, and keeps its two minutes.
    if (completion && state !== "waits")
      signals.askAt(work, end + settledAfter + 1000);
  }

  async function askGroup(key: string) {
    const group = groups.get(key);
    const timing = timings.get(key) ?? { pause: lookEvery };
    timings.set(key, timing);
    clearTimeout(timing.timer);
    timing.timer = undefined;
    if (timing.busy || !group || !isAsked(group)) return;
    timing.busy = true;
    const asked = Date.now();
    try {
      const tool = ducky.services.orchestrators.find(
        (o) => o.id === group.tool,
      )!;
      const list = await why.run({ kind: "decision" }, () =>
        tool.glance(group.computer),
      );
      const slow = Date.now() - asked > slowAfter;
      timing.pause = slow ? later(timing.pause) : lookEvery;
      if (closed) return;
      const byId = new Map(list.map((g) => [g.id, g]));
      // Read again, because a message can have gone out meanwhile.
      for (const watched of groups.get(key)?.watched ?? []) {
        const now = byId.get(watched.agentId);
        const { launch } = watched;
        if (now) signal(watched, now);
        // A tool can hide an agent for a moment, which says nothing. One that was never seen
        // is gone, unless it just started.
        else if (!states.has(launch.requestId) && !justLaunched(launch))
          states.set(launch.requestId, "rests");
      }
    } catch {
      timing.pause = later(timing.pause);
    } finally {
      timing.busy = undefined;
      plan(key);
    }
  }

  const later = (pause: number) => Math.min(pause * 2, lookAtMost);

  // The next look is planned after the answer, so two never overlap.
  function plan(key: string) {
    const group = groups.get(key);
    const timing = timings.get(key) ?? { pause: lookEvery };
    timings.set(key, timing);
    if (!started || closed || timing.busy || timing.timer) return;
    if (!group || !isAsked(group)) return;
    timing.timer = setTimeout(() => {
      timing.timer = undefined;
      signals.due();
      void askGroup(key);
    }, timing.pause).unref();
  }

  // Reads the records again. It starts nothing twice.
  function wake(catalog?: Catalog) {
    if (closed) return;
    read();
    // The owner can have started again an agent that was at rest.
    const working = new Set(
      catalog?.agents.filter((a) => a.status === "running").map((a) => a.id),
    );
    for (const { watched } of groups.values())
      for (const { launch, agentId } of watched)
        if (working.has(agentId)) states.set(launch.requestId, "working");
    for (const key of groups.keys()) plan(key);
  }

  return {
    // One look at every tool where a bot works. The timers call one tool at a time.
    async look() {
      signals.due();
      read();
      await Promise.all([...groups.keys()].map(askGroup));
    },
    wake,
    start() {
      started = true;
      wake();
    },
    close() {
      closed = true;
      for (const { timer } of timings.values()) clearTimeout(timer);
    },
  };
}
