import { toolOff, usesTool } from "../shared/services.ts";
import { launchBranch } from "../shared/launch.ts";
import { fillLocal, reviewSummary } from "../shared/local.ts";
import { fillStack } from "../shared/publish.ts";
import { type ReportWay } from "../shared/reports.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { fillBlanks, fillBranch } from "../shared/workflows-steps.ts";
import { type Agents } from "./agents.ts";
import { giveNameKey } from "./branches.ts";
import { type Planning } from "./launch-planning.ts";
import { launch } from "./launch.ts";
import { giveReport } from "./reports.ts";
import { accessTo, seenBy } from "./linked.ts";
import { unanswered, uncheckedTools } from "./messages.ts";
import {
  type Catalog,
  type Directory,
  noDefaultBranch,
} from "./orchestrators/index.ts";
import { nothingToSend, publish } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { silent, type Held, type Slots } from "./slots.ts";
import { heardBy, toTalk, withOwner } from "./slots-launchers.ts";
import { type Stores } from "./storage/index.ts";
import { git, still, stop, wait, withoutProject } from "./turns.ts";
import { type Listener } from "./talking.ts";
import {
  fresh,
  goneFrom,
  noWork,
  noWorkHere,
  queueAt,
} from "./workflows-states.ts";
import {
  type Decision,
  type Holder,
  type Next,
  type Pull,
  type Starting,
  type Waiting,
} from "./workflows-types.ts";
import { workAt } from "./works.ts";
import { alone } from "./worktrees.ts";
import { whereOfWork } from "./located.ts";

// What a workflow does outside of Ducky. A test can put something else in its place.
export const outside = { startAgent: launch, publish };

export type Outside = typeof outside;

// How a workflow starts an agent, or sends it a message.
export function createStarts(
  services: Services,
  stores: Stores,
  slots: Slots,
  {
    address,
    directory,
    does = outside,
    linkedAgents,
    projectSnapshot,
  }: {
    address: () => string;
    directory: Directory;
    does?: Outside;
    linkedAgents: Agents["linkedAgents"];
    projectSnapshot: (
      project: DuckyProject,
      catalog: Catalog,
    ) => Promise<Snapshot>;
  },
) {
  const { bots, designs, projects, workflows } = stores;

  const unchecked = () => unanswered(services);

  // Without the tools that its project does not use.
  function seenIn(projectId: string, catalog: Catalog) {
    const project = projects.list().find((p) => p.id === projectId);
    return project ? seenBy(project, catalog) : catalog;
  }

  const catalogAndAgents = async (listed: () => Promise<Catalog>) => {
    const catalog = await listed();
    return { catalog, ...(await linkedAgents(catalog)) };
  };

  // The launch or the message of a step is the only proof that it started.
  const wasStarted = (step: Exclude<StepId, "code">, requestId: string) =>
    step === "open" || step === "commit"
      ? projects.publication(requestId)
      : projects.assignment(requestId);

  // Unlike the other steps, a fix of conflicts and the final check obey the switch of the
  // project. They can come long after the task was started.
  const isOn = (sourceId: string) => workflowOf(workflows.list(), sourceId).on;

  const whyOff = (sourceId: string, step: StepId) =>
    isOn(sourceId) || (step !== "conflicts" && step !== "final")
      ? undefined
      : step === "final"
        ? "The workflow of this project is off. Turn it on to continue the final check."
        : "The workflow of this project is off. Turn it on, or choose Fix conflicts.";

  const offAt = (step: StepId) => (sourceId: string) => whyOff(sourceId, step);

  const withBranch = (prompt: string, runId: string, branch: string) =>
    fillBranch(prompt, runId, branch, stores.branches.of(runId)?.remote);

  // The prompt of an agent, and how it sends its report.
  const reporting = (
    runId: string,
    requestId: string,
    prompt: string,
    profile: ProfileId,
    way?: ReportWay,
  ) =>
    giveReport(
      ...([stores, address(), prompt] as const),
      ...([{ requestId, runId, profile, way }] as const),
    );

  // Every start of a workflow, for a step or for a blocked agent, with the same limits.
  async function start(
    run: Holder,
    starting: Starting,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { agentId, launcher, orchestrator, requestId, step } = starting;
    const { begin, hold, off, wasStarted } = starting;
    const isLimited = () => starting.readsCode && services.limits.held();
    const message = agentId !== undefined;
    const everywhere = message && !starting.talk;
    const tool = orchestratorNames[orchestrator];
    const seen = seenIn(run.projectId, catalog);
    // It keeps its rank until it starts.
    const queue = ({ note, ...why }: Held): Waiting => ({
      ...hold(note),
      queue: {
        since: queueAt(run, step)?.since ?? new Date().toISOString(),
        ...why,
      },
    });
    if (everywhere ? seen.errors.length : silent(catalog, orchestrator))
      return hold(
        everywhere ? uncheckedTools(seen) : `Ducky cannot check ${tool}.`,
      );
    const where = whereOfWork(stores, run.id);
    const computer = where?.computer;
    const away = slots.away(catalog, computer, orchestrator);
    if (away) return queue(away);
    const linked = projects.list().find((p) => p.id === run.projectId);
    if (linked && !message && !usesTool(linked, orchestrator))
      return wait(step, toolOff(orchestrator, linked), true);
    const access = accessTo(
      ...([projects, catalog, run.projectId, orchestrator] as const),
      where,
    );
    if (access.kind === "gone") return stop(step, access.reason);
    if (access.kind !== "ready")
      return withoutProject(run, step, access.kind, access.reason);
    // It can be archived since it ended.
    if (message && !catalog.agents.some((a) => a.id === agentId))
      return stop(step, goneFrom(tool));
    const { root, sourceId } = access.project;
    const reason = off(sourceId);
    if (reason) return wait(step, reason, true);
    const place = {
      ...{ id: requestId, launcher, owner: run.id, sourceId, computer },
    };
    const held = slots.held(catalog, place);
    if (held) return queue(held);
    if (!message && !starting.placed) {
      // Restoring an older database brings back a workflow, but not its launches.
      const before =
        catalog.agents.some((a) => a.launchId === requestId) ||
        (await services.git.branchesOf(root, launchBranch(requestId)).then(
          (found) => found.length > 0,
          () => null,
        ));
      if (before === null) return hold(git);
      if (before)
        return stop(step, `This step was already started. Check ${tool}.`);
    }
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return hold("Ducky is restarting for an update.");
    let full: Held | undefined;
    let late: string | undefined;
    const gate = () => {
      full = slots.held(catalog, place);
      late =
        full?.note ??
        (Date.now() - checkedAt > fresh
          ? "The start took too long, so Ducky checks again."
          : undefined) ??
        off(sourceId);
      const now = workAt(stores, run.id);
      const goesOn =
        starting.live?.() ??
        run.goesOn?.() ??
        (!!now && !now.dismissed && now.state.kind !== "stopped");
      return late ?? (goesOn ? undefined : "This workflow was stopped.");
    };
    try {
      // Two new worktrees at once can fail on the lock of the Git config.
      const { status, body } = await (message
        ? begin(gate)
        : alone("start " + sourceId, () => begin(gate)));
      if (wasStarted()) return wait(step);
      if (full) return queue(full);
      if (late) return hold(late);
      const error = "error" in body ? body.error : "The start was refused.";
      // The default branch, or the start of an early task, has all the work, so no pull request
      // can open. Before a review in Ducky, the agent left no work.
      if (status === 409 && error === nothingToSend)
        return {
          ...wait(
            step,
            workflows.run(run.id)?.next.local?.stays ? noWorkHere : noWork,
            true,
          ),
          blocked: "code",
          ...(step === "open" && { place: step }),
        };
      // It is missing once an origin was added again.
      if ([noDefaultBranch(), noDefaultBranch(false)].some((e) => e === error))
        return wait(step, error, true);
      // Only the owner ends it. It is tried again each minute.
      if ("confirm" in body && body.confirm) return wait(step, error, true);
      if (isLimited()) return hold(unchecked());
      if (status !== 502) return stop(step, error);
      // What the start learned about its tool or its account, so that it keeps its card.
      const lacks = slots.held(catalog, place);
      return lacks?.tool ? queue(lacks) : hold(error);
    } catch (error) {
      if (wasStarted()) return wait(step);
      if (isLimited()) return hold(unchecked());
      return error instanceof Refusal && error.status !== 502
        ? stop(step, error.message)
        : hold("Ducky could not check everything it needs.");
    } finally {
      release();
    }
  }

  const launchFor = (
    catalog: Catalog,
    request: ApprovedLaunch,
    how: Omit<Planning, "planned" | "approvedBot">,
    byOwner?: true,
  ) =>
    does.startAgent(
      services,
      projects,
      bots,
      workflows,
      designs,
      catalog,
      directory,
      projectSnapshot,
      // Everything that follows a launch is on its computer.
      { ...request, ...(how.workflow && whereOfWork(stores, how.workflow)) },
      { ...how, planned: byOwner ? undefined : true, approvedBot: true },
    );

  // Before a finding is in it, which can say anything.
  function openPrompt({ early, local, next }: Run) {
    const { prompt } = next.open!;
    return early?.stack && !early.end
      ? fillStack(prompt, { base: local!.base!, below: early.stack })
      : prompt;
  }

  // The message about the work of the author, which its worktree can still have.
  const askingFor = (run: Run, step: "open" | "commit") =>
    step === "commit"
      ? run.next.local!
      : {
          ...run.next.open!,
          prompt: fillLocal(openPrompt(run), {
            summary: run.next.local
              ? reviewSummary(stores.local.findings(run.id))
              : undefined,
          }),
        };

  function startStep(
    run: Run,
    decision:
      | Extract<Decision, { kind: "start" }>
      | { step: "final"; pull: Pull; findings: number[] },
    // Absent for the message that asks for the commit or the pull request.
    approved: ApprovedLaunch | undefined,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
    // The conversation that gets a final check.
    to?: Listener,
    // The prompt of the agent. Absent, it says how the agent sends its report.
    fill?: (prompt: string) => string,
  ): Promise<Next> {
    const { step } = decision;
    const code = projects.assignment(run.id)!;
    const { stays } = run.next.local ?? {};
    const message = !approved?.bot;
    const asks =
      step === "open"
        ? run.next.open
        : step === "commit"
          ? run.next.local
          : undefined;
    const { requestId } = approved ?? asks!;
    const { orchestrator } = to?.launch ?? approved ?? code;
    const send = (gate: () => string | undefined) => {
      const agentId = code.agentId!;
      return does.publish(
        services,
        projects,
        () => catalogAndAgents(() => directory("every")),
        {
          ...{ requestId, agentId, draft: false },
          updatedAt: catalog.agents.find((a) => a.id === agentId)?.updatedAt,
          prompt: withBranch(
            askingFor(run, step === "commit" ? step : "open").prompt,
            ...([run.id, branch] as const),
          ),
        },
        {
          ...{ projectId: run.projectId, tool: orchestrator },
          ...{ branch, gate, stays, commits: step === "commit" },
          start: run.early?.start,
        },
        (prompt) =>
          reporting(
            ...([run.id, requestId] as const),
            giveNameKey(stores, address(), run.id, prompt),
            code.profile,
          ),
      );
    };
    const starting: Starting = {
      ...{ step, requestId, orchestrator, ...(!stays && { readsCode: true }) },
      agentId: to?.agentId ?? (message ? (code.agentId ?? "") : undefined),
      talk: to && true,
      launcher: to
        ? heardBy(to, projects)
        : approved?.bot && withOwner(run, requestId, approved),
      // Only the switch of the project asks for the owner there.
      hold: (note) =>
        step === "conflicts" || step === "final"
          ? wait(step, note)
          : still(run, step, note),
      off: (sourceId) => whyOff(sourceId, step),
      wasStarted: () => !!wasStarted(step, requestId),
      begin(gate) {
        if (!("pull" in decision)) return send(gate);
        const { findings, pull } = decision;
        const known = { prNumber: pull.number, revision: pull.head! };
        const { prompt } = approved!;
        const request: ApprovedLaunch = {
          ...approved!,
          ...(stays ? { revision: pull.head! } : known),
          ...(to ? toTalk(to) : message && { existingAgentId: code.agentId }),
          prompt: withBranch(
            stays
              ? fillLocal(prompt, { commit: pull.head! })
              : fillBlanks(prompt, { ...known, findings }),
            run.id,
            branch,
          ),
        };
        return launchFor(catalog, request, {
          ...{ gate, workflow: run.id },
          ...(stays
            ? { local: { branch, title: run.title, place: code.workspaceId } }
            : { branch, sending: findings }),
          baseRevision: step === "conflicts" ? pull.base : undefined,
          fill:
            fill ??
            ((prompt) =>
              reporting(run.id, requestId, prompt, approved!.profile)),
        });
      },
    };
    return start(run, starting, catalog, checkedAt);
  }

  // A reviewer that writes in Ducky, also for a final check, or the message about its
  // findings. What only its agent gets is added just before the start, so nothing that Ducky
  // keeps holds it.
  function startLocal(
    run: Run,
    {
      at,
      commit,
      step,
    }: {
      step: "review" | "fix" | "update" | "final";
      commit: string;
      // The step that the task shows, when that is another one.
      at?: "review";
    },
    approved: ApprovedLaunch,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
    // The prompt of the agent. Absent, it says how the agent sends its report.
    fill?: (prompt: string) => string,
  ): Promise<Next> {
    const code = projects.assignment(run.id)!;
    const message = !approved.bot;
    const { requestId, orchestrator, prompt } = approved;
    const shown = at ?? step;
    const starting: Starting = {
      ...{ step: shown, requestId, orchestrator },
      agentId: message ? (code.agentId ?? "") : undefined,
      launcher: approved.bot && withOwner(run, requestId, approved),
      hold: (note) =>
        step === "final" ? wait(step, note) : still(run, shown, note),
      off: (sourceId) => whyOff(sourceId, step),
      wasStarted: () => !!wasStarted(step, requestId),
      begin: (gate) =>
        launchFor(
          catalog,
          {
            ...{ ...approved, revision: commit },
            existingAgentId: message ? code.agentId : undefined,
            prompt: withBranch(
              fillLocal(prompt, { commit }),
              ...([run.id, branch] as const),
            ),
          },
          {
            ...{ gate, workflow: run.id },
            local: { branch, title: run.title, place: code.workspaceId },
            fill:
              fill ??
              ((prompt) =>
                reporting(
                  ...([run.id, requestId, prompt] as const),
                  ...([approved.profile] as const),
                  step === "review" ? "review" : "fixes",
                )),
          },
        ),
    };
    return start(run, starting, catalog, checkedAt);
  }
  return {
    catalogAndAgents,
    launchFor,
    offAt,
    reporting,
    seenIn,
    start,
    startLocal,
    startStep,
    unchecked,
    wasStarted,
    whyOff,
  };
}

export type Starts = ReturnType<typeof createStarts>;
