import { firstOf } from "../shared/launch.ts";
import { hasStarted, isOver } from "../shared/roadmaps.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  shownSplit,
  type ShownSplit,
  type Split,
  type SplitRequest,
  type WalkStep,
} from "../shared/schema/splits.ts";
import { isOpenSplit, replacedStart } from "../shared/splits.ts";
import { tasksOf } from "../services/index.ts";
import { type SplitKey } from "./access.ts";
import { type Agents } from "./agents.ts";
import { type DesignEngine } from "./designs.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { whyOver } from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { Unread } from "./roadmaps-prepare.ts";
import { type Following } from "./roadmaps-follow.ts";
import { digest } from "./roadmaps-shape.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { askedStep, createSplitAnswers } from "./splits-answers.ts";
import { changed, createSplitChanges, type Changing } from "./splits-change.ts";
import { createSplitStart, noBot } from "./splits-start.ts";
import { createSplitEnd } from "./splits-end.ts";
import { createPartFollowing } from "./splits-follow.ts";
import { createSplitPreparing, now } from "./splits-prepare.ts";
import { type Stores } from "./storage/index.ts";
import { stepsOf } from "./storage/splits.ts";
import { createSolving } from "./walks-solve.ts";
import { type createWorkflows } from "./workflows.ts";
import { alone } from "./worktrees.ts";

// How long the page keeps one that is over.
const keptFor = 14 * 86_400_000;

type Of<Type extends SplitRequest["type"]> = Extract<
  SplitRequest,
  { type: Type }
>;

// A big task that its owner splits before the code. Two agents prepare the split, the owner
// approves it once, and the planner starts everything. So this only keeps what they decided,
// and follows what started.
export function createSplits(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  {
    handle: handleRun,
    turnOf,
  }: Pick<ReturnType<typeof createWorkflows>, "handle" | "turnOf">,
  following: Following,
  // Starts an agent, or only checks what the form sent.
  start: DesignEngine["start"],
  directory: Directory,
) {
  const { projects, splits, workflows } = stores;
  const preparing = createSplitPreparing(services, stores);
  const { architectOf, isFree, projectOf, step } = preparing;
  const followPart = createPartFollowing(stores, following);
  const finishing = createSplitEnd(stores);
  const solve = createSolving(stores, directory);

  const inTurn = <T>(id: string, work: () => Promise<T>) =>
    alone("split " + id, work);

  const stateAt = <S extends object>(state: S) => ({ ...state, at: now() });

  const teamOf = async (split: Pick<Split, "projectId">) => {
    try {
      return await preparing.team(split);
    } catch (error) {
      throw asRefusal(error);
    }
  };

  const asRefusal = (error: unknown) =>
    error instanceof Unread
      ? new Refusal(502, `${error.message} Try again in a minute.`)
      : error;

  // The Architect proposes the parts. Without one, the owner has to create it first, and
  // trying again starts at the research.
  function toSplitting(split: Split): Split {
    const project = projectOf(split);
    const bot = architectOf(project);
    return bot
      ? {
          ...split,
          ...(split.propose && {
            earlier: replacedStart(split, split.propose.launch.requestId),
          }),
          propose: step("task-splitter", split, bot),
          state: stateAt({ kind: "splitting" as const }),
        }
      : {
          ...split,
          state: stateAt({
            ...{ kind: "failed" as const, during: "research" as const },
            reason: noBot("Architect"),
          }),
        };
  }

  const { next, withParts } = createSplitChanges(preparing, toSplitting);
  const begin = createSplitStart(
    ...([services, stores, linkedAgents, start, directory] as const),
    ...([preparing, teamOf] as const),
  );
  const receive = createSplitAnswers(services, stores, preparing, toSplitting);

  // Whether the owner still sees the text that the task has now.
  async function whyNotSeen({ id, projectId, taskId }: Split, seen: string) {
    const { repository } = projectOf({ projectId });
    const task = await services
      .readTaskDetail(taskId, repository)
      .catch(() => undefined);
    if (!task?.digest)
      return refuse(
        502,
        `Ducky cannot check ${tasksOf(taskId).name}. Try again in a minute.`,
      );
    if (task.digest === seen) return;
    const split = splits.get(id);
    if (split?.changed)
      splits.save({
        ...split,
        ...{ changed: task.digest, version: split.version + 1 },
      });
    return refuse(409, "The task changed again. Look at it once more.");
  }

  async function change(request: Changing): Promise<Answer> {
    const { id, type, version } = request;
    const clicked = digest(request);
    // The answer to the same click may have been lost.
    const early = () => {
      const split = splits.get(id);
      if (!split) return refuse(404, "This split is not there any more.");
      if (split.clicked === clicked) return ok();
      if (
        type === "approve" &&
        split.state.kind === "running" &&
        split.state.approved === version
      )
        return ok();
      return split.version === version ? undefined : refuse(409, changed);
    };
    const first = early();
    if (first) return first;
    const split = splits.get(id)!;
    if (type === "goOn") {
      const unseen = await whyNotSeen(split, request.digest);
      if (unseen) return unseen;
    }
    const team = await teamOf(split);
    // Nothing waits below, so no other click is lost.
    const late = early();
    if (late) return late;
    splits.save({
      ...next(splits.get(id)!, request, team),
      ...{ version: version + 1, clicked },
    });
    return ok();
  }

  // A part of a split that runs. Its text names the others, so all those that did not start
  // get a new one.
  async function leave({ id, launchId }: Of<"leave">): Promise<Answer> {
    const known = splits.get(id);
    if (!known) return refuse(404, "This split is not there any more.");
    const team = await teamOf(known);
    const split = splits.get(id)!;
    const part = split.parts.find((p) => p.launch.requestId === launchId);
    if (part?.state.kind === "left") return ok();
    return solve("leave", launchId, {
      changed,
      projectId: () => split.projectId,
      // One that waits can have an agent that starts at this moment.
      find: () =>
        part &&
        (retried(split, launchId) ??
          (split.state.kind === "running" && isFree(part) ? part : undefined)),
      changeStep(change) {
        const at = now();
        const parts = split.parts.map((p) =>
          p === part ? { ...p, ...change, stateAt: at } : p,
        );
        splits.save({
          ...withParts(split, parts, team),
          ...{ movedAt: at, version: split.version + 1 },
        });
      },
    });
  }

  // The start that needs the owner, in the state of the split that can try it again.
  function retried(split: Split | undefined, launchId: string) {
    if (!split) return;
    const isIt = (s?: WalkStep) => s?.launch.requestId === launchId;
    const { build, parts, propose, research, state } = split;
    const waits = (s: WalkStep) =>
      ["held", "stopped", "unconfirmed"].includes(s.state.kind);
    switch (state.kind) {
      case "failed":
        return [state.during === "research" ? research : propose].find(isIt);
      case "whole":
        return [build].filter(isIt).find(waits);
      case "running":
        return parts.filter(isIt).find(waits);
    }
  }

  const retry = ({ id, launchId }: Of<"retry">) =>
    solve("retry", launchId, {
      changed,
      projectId: () => splits.get(id)?.projectId,
      find: () => retried(splits.get(id), launchId),
      changeStep(change) {
        const split = splits.get(id)!;
        const { state } = split;
        const fails = state.kind === "failed" ? state : undefined;
        splits.changeStep(id, launchId, change);
        if (fails)
          splits.save({
            ...{ ...splits.get(id)!, version: split.version + 1 },
            earlier: replacedStart(split, launchId),
            state: stateAt({ kind: fails.during }),
          });
      },
      // Those that only read have no pull request.
      ...(retriesWork(id) && {
        async catchUp(found: WalkStep, catalog: Catalog) {
          const split = splits.get(id)!;
          const part = split.parts.find((p) => p.key === found.key);
          return following.catchUp(
            { projectId: split.projectId, steps: stepsOf(split) },
            ...([found, catalog] as const),
            part && (() => followPart(split, part, catalog)),
          );
        },
      }),
    });

  const retriesWork = (id: string) => splits.get(id)?.state.kind !== "failed";

  async function stopRun(id: string) {
    const run = workflows.run(id);
    if (run) await handleRun({ type: "stop", id });
  }

  // Waits for nothing, so a slow tool cannot hold it back.
  async function end({ id, version }: Of<"stop">): Promise<Answer> {
    const split = splits.get(id);
    if (!split) return refuse(404, "This split is not there any more.");
    const { state } = split;
    if (state.kind === "over")
      return state.how === "stopped" ? ok() : refuse(409, changed);
    if (split.version !== version) return refuse(409, changed);
    if (state.kind === "ending")
      return refuse(
        409,
        "Its sub tasks are over. Decide about the result of the task.",
      );
    splits.save({
      ...{ ...split, version: split.version + 1 },
      state: stateAt({ kind: "over" as const, how: "stopped" as const }),
    });
    // Each pull request stays open.
    for (const { launch, state } of split.parts)
      if (hasStarted(state) && !isOver(state)) await stopRun(launch.requestId);
    return ok();
  }

  // What became of the parts at work, and of the agents that prepare the split.
  async function advance(id: string, catalog: Catalog | undefined) {
    const known = splits.get(id);
    if (!known) return;
    const { state } = known;
    if (state.kind === "over") {
      if (state.how === "stopped") await stopLate(known);
      return;
    }
    // Nobody sees a split without its project, and nothing of it can start.
    if (!projects.list().some((p) => p.id === known.projectId)) {
      splits.save({
        ...{ ...known, version: known.version + 1 },
        state: stateAt({ kind: "over" as const, how: "stopped" as const }),
      });
      return;
    }
    if (state.kind === "research" || state.kind === "splitting")
      return watch(known, catalog);
    if (state.kind === "running" && catalog) await followAll(known, catalog);
    finishing.advance(id);
  }

  // Ends the workflow of a part whose agent started during the stop. Only once, because the owner
  // can go on with it.
  async function stopLate(split: Split) {
    const change = (...given: [string, Partial<WalkStep>]) =>
      splits.changeStep(split.id, ...given);
    following.settle({ steps: stepsOf(split) }, change);
    for (const part of splits.get(split.id)!.parts)
      if (startedAfter(split, part)) {
        const { requestId } = part.launch;
        await stopRun(requestId);
        change(requestId, {
          state: {
            kind: "held",
            reason: "You stopped the split while its agent started.",
          },
        });
      }
  }

  // Whether the agent whose answer the split waits for can still give it.
  async function watch(split: Split, catalog?: Catalog) {
    const asked = askedStep(split);
    if (!asked) return;
    const { launch, state } = asked;
    const reason =
      state.kind === "stopped" || state.kind === "unconfirmed"
        ? state.reason
        : hasStarted(state) && catalog
          ? whyOver(
              await turnOf(projects.assignment(launch.requestId), catalog),
            )
          : undefined;
    if (!reason) return;
    // A stop that came meanwhile wins.
    const now = splits.get(split.id);
    if (!now || askedStep(now)?.launch.requestId !== launch.requestId) return;
    splits.save({
      ...{ ...now, version: now.version + 1 },
      state: stateAt({
        ...{ kind: "failed" as const, reason },
        during: now.state.kind as "research" | "splitting",
      }),
    });
  }

  const canChange = ({ state }: WalkStep) =>
    hasStarted(state) && !isOver(state);

  const followAll = (split: Split, catalog: Catalog) =>
    Promise.all(
      split.parts.filter(canChange).map(async (part) => {
        const { requestId } = part.launch;
        const next = await followPart(split, part, catalog).catch(
          () => undefined,
        );
        const now = splits
          .get(split.id)
          ?.parts.find((p) => p.launch.requestId === requestId);
        if (!now || !canChange(now)) return;
        const change = following.changeOf(now, next, Date.now(), catalog);
        const { finished, pull, state, unseenSince } = now;
        if (digest(change) !== digest({ finished, pull, state, unseenSince }))
          splits.changeStep(split.id, requestId, change);
      }),
    );

  const needsAgents = (split: Split) =>
    split.state.kind === "running"
      ? split.parts.some(canChange)
      : [askedStep(split)].some((s) => s && canChange(s));

  const startedAfter = ({ state: { at } }: Split, part: WalkStep) =>
    part.state.kind === "working" && !!part.stateAt && part.stateAt > at;

  // A stop can come while an agent starts. Its record says so later.
  const isLate = ({ state, ...split }: Split) =>
    state.kind === "over" &&
    state.how === "stopped" &&
    (split.parts.some((p) => startedAfter({ ...split, state }, p)) ||
      stepsOf(split).some(
        ({ launch, state }) =>
          ["stopped", "waiting"].includes(state.kind) &&
          projects.assignment(firstOf(launch).requestId),
      ));

  const shownStep = (step: WalkStep) => ({
    ...step,
    launchId: step.launch.requestId,
    botId: step.launch.bot?.id,
    designerId: step.launch.designer?.bot?.id,
  });

  const show = ({
    build,
    parts,
    propose,
    research,
    ...split
  }: Split): ShownSplit =>
    shownSplit.parse({
      ...split,
      build: shownStep(build),
      research: research && shownStep(research),
      propose: propose && shownStep(propose),
      parts: parts.map(shownStep),
    });

  return {
    ...{ followPart, receive },
    shown: (visible: Pick<DuckyProject, "id">[]) =>
      splits
        .list()
        .filter(
          (s) =>
            visible.some((p) => p.id === s.projectId) &&
            (isOpenSplit(s) || Date.now() - Date.parse(s.state.at) < keptFor),
        )
        .map(show),
    async tick(listed: Directory) {
      const list = splits.list().filter((s) => isOpenSplit(s) || isLate(s));
      if (!list.length) return;
      const catalog = list.some(needsAgents) ? await listed() : undefined;
      // Also confirms the launches whose agent a tool lists late.
      if (catalog) await linkedAgents(catalog);
      const found = await Promise.allSettled(
        list.map((split) => inTurn(split.id, () => advance(split.id, catalog))),
      );
      if (found.some((f) => f.status === "rejected"))
        throw Error("A split could not be checked.");
    },
    answer: (key: SplitKey, value: Parameters<typeof receive>[1]) =>
      inTurn(key.splitId, async () => {
        try {
          return await receive(key, value);
        } catch (error) {
          throw asRefusal(error);
        }
      }),
    handle(request: SplitRequest): Promise<Answer> {
      switch (request.type) {
        case "start":
          return inTurn(request.launch.taskId ?? "", () => begin(request));
        case "stop":
          return end(request);
        case "leave":
          return inTurn(request.id, () => leave(request));
        case "retry":
          return inTurn(request.id, () => retry(request));
        default:
          return inTurn(request.id, () => change(request));
      }
    },
  };
}

export type SplitEngine = ReturnType<typeof createSplits>;
