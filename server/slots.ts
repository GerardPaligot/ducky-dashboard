import { sep } from "node:path";
import { chiefOf, openBlock } from "../shared/blocked.ts";
import { bugTestUses, jobsOf } from "../shared/bug-tests.ts";
import { isOver } from "../shared/completions.ts";
import { askOf, checkState, lastCheck } from "../shared/final.ts";
import { fixOf } from "../shared/improvements.ts";
import { gardenerOf } from "../shared/garden.ts";
import { learnerOf } from "../shared/lessons.ts";
import { firstOf, justLaunched } from "../shared/launch.ts";
import {
  limitsOf,
  noPlaceFor,
  type Place,
  runningOn,
} from "../shared/limits.ts";
import {
  accountOn,
  type ComputerId,
  computerOf,
  idOf,
} from "../shared/places.ts";
import { pausedNote } from "../shared/plans.ts";
import { openChoice } from "../shared/reviewer-choice.ts";
import { overQuota, quotaNote, quotaOf } from "../shared/quotas.ts";
import {
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type Block } from "../shared/schema/blocks.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { type AccountRef } from "../shared/schema/quotas.ts";
import { type OrchestratorId, type ToolRef } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { talkJob } from "../shared/talks.ts";
import { isSuspended } from "../shared/waiting.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { reviewersOfRun } from "../shared/workflows-runs.ts";
import { chiefFor, launchAt } from "./blocks.ts";
import { decisionOn } from "./decisions.ts";
import { awayFrom, hiddenIn } from "./linked.ts";
import { runsOn } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
import { type Listener } from "./talking.ts";
import { usualAccount, type Where } from "./tools.ts";
import { worksOf } from "./works.ts";

export const silent = (catalog: Catalog, tool: OrchestratorId) =>
  catalog.errors.includes(tool) || catalog.absent.includes(tool);

const isWorking = ({ status }: Catalog["agents"][number]) =>
  ["running", "waiting"].includes(status);

// A message of Open PR, in the shape of the other messages to an agent.
export const askedIn = (code: Assignment, sent: Publication): Assignment => {
  const { requestId, agentId, previousUpdate, createdAt, status } = sent;
  return {
    ...{ ...code, requestId, previousUpdate, createdAt, status },
    ...{ agentId: undefined, existingAgentId: agentId, planned: undefined },
  };
};

// The message of a workflow that asks for the pull request.
export function openingOf(
  { id, next, state }: Run,
  projects: Projects,
): Assignment | undefined {
  const sent = next.open && projects.publication(next.open.requestId);
  const code = sent && projects.assignment(id);
  if (!code) return;
  return {
    ...askedIn(code, sent),
    // What the agent does since is other work. After a stop, it goes on.
    ended:
      sent.done ||
      state.kind === "ready" ||
      ["review", "fix", "final", "conflicts"].includes(state.step) ||
      undefined,
  };
}

// The same for the message that asks for the commit, before a review in Ducky.
export function committingOf(
  { id, local, next, state }: Run,
  projects: Projects,
): Assignment | undefined {
  const sent = next.local && projects.publication(next.local.requestId);
  const code = sent && projects.assignment(id);
  if (!code) return;
  return {
    ...askedIn(code, sent),
    ended:
      !!local?.commit ||
      sent.done ||
      state.kind === "ready" ||
      state.step !== "commit" ||
      undefined,
  };
}

// What says the account of a new agent. Undefined for a message to the agent that wrote the
// code, which keeps its own.
export type Launcher =
  | (Pick<
      LaunchRequest,
      "account" | "bot" | "model" | "orchestrator" | "provider"
    > & {
      profile?: LaunchRequest["profile"];
      // The owner asked for it, so no account holds it back.
      byOwner?: true;
    })
  | undefined;

// With the mark of a reviewer that was skipped, and that the owner started anyway. Not of one
// that the Chief of Staff brought back.
export const withOwner = <T extends NonNullable<Launcher>>(
  { skipped }: Run,
  requestId: string,
  launcher: T,
): T =>
  skipped?.anyway?.includes(requestId)
    ? { ...launcher, byOwner: true }
    : launcher;

// The account of an agent, with its computer in front. Its ID there can be the one of another
// account of this Mac.
const thereOf = (agentId: string, account: string | undefined) =>
  account && accountOn(computerOf(agentId), idOf(account));

// The blocked agent, which keeps its account. Undefined for the one that wrote the code, as
// for its other messages.
export function answeredBy(
  run: Run,
  { launch, step }: Pick<Block, "launch" | "step">,
  projects: Projects,
): Launcher {
  const { agentId, existingAgentId, account, model, orchestrator, provider } =
    launchAt(run, step, projects, launch) ?? {};
  if (!agentId || existingAgentId || ["code", "commit", "open"].includes(step))
    return;
  return {
    ...{ orchestrator: orchestrator!, provider: provider!, model },
    account: thereOf(agentId, projects.agentAccount(agentId) ?? account),
  };
}

// The conversation of a task, which keeps the account that it started with.
export const heardBy = (
  { agentId, launch }: Listener,
  projects: Projects,
): Launcher => ({
  ...{ orchestrator: launch.orchestrator, provider: launch.provider! },
  model: launch.model,
  account: thereOf(agentId, projects.agentAccount(agentId) ?? launch.account),
});

// What makes a launch a message to that conversation, which keeps its account and its model.
export const toTalk = ({ agentId, launch }: Listener) => ({
  ...{ existingAgentId: agentId, orchestrator: launch.orchestrator },
  provider: launch.provider!,
  ...{ account: undefined, model: undefined, reasoning: undefined },
});

// A bot that starts, which the reason of a missing account names.
const asLauncher = (bot: Bot | undefined): Launcher =>
  bot && {
    ...bot.settings,
    bot: { id: bot.id, instructions: bot.instructions },
  };

// The agents that the step of a run still has to start.
export function toStart(
  run: Run,
  stores: Pick<Stores, "bots" | "projects" | "workflows">,
): Launcher[] {
  const { projects } = stores;
  const { next, settled = 0, state } = run;
  if (state.kind !== "waiting") return [];
  const missing = ({ requestId }: { requestId: string }) =>
    !projects.assignment(requestId);
  // Nothing else starts while its agent is blocked.
  const blocked = openBlock(run);
  if (blocked) {
    const { block, state } = blocked;
    if (state.kind === "looking")
      return missing({ requestId: block.id })
        ? [asLauncher(chiefFor(stores, run))]
        : [];
    return state.kind === "sent" && missing(state)
      ? [answeredBy(run, block, projects)]
      : [];
  }
  // No reviewer starts before the answer about them.
  const choice = openChoice(run);
  if (choice)
    return missing({ requestId: choice.id })
      ? [asLauncher(chiefFor(stores, run))]
      : [];
  const { local, open, fix, conflicts } = next;
  switch (state.step) {
    case "code":
      return [];
    case "commit":
      return local && !projects.publication(local.requestId) ? [undefined] : [];
    case "open":
      return open && !projects.publication(open.requestId) ? [undefined] : [];
    case "review": {
      // In Ducky, the first findings can go out before the last reviewer ended.
      const send = local && run.local?.sends?.at(-1);
      return [
        ...reviewersOfRun(run)
          .filter(missing)
          .map((r) => withOwner(run, r.requestId, r)),
        ...(fix && send && !send.failed && missing(send)
          ? [launcherOf(fix)]
          : []),
      ];
    }
    case "fix": {
      // In Ducky, each message to who fixes the findings has its own ID.
      const requestId = local
        ? run.local?.sends?.at(-1)?.requestId
        : fixOf(run);
      return fix && requestId && missing({ requestId })
        ? [launcherOf(fix)]
        : [];
    }
    case "update": {
      const send = run.early?.sends?.at(-1);
      return send && missing(send) ? [launcherOf(next.update?.[send.by])] : [];
    }
    case "final": {
      const last = lastCheck(run);
      const at = last && checkState(last);
      if (at?.kind === "checking")
        return missing(last!) ? [next.final!.check] : [];
      return at?.kind === "sent" && missing(at)
        ? [
            launcherOf(
              reviewerAsked(run, last!, at) ??
                next.final![at.to] ??
                next.final!.author,
            ),
          ]
        : [];
    }
    case "conflicts": {
      // A fix that is not settled goes on.
      const started = (conflicts?.requestIds ?? []).filter((id) =>
        projects.assignment(id),
      );
      return started.length > settled ? [] : [launcherOf(conflicts)];
    }
  }
}

// The reviewer that a final check asked for a proof. What the owner wrote goes to who fixes
// the work.
export const reviewerAsked = (
  { next }: Pick<Run, "next">,
  check: Check,
  { text }: { text?: string },
) => {
  const id = text === undefined ? askOf(check)?.reviewer : undefined;
  return id ? next.review?.find((r) => r.requestId === id) : undefined;
};

// Without a bot, the step is a message to the agent that wrote the code.
export const launcherOf = (step: Launcher) => (step?.bot ? step : undefined);

// Why a start waits now: for its computer, for its tool, for its account, or for a place.
export type Held = Omit<Queue, "since"> & { note: string };

// Until when an account that was almost used, a missing tool or a silent computer held it
// back.
export const heldUntil = (
  {
    heldUntil,
    state,
  }: { heldUntil?: string; state: Parameters<typeof isSuspended>[0] },
  now: number,
) => (isSuspended(state) ? now : Date.parse(heldUntil ?? "") || 0);

// The places of the agents that Ducky starts without a click. The plans and the
// workflows share them.
export function createSlots(
  {
    bots,
    bugTests,
    compass,
    completions,
    designs,
    garden,
    lessons,
    limits,
    plans,
    projects,
    quotas,
    roadmaps,
    workflows,
  }: Pick<
    Stores,
    | "bots"
    | "bugTests"
    | "compass"
    | "completions"
    | "designs"
    | "garden"
    | "lessons"
    | "limits"
    | "plans"
    | "projects"
    | "quotas"
    | "roadmaps"
    | "workflows"
  >,
  // Why this tool cannot start now.
  missing: (ref: ToolRef, where: Where) => string | undefined = () => undefined,
  // What the owner calls another computer.
  nameOf: (computer: ComputerId) => string = () => "another computer",
  // Whether `missing` is about the account of the start.
  lacksAccount: (ref: ToolRef, where: Where) => boolean = () => false,
) {
  const starts = createStarts({ plans, roadmaps });
  const works = () => worksOf({ designs, projects, workflows });
  const isUndecided = (work: string) => {
    const design = designs.ofWork(work);
    return !!design && !decisionOn(design, projects);
  };
  const isEnding = (id: string) => {
    const found = completions.get(id);
    return !!found?.events.length && !isOver(found);
  };
  const isTesting = (id: string) =>
    bugTests
      .running()
      .flatMap((test) => jobsOf(test))
      .some((job) => job.id === id && job.state === "working");
  // An unconfirmed start keeps its place until the owner looked at it.
  const isOpen = ({ profile, requestId, workflow }: Assignment) => {
    const run = workflow && workflows.run(workflow);
    return (
      !!starts.startedBy(requestId) ||
      (!!run && !run.dismissed) ||
      (!!workflow && isUndecided(workflow)) ||
      (!!workflow && isEnding(workflow)) ||
      lessons.get(requestId)?.state.kind === "working" ||
      garden.looks.get(requestId)?.state.kind === "working" ||
      compass.proposals.get(requestId)?.state.kind === "working" ||
      compass.tests
        .list()
        .some(({ id, state }) =>
          state.kind === "testing"
            ? state.launch === requestId
            : state.kind === "writing" && id === requestId,
        ) ||
      (bugTestUses.includes(profile) && isTesting(requestId))
    );
  };

  // Its agent may still work. After some minutes without its project, it is gone.
  const unseen = (record: Assignment, catalog: Catalog) =>
    silent(catalog, record.orchestrator) ||
    ["silent", "checking"].includes(
      hiddenIn(projects, catalog, record)?.kind ?? "",
    );

  const checkoutsOf = () =>
    new Map(projects.all().map((project) => [project.id, project.sourceId]));

  // The launch that started each agent, without the messages that it got since.
  const launchOf = () =>
    new Map(
      projects
        .allAssignments()
        .flatMap(({ agentId, existingAgentId, requestId }) =>
          agentId && !existingAgentId ? [[agentId, requestId]] : [],
        ),
    );

  function takesPlace(
    record: Assignment,
    catalog: Catalog,
    launches: ReturnType<typeof launchOf>,
  ) {
    // Nobody reads what it does, so nothing waits for its end.
    if (record.terminal) return false;
    const { requestId, agentId, existingAgentId, workspaceId, worktreeId } =
      record;
    // Several launches can work in one worktree, and each one takes its own place.
    const isOther = (id?: string) =>
      !!id && (launches.get(id) ?? requestId) !== requestId;
    if (existingAgentId) {
      if (record.ended) return false;
      const agent = catalog.agents.find((a) => a.id === existingAgentId);
      if (!agent) return unseen(record, catalog) || justLaunched(record);
      return (
        isWorking(agent) ||
        (agent.updatedAt === record.previousUpdate && justLaunched(record))
      );
    }
    // The agents of one worktree can have the same launch ID.
    const agents = catalog.agents.filter(
      (a) => a.id === agentId || (a.launchId === requestId && !isOther(a.id)),
    );
    // Once its first turn ended, it works for the owner, or for a message with its own place.
    if (record.profile === talkJob && record.ended) return false;
    if (agents.some(isWorking)) return true;
    if (agents.some((a) => !agentId || a.id === agentId)) return false;
    // Agents of removed projects are only here.
    if (
      workspaceId &&
      catalog.working.some(
        ({ path, agentId: id }) =>
          // In the worktree of another agent, only its own agent counts, if it is known.
          (worktreeId && agentId && id ? id === agentId : !isOther(id)) &&
          (path === workspaceId || path.startsWith(workspaceId + sep)),
      )
    )
      return true;
    if (unseen(record, catalog)) return !record.ended;
    return justLaunched(record) || (!agentId && isOpen(record));
  }

  // The new agents, without the messages to one that exists. A message has its own end.
  const started = () => projects.unattended().filter((a) => !a.existingAgentId);

  // The project and the computer of each agent that takes a place now. One agent can have several
  // messages.
  function placesOf(catalog: Catalog, runs: Run[], except?: string) {
    const checkouts = checkoutsOf();
    const launches = launchOf();
    // One that waits for an answer of Ducky does nothing until then. With its place, it could
    // keep away who answers it, or the answer.
    const asking = new Set(
      runs.flatMap((run) => {
        const { block, state } = openBlock(run) ?? {};
        if (!block?.asked) return [];
        const sent = state!.kind === "sent" ? state!.requestId : undefined;
        return sent && sent !== except && projects.assignment(sent)
          ? []
          : block.agentId;
      }),
    );
    return new Map(
      [
        ...projects.unattended(),
        ...runs.flatMap((run) => openingOf(run, projects) ?? []),
        ...runs.flatMap((run) => committingOf(run, projects) ?? []),
      ]
        .filter(
          (a) =>
            a.requestId !== except &&
            !asking.has(a.agentId ?? a.existingAgentId ?? "") &&
            takesPlace(a, catalog, launches),
        )
        .map((a): [string, Place] => [
          a.agentId ?? a.existingAgentId ?? a.requestId,
          { sourceId: checkouts.get(a.projectId), computer: a.computer },
        ]),
    );
  }

  // The name of a bot, for one check. The list of the bots is read once, and only if a start
  // has one.
  function createBotNames() {
    let all: ReturnType<typeof bots.list> | undefined;
    return (id: string | undefined) =>
      id && (all ??= bots.list()).find((b) => b.id === id)?.name;
  }

  // The tool of this start, when it is missing. For a message, the one of its agent.
  function missingFor(
    owner: string,
    launcher: Launcher,
    computer: ComputerId | undefined,
    sourceId: string | undefined,
    botNames: ReturnType<typeof createBotNames>,
  ) {
    const { orchestrator, provider } =
      launcher ?? projects.assignment(owner) ?? {};
    if (!orchestrator || !provider) return;
    const tool = { orchestrator, provider };
    // A message goes to an agent that has its account already.
    const account = launcher && (launcher.account ?? usualAccount);
    const bot = launcher?.bot?.id;
    const where = {
      ...{ computer, profile: launcher?.profile, sourceId, account },
      // Only the reasons of another computer have it.
      bot: computer && botNames(bot),
    };
    const note = missing(tool, where);
    if (note === undefined) return;
    return {
      tool: {
        ...{ ...tool, ...(computer && { computer }) },
        ...(lacksAccount(tool, where) && { account, ...(bot && { bot }) }),
      },
      note,
    };
  }

  // The account that can hold back a start of this plan or run, with its model. Undefined
  // when nobody knows it.
  function accountOf(
    owner: string,
    sourceId: string | undefined,
    launcher: Launcher,
    catalog: Catalog,
    computer: ComputerId | undefined,
  ): (AccountRef & { model?: string }) | undefined {
    // Ducky knows only what the accounts of this Mac used.
    if (launcher?.byOwner || computer) return;
    if (launcher) {
      const { model, orchestrator, provider } = launcher;
      const account =
        launcher.account ??
        (sourceId && projects.preferredAccount(sourceId, launcher));
      return account ? { orchestrator, provider, account, model } : undefined;
    }
    const { agentId, model, orchestrator, provider } =
      projects.assignment(owner) ?? {};
    if (!agentId || !orchestrator || !provider) return;
    const account =
      catalog.agents.find((a) => a.id === agentId)?.account ??
      projects.agentAccount(agentId);
    return account ? { orchestrator, provider, account, model } : undefined;
  }

  // The window that holds back every start with an account now.
  function createOver() {
    const known = quotas.get();
    const { account } = limits.get();
    return (ref: (AccountRef & { model?: string }) | undefined) =>
      ref && overQuota(quotaOf(known, ref), account, undefined, ref.model);
  }

  // What a design still has to start: its builder once it is approved, else a message about
  // it.
  function toStartIn({ build, checks = [], projectId, returns }: Design) {
    const last = checks.at(-1);
    if (last?.answer?.kind === "approve" && !returns?.length) return build;
    const sourceId = checkoutsOf().get(projectId);
    const { final } = workflowOf(workflows.list(), sourceId ?? "");
    return asLauncher(chiefOf(bots.list(), sourceId ?? "", final)) ?? build;
  }

  // The plans, the steps of the roadmaps, the designs, the agents of the week, the tests on
  // known bugs and the runs that waited for a place, the longest first. `count` leaves out
  // the starts that still wait for their account or their tool.
  function waiting(
    runs: Run[],
    catalog: Catalog,
    checkouts: ReturnType<typeof checkoutsOf>,
    over: ReturnType<typeof createOver>,
    botNames: ReturnType<typeof createBotNames>,
  ) {
    const countOf = (
      owner: string,
      projectId: string,
      starts: Launcher[],
      computer: ComputerId | undefined,
    ) =>
      starts.filter(
        (launcher) =>
          !missingFor(
            ...([owner, launcher, computer] as const),
            ...([checkouts.get(projectId), botNames] as const),
          ) &&
          !over(
            accountOf(
              ...([owner, checkouts.get(projectId), launcher] as const),
              ...([catalog, computer] as const),
            ),
          ),
      ).length;
    // For work that has no launch yet.
    const usual = (projectId: string) => {
      const sourceId = checkouts.get(projectId);
      return sourceId ? runsOn(projects, { sourceId }).computer : undefined;
    };
    const planned = starts
      .list()
      .flatMap(({ createdAt, id, request, state }) =>
        state.kind === "waiting" &&
        state.queue &&
        !projects.assignment(firstOf(request).requestId)
          ? [
              {
                ...{ ...state.queue, id, createdAt, of: request.projectId },
                at: request.computer,
                count: countOf(
                  id,
                  request.projectId,
                  [firstOf(request)],
                  request.computer,
                ),
              },
            ]
          : [],
      );
    const designed = designs.latest().flatMap((design) => {
      const { build, createdAt, hold, projectId } = design;
      const { kind = "approved" } = decisionOn(design, projects) ?? {};
      if (!hold?.queue || kind !== "approved") return [];
      const id = build.requestId;
      const at = build.computer;
      const count = countOf(id, projectId, [toStartIn(design)], at);
      return [{ ...hold.queue, id, createdAt, count, of: projectId, at }];
    });
    const running = runs.flatMap((run) => {
      const { createdAt, dismissed, id, projectId, state } = run;
      if (dismissed || state.kind !== "waiting" || !state.queue) return [];
      const at = projects.assignment(id)?.computer;
      const count = countOf(
        ...([id, projectId] as const),
        toStart(run, { bots, projects, workflows }),
        at,
      );
      return [{ ...state.queue, id, createdAt, count, of: projectId, at }];
    });
    const learning = [
      ...lessons.list().map((l) => ({ ...l, botOf: learnerOf })),
      ...garden.looks.list().map((l) => ({ ...l, botOf: gardenerOf })),
    ].flatMap(({ botOf, createdAt, id, projectId, state }) => {
      if (state.kind !== "waiting" || !state.queue || projects.assignment(id))
        return [];
      const sourceId = checkouts.get(projectId);
      const bot = sourceId && botOf(bots.list(), sourceId);
      const at = usual(projectId);
      const count = bot ? countOf(id, projectId, [asLauncher(bot)], at) : 0;
      return [{ ...state.queue, id, createdAt, count, of: projectId, at }];
    });
    // Each one starts one message at a time.
    const ending = completions
      .list()
      .flatMap(({ createdAt, events, hold, id, projectId, restored }) => {
        const last = events.at(-1);
        const sent =
          last?.kind === "checking" || last?.kind === "sent"
            ? last.requestId
            : undefined;
        if (!sent || !hold?.queue || restored || projects.assignment(sent))
          return [];
        const at = projects.assignment(id)?.computer;
        return [{ ...hold.queue, id, createdAt, count: 1, of: projectId, at }];
      });
    // Each test starts one agent at a time, so that no work waits behind all of them.
    const testing = bugTests
      .running()
      .flatMap(({ createdAt, id, projectId, state }) =>
        state.kind === "running" && state.queue
          ? [
              {
                ...{ ...state.queue, id, createdAt, count: 1, of: projectId },
                at: usual(projectId),
              },
            ]
          : [],
      );
    // Several can begin to wait at once.
    const rank = (w: { since: string; createdAt: string; id: string }) =>
      w.since + w.createdAt + w.id;
    return [
      ...[...planned, ...designed, ...running, ...learning, ...ending],
      ...testing,
    ].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
  }

  // Why nothing can start on this computer now.
  function away(
    catalog: Catalog,
    computer: ComputerId | undefined,
    tool?: OrchestratorId,
  ): Held | undefined {
    const row = awayFrom(catalog, computer, tool);
    if (!row) return;
    // It keeps its place for the next check, and nobody has to look.
    if (row.slow)
      return { note: row.reason + " Ducky tries again at the next check." };
    const note = row.reason + " Ducky starts this when it is back.";
    return { computer, note };
  }

  return {
    away,
    // How many agents of a checkout can still start without a click.
    free(catalog: Catalog, sourceId: string): number | "no limit" {
      const known = limits.get();
      const { computer } = runsOn(projects, { sourceId });
      const places = [...placesOf(catalog, works()).values()];
      const { running = Infinity } = limitsOf(known, sourceId);
      const most = runningOn(known, computer);
      const free = Math.min(
        (most === "none" ? Infinity : most) -
          places.filter((place) => place.computer === computer).length,
        running - places.filter((place) => place.sourceId === sourceId).length,
      );
      return free === Infinity ? "no limit" : Math.max(0, free);
    },
    // Whether an agent may still take a place.
    inUse: () => started().some((a) => !a.ended),
    // Remembers which agents are at rest, for when their tool does not answer.
    settle(catalog: Catalog) {
      const launches = launchOf();
      for (const record of started()) {
        if (
          silent(catalog, record.orchestrator) ||
          hiddenIn(projects, catalog, record)
        )
          continue;
        const ended = !takesPlace(record, catalog, launches);
        if (ended !== !!record.ended) projects.confirm({ ...record, ended });
      }
    },
    // What holds back a start, however ready it is.
    held(
      catalog: Catalog,
      // Its request, and the plan or the run that it belongs to.
      {
        computer,
        id,
        launcher,
        owner,
        sourceId,
      }: {
        computer: ComputerId | undefined;
        id: string;
        launcher: Launcher;
        owner: string;
        sourceId: string;
      },
    ): Held | undefined {
      const tool = (launcher ?? projects.assignment(owner))?.orchestrator;
      const silent = away(catalog, computer, tool);
      if (silent) return silent;
      if (plans.paused()) return { by: "switch", note: pausedNote };
      const botNames = createBotNames();
      const gone = missingFor(
        ...([owner, launcher, computer, sourceId, botNames] as const),
      );
      if (gone) return gone;
      const over = createOver();
      const account = accountOf(
        ...([owner, sourceId, launcher, catalog, computer] as const),
      );
      const window = over(account);
      if (account && window)
        return {
          account: { ...account, until: window.resetsAt },
          note: quotaNote(account, window),
        };
      const checkouts = checkoutsOf();
      // Each read parses every run that is kept.
      const runs = works();
      const places = placesOf(catalog, runs, id);
      const queue = waiting(runs, catalog, checkouts, over, botNames);
      const own = queue.findIndex((w) => w.id === owner);
      // With its own record, it already passed those that waited longer. Only its tool
      // makes it wait now.
      const isReserved = projects.assignment(id) ?? projects.publication(id);
      const earlier = isReserved
        ? []
        : queue
            .slice(0, own < 0 ? undefined : own)
            // One that something else holds back keeps nobody waiting. But it can be
            // ready again at the same check as this one, so it counts until this one
            // was refused once. One that waited for its account is ready after the reset,
            // and one that waited for its tool once it is back.
            .filter(
              (w) =>
                w.by ||
                (w.account && !over(w.account)) ||
                (w.tool && !missing(w.tool, { computer: w.at })) ||
                (w.computer && !awayFrom(catalog, w.computer)) ||
                !queue[own]?.by,
            )
            .flatMap(({ at, count, of }) => {
              const sourceId = checkouts.get(of);
              return sourceId
                ? Array<Place>(count).fill({ sourceId, computer: at })
                : [];
            });
      return noPlaceFor(
        ...([{ sourceId, computer }, limits.get()] as const),
        [...places.values()],
        ...([earlier, computer && nameOf(computer)] as const),
      );
    },
  };
}

export type Slots = ReturnType<typeof createSlots>;
