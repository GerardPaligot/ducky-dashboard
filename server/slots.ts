import { sep } from "node:path";
import { chiefOf, openBlock } from "../shared/blocked.ts";
import { bugTestUses, jobsOf } from "../shared/bug-tests.ts";
import { isOver } from "../shared/completions.ts";
import { gardenerOf } from "../shared/garden.ts";
import { learnerOf } from "../shared/lessons.ts";
import { firstOf, justLaunched } from "../shared/launch.ts";
import {
  limitsOf,
  noPlaceFor,
  type Place,
  runningOn,
} from "../shared/limits.ts";
import { type Harnesses, readHarnesses } from "../shared/harness.ts";
import { type ComputerId } from "../shared/places.ts";
import { pausedNote } from "../shared/plans.ts";
import { overQuota, quotaNote, quotaOf } from "../shared/quotas.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { type AccountRef } from "../shared/schema/quotas.ts";
import { type OrchestratorId, type ToolRef } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { talkJob } from "../shared/talks.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { decisionOn } from "./decisions.ts";
import { awayFrom, hiddenIn } from "./linked.ts";
import { runsOn } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";
import { type Work } from "./signals.ts";
import { createStarts } from "./starts.ts";
import {
  asLauncher,
  comparedIn,
  skillOf,
  toStart,
  type Launcher,
} from "./slots-launchers.ts";
import { type Stores } from "./storage/index.ts";
import { type Lack, usualAccount, type Where } from "./tools.ts";
import { worksOf } from "./works.ts";

export const silent = (catalog: Catalog, tool: OrchestratorId) =>
  catalog.errors.includes(tool) || catalog.absent.includes(tool);

const isWorking = ({ status }: Catalog["agents"][number]) =>
  ["running", "waiting"].includes(status);

// A message of Open PR, in the shape of the other messages to an agent.
export const askedIn = (code: Assignment, sent: Publication): Assignment => {
  const { requestId, agentId, previousUpdate, createdAt, status, shown } = sent;
  return {
    ...{ ...code, requestId, previousUpdate, createdAt, status, shown },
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

// Why a start waits now: for its computer, for its tool, for its account, or for a place.
export type Held = Omit<Queue, "since"> & { note: string };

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
    ownBots,
    plans,
    projects,
    quotas,
    roadmaps,
    splits,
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
    | "ownBots"
    | "plans"
    | "projects"
    | "quotas"
    | "roadmaps"
    | "splits"
    | "workflows"
  >,
  // Why this tool cannot start now.
  missing: (ref: ToolRef, where: Where) => Lack | undefined = () => undefined,
  // What the owner calls another computer.
  nameOf: (computer: ComputerId) => string = () => "another computer",
) {
  const starts = createStarts({ ownBots, plans, roadmaps, splits });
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
      ownBots.questions.get(requestId)?.state.kind === "working" ||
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

  // The bots and the harnesses, for one check. Each list is read once, and only if a start
  // needs it.
  function createLists() {
    let all: ReturnType<typeof bots.list> | undefined;
    let harnesses: Harnesses | undefined;
    return {
      botName: (id: string | undefined) =>
        id && (all ??= bots.list()).find((b) => b.id === id)?.name,
      harnesses: () => (harnesses ??= readHarnesses()),
    };
  }

  // The tool of this start, when it is missing. For a message, the one of its agent.
  function missingFor(
    owner: string,
    launcher: Launcher,
    computer: ComputerId | undefined,
    sourceId: string | undefined,
    lists: ReturnType<typeof createLists>,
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
      bot: computer && lists.botName(bot),
      skill: skillOf(launcher, sourceId, lists.harnesses),
      // Another harness changes nothing for what is not compared.
      kept: !launcher?.compared,
    };
    const lacks = missing(tool, where);
    if (!lacks) return;
    const { plugin, reason } = lacks;
    return {
      tool: {
        ...{ ...tool, ...(computer && { computer }) },
        ...(lacks.account && { account, ...(bot && { bot }) }),
        ...(plugin && { plugin }),
      },
      note: reason,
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

  const chiefIn = (known: ReturnType<typeof bots.list>, sourceId: string) =>
    chiefOf(known, sourceId, workflowOf(workflows.list(), sourceId).final);

  // What a design still has to start: its builder once it is approved, else a message about
  // it.
  function toStartIn({ build, checks = [], projectId, returns }: Design) {
    const last = checks.at(-1);
    if (last?.answer?.kind === "approve" && !returns?.length) return build;
    const sourceId = checkoutsOf().get(projectId);
    return asLauncher(chiefIn(bots.list(), sourceId ?? "")) ?? build;
  }

  // Everything that waited for a place, the longest first. `count` leaves out the starts that
  // still wait for their account or their tool.
  function waiting(
    runs: Run[],
    catalog: Catalog,
    checkouts: ReturnType<typeof checkoutsOf>,
    over: ReturnType<typeof createOver>,
    lists: ReturnType<typeof createLists>,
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
            ...([checkouts.get(projectId), lists] as const),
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
      .flatMap(({ asApproved, createdAt, id, own, request, split, state }) =>
        state.kind === "waiting" &&
        state.queue &&
        !projects.assignment(firstOf(request).requestId)
          ? [
              {
                ...{ ...state.queue, id, createdAt, of: request.projectId },
                work: { kind: "plan", id } as const,
                at: request.computer,
                count: countOf(
                  id,
                  request.projectId,
                  [comparedIn({ asApproved, own, request, split })],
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
      const work: Work = { kind: "design", id: design.id };
      return [{ ...hold.queue, id, createdAt, count, of: projectId, at, work }];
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
      const work: Work = { kind: "workflow", id };
      return [
        { ...state.queue, id, createdAt, count, of: projectId, at, work },
      ];
    });
    const learning = [
      ...lessons.list().map((l) => ({ ...l, botOf: learnerOf })),
      ...garden.looks.list().map((l) => ({ ...l, botOf: gardenerOf })),
      ...ownBots.questions.open().map((q) => ({ ...q, botOf: chiefIn })),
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
        const work: Work = { kind: "workflow", id };
        return [
          { ...hold.queue, id, createdAt, count: 1, of: projectId, at, work },
        ];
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
    // Everything that waited for a place, in the order of the queue. `work` is undefined for
    // a lesson, a look of the Gardener and a test on known bugs.
    queued(catalog: Catalog) {
      const known = waiting(
        ...([works(), catalog, checkoutsOf()] as const),
        ...([createOver(), createLists()] as const),
      );
      return known.flatMap((row) =>
        row.by
          ? {
              work: ("work" in row ? row.work : undefined) as Work | undefined,
              computer: row.at,
              projectId: row.of,
            }
          : [],
      );
    },
    // Whether this computer can take one more agent.
    hasPlace(catalog: Catalog, computer: ComputerId | undefined) {
      const most = runningOn(limits.get(), computer);
      const taken = [...placesOf(catalog, works()).values()];
      return (
        most === "none" ||
        taken.filter((place) => place.computer === computer).length < most
      );
    },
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
      const lists = createLists();
      const gone = missingFor(
        ...([owner, launcher, computer, sourceId, lists] as const),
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
      const queue = waiting(runs, catalog, checkouts, over, lists);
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
