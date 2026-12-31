import { designLabel, needsReview } from "../shared/designs.ts";
import { firstOf } from "../shared/launch.ts";
import { hasStarted, isOver, withoutLeft } from "../shared/roadmaps.ts";
import { agentIdOf } from "../shared/launches.ts";
import { type Design } from "../shared/schema/designs.ts";
import {
  type Roadmap,
  type StepState,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { type WalkStep } from "../shared/schema/splits.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { pausedReason, resumedAt } from "../shared/services.ts";
import { codeOf } from "../services/index.ts";
import { endOf } from "./completions-end.ts";
import { type DesignEngine } from "./designs.ts";
import { accessTo, awayFrom } from "./linked.ts";
import { unanswered } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import {
  asksForPull,
  decideStep,
  type StepFacts,
  type StepPull,
  isFollowed,
  isUnseen,
  whilePaused,
} from "./roadmaps-decide.ts";
import {
  awayTimes,
  agentHours,
  timeOf,
  whyOverdue,
  workOf,
} from "./overdue.ts";
import { type Preparing } from "./roadmaps-prepare.ts";
import { digest } from "./roadmaps-shape.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type createWorkflows } from "./workflows.ts";

// A step with the others that can wait for it, in a plan or in a split.
type Steps = Pick<Roadmap, "projectId"> & { steps: WalkStep[] };

type ChangeStep = (requestId: string, change: Partial<WalkStep>) => void;

// What became of a step. `unseen` while its agent or its pull request does not answer.
type Followed = Pick<WalkStep, "finished" | "pull" | "state"> & {
  unseen?: true;
};

const unseen = `Ducky could not check it for ${agentHours} hours. Check its agent.`;

// Follows an approved plan, and starts each step when its turn comes.
export function createFollowing(
  services: Services,
  stores: Stores,
  {
    returns,
    turnOf,
    viewDesign,
  }: Pick<ReturnType<typeof createWorkflows>, "returns" | "turnOf"> & {
    viewDesign: DesignEngine["view"];
  },
  preparing: Preparing,
) {
  const { completions, designs, projects, roadmaps, workflows } = stores;
  const { between, isDue, renew } = preparing;
  const { backAt } = awayTimes(services, stores);

  // The pull request from the branch of a step. Throws when the code service does not
  // answer.
  async function pullOf(step: WalkStep, repository: string, fresh?: "fresh") {
    const { requestId } = step.launch;
    const known = step.pull ?? workflows.run(requestId)?.pull;
    const read = (item: string | number) =>
      services.readOutcomes(repository, [item], fresh).get(item)!;
    const found = known ? await read(known.number) : [];
    // The agent or the owner can open another one from the same branch.
    if (found.every((p) => p.state === "CLOSED"))
      found.push(
        ...(await read("ducky/" + requestId)).filter(
          (p) => !p.isCrossRepository,
        ),
      );
    return (
      found.find((p) => p.state === "OPEN") ??
      found.find((p) => p.state === "MERGED") ??
      found.toSorted((a, b) => b.number - a.number).at(0)
    );
  }

  const readPull = (
    step: WalkStep,
    repository: string,
    needsMerge: boolean,
  ): Promise<StepPull> =>
    // An older answer would start the next step one check later.
    pullOf(step, repository, needsMerge ? "fresh" : undefined).then(
      (found) => ({ kind: "read", found }),
      () => {
        const code = codeOf(repository);
        const note = services.limits.held(code)
          ? unanswered(services, code)
          : undefined;
        return { kind: "unread", note };
      },
    );

  // What a step does until its builder starts.
  async function designOf(
    { end, id }: Design,
    catalog: Catalog,
  ): Promise<StepState | undefined> {
    if (end?.kind === "stopped")
      return { kind: "held", reason: "The design of its task was stopped." };
    const shown = await viewDesign(id, catalog).catch(() => undefined);
    if (!shown) return;
    const { decides, note, state } = shown;
    if (needsReview(shown))
      return {
        ...{ kind: "held", told: true },
        reason: designLabel(shown).detail ?? "Its design waits for you.",
      };
    return {
      kind: "working",
      note:
        note ??
        (state.kind === "working"
          ? "Its Architect writes the design."
          : decides === "lead"
            ? "The Chief of Staff reads its design."
            : undefined),
    };
  }

  // What became of a step that started. Undefined while something does not answer, so
  // that nothing is decided from half of the facts.
  async function follow(
    { projectId, steps }: Steps,
    step: WalkStep,
    catalog: Catalog,
    {
      needsMerge,
      waiters = [],
    }: {
      // Whether it is over only after its merge, also when nothing waits for it.
      needsMerge?: true;
      // The steps of other plans that wait for this plan, as if they were in it.
      waiters?: WalkStep[];
    } = {},
  ): Promise<Followed | undefined> {
    const { requestId } = step.launch;
    const record = projects.assignment(requestId);
    const held = (reason: string, told?: true): StepState => ({
      ...{ kind: "held", reason, told },
    });
    const known = { finished: step.finished, pull: step.pull };
    const design = record ? undefined : designs.ofWork(requestId);
    // The code comes after its design, so nothing that waits for this step can start.
    if (design) {
      const state = await designOf(design, catalog);
      return state && { ...known, state };
    }
    if (!record)
      return {
        ...known,
        state: held(
          "Ducky has no record of its start any more. Check its agent.",
        ),
      };
    const access = accessTo(
      ...([projects, catalog, projectId, undefined, record] as const),
    );
    if (access.kind === "gone") return { ...known, state: held(access.reason) };
    if (access.kind !== "ready") return;
    // Its builder ended, but not its code: the design changes first.
    const back = step.finished
      ? undefined
      : await returns.holds(requestId, catalog, turnOf);
    if (back)
      return {
        ...known,
        state:
          "note" in back
            ? { kind: "working", note: back.note }
            : held(back.you, true),
      };
    const run = workflows.run(requestId);
    const turn = await turnOf(record, catalog, step.finished);
    const isWaitedFor = (until: Until) =>
      [...withoutLeft(steps), ...waiters].some(
        (s) =>
          !hasStarted(s.state) &&
          s.after.some((a) => a.step === step.key && a.until === until),
      );
    const waited = {
      finished: isWaitedFor("finished"),
      merged: isWaitedFor("merged"),
    };
    const agentId = agentIdOf(record);
    const work = workOf([
      record,
      ...(agentId ? projects.messagesTo(agentId) : []),
    ]);
    const facts: StepFacts = {
      ...{ now: Date.now(), waitsForYou: work.waitsForYou },
      startedAt: Math.max(
        ...[work.since, resumedAt(access.project), backAt(record.computer)],
        // The owner can answer its question in the tool, which leaves no launch.
        timeOf(completions.get(requestId)?.events.at(-1)?.at),
      ),
      ...{ step, turn, run, waited },
      ending: endOf(stores, requestId),
      wasAsked: completions.wasAsked(requestId),
      // Without a code service, the owner merges the branch and the workflow sees it.
      here: run?.next.local?.stays && (run.local?.done ? "done" : "open"),
      // A step that starts from its code, or that did, needs its merge later.
      needsMerge:
        !!needsMerge ||
        waited.merged ||
        isWaitedFor("code") ||
        [...steps, ...waiters].some(({ after, launch }) => {
          // Reads the runs of only those that could.
          if (!after.some((a) => a.step === step.key && a.until === "code"))
            return false;
          const { early } = workflows.run(launch.requestId) ?? {};
          return !early?.end && early?.from.some((f) => f.id === requestId);
        }),
    };
    const paused = pausedReason(access.project, "code");
    if (paused) return whilePaused(facts, paused);
    const pull: StepPull = asksForPull(facts)
      ? await readPull(step, access.project.repository, facts.needsMerge)
      : { kind: "not asked" };
    const next = decideStep(facts, pull);
    return isUnseen(facts, pull, next) ? { ...next, unseen: true } : next;
  }

  const without = ({ unseen: _, ...next }: Followed) => next;

  // What a check changes about a step. One that Ducky cannot check needs the owner after
  // some hours, and goes on by itself after that.
  function changeOf(
    { finished, launch, pull, state, unseenSince }: WalkStep,
    found: Followed | undefined,
    now: number,
    catalog: Catalog,
  ): Partial<WalkStep> {
    const next = found ? without(found) : { finished, pull, state };
    // It keeps its time while it needs the owner for this.
    if (found && !found.unseen) return { ...next, unseenSince: undefined };
    // Nothing goes on there, and Ducky says so on the computer itself.
    if (awayFrom(catalog, launch.computer))
      return { ...next, unseenSince: undefined };
    if (!unseenSince && !isFollowed(next.state)) return next;
    const since = unseenSince ?? new Date(now).toISOString();
    return {
      ...next,
      unseenSince: since,
      ...(whyOverdue("agent", now, Date.parse(since)) && {
        state: { kind: "held", reason: unseen },
      }),
    };
  }

  // What a step that needs the owner is now, just before it starts again.
  async function catchUp(
    value: Steps,
    step: WalkStep,
    catalog: Catalog,
    followIt: () => ReturnType<typeof follow> = () =>
      follow(value, step, catalog),
  ) {
    if (hasStarted(step.state)) {
      const found = await followIt();
      return found && without(found);
    }
    const project = accessTo(
      ...([
        projects,
        catalog,
        value.projectId,
        undefined,
        step.launch,
      ] as const),
    );
    if (project.kind !== "ready") return;
    const { state } = step;
    // Nobody knows if it started. A pull request from its branch says that it did.
    const outcome = await pullOf(step, project.project.repository).catch(
      () => null,
    );
    if (outcome === null) return;
    return outcome ? { state: { kind: "working" as const } } : { state };
  }

  // The start of an agent can end after the owner stopped the plan. Its launch record
  // says that there is one.
  function settle({ steps }: Pick<Steps, "steps">, changeStep: ChangeStep) {
    for (const { launch, state } of steps) {
      const record = projects.assignment(firstOf(launch).requestId);
      if (!record || !["waiting", "stopped"].includes(state.kind)) continue;
      const unclear = services.unclear?.of(record);
      if (unclear === "wait") continue;
      changeStep(launch.requestId, {
        state:
          record.status === "started"
            ? { kind: "working" }
            : {
                kind: "unconfirmed",
                reason:
                  unclear === "nothing"
                    ? services.unclear!.why(record)
                    : `The start was not confirmed. Check ${orchestratorNames[launch.orchestrator]}.`,
              },
      });
    }
  }

  // A merge is final, and after a stop nothing waits for an agent that ended.
  const canChange = (value: Roadmap, { pull, state }: WalkStep) =>
    hasStarted(state) &&
    !(state.kind === "done" && (pull || value.state.kind === "stopped"));

  // Whether a check of this plan needs the agents that the tools list now.
  function needsAgents(value: Roadmap) {
    if (value.state.kind === "proposed") return isDue(value.id);
    return value.steps.some((s) => {
      const record = projects.assignment(firstOf(s.launch).requestId);
      return (
        canChange(value, s) ||
        // A tool can list its agent late.
        (!!record && record.status !== "started" && !isOver(s.state))
      );
    });
  }

  // Without a catalog, no plan needed one.
  async function advance(id: string, catalog?: Catalog) {
    const known = roadmaps.get(id);
    if (!known) return;
    // Nobody sees a plan without its project, and its steps would keep their places.
    if (
      known.state.kind === "running" &&
      !projects.list().some((p) => p.id === known.projectId)
    )
      roadmaps.save({
        ...known,
        state: { kind: "stopped", at: new Date().toISOString() },
      });
    if (known.state.kind === "stopped")
      settle(known, (...change) => roadmaps.changeStep(id, ...change));
    const value = roadmaps.get(id)!;
    if (value.state.kind === "proposed") {
      if (catalog && isDue(id)) await renew(value, catalog).catch(() => {});
      return;
    }
    if (value.state.kind !== "running" && value.state.kind !== "stopped")
      return;
    // It ran in a release that did not keep when its last step was over.
    if (
      value.state.kind === "running" &&
      !value.movedAt &&
      value.steps.some((s) => isOver(s.state))
    )
      roadmaps.save({ ...value, movedAt: new Date().toISOString() });
    const waiters = between.waitersOf(value);
    const followed = catalog
      ? value.steps.filter((s) => canChange(value, s))
      : [];
    await Promise.all(
      followed.map(async (step) => {
        const next = await follow(value, step, catalog!, { waiters }).catch(
          () => undefined,
        );
        const now = roadmaps
          .get(id)
          ?.steps.find((s) => s.launch.requestId === step.launch.requestId);
        if (!now || !hasStarted(now.state)) return;
        const change = changeOf(now, next, Date.now(), catalog!);
        const { finished, pull, state, unseenSince } = now;
        if (digest(change) !== digest({ finished, pull, state, unseenSince }))
          roadmaps.changeStep(id, step.launch.requestId, change);
      }),
    );
    const now = roadmaps.get(id);
    if (
      now?.state.kind === "running" &&
      now.steps.every((s) => isOver(s.state))
    )
      roadmaps.save({
        ...now,
        state: { kind: "done", at: new Date().toISOString() },
      });
  }
  return { advance, catchUp, changeOf, follow, needsAgents, settle };
}

export type Following = ReturnType<typeof createFollowing>;
