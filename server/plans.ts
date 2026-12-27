import { launchBranch } from "../shared/launch.ts";
import { agentIdOf } from "../shared/launches.ts";
import { linksTask } from "../shared/links.ts";
import {
  factsFor,
  launchesFor,
  occupiedBy,
  planTasks,
  type Work,
} from "../shared/occupied.ts";
import { canPlan, planLimits } from "../shared/plans.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type Condition,
  type PlanRequest,
  type PlanState,
} from "../shared/schema/plans.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { taskErrors, trackerNames, trackerOf } from "../shared/tasks.ts";
import { launch, type Planning } from "./launch.ts";
import { type Agents } from "./agents.ts";
import { connect } from "./connections.ts";
import { findLinked, hiddenIn } from "./linked.ts";
import { toolNames } from "./messages.ts";
import {
  defaultBranch,
  fetchDefault,
  type Catalog,
} from "./orchestrators/index.ts";
import { needsOwner, withoutLeft } from "../shared/roadmaps.ts";
import { type Projects, type Services } from "./services.ts";
import { silent, type Held, type Slots } from "./slots.ts";
import { RestrictedTask, UnknownAsanaSource } from "./sources/asana.ts";
import { IssueProblem } from "./sources/github-issues.ts";
import { createStarts, type Start, type StepCondition } from "./starts.ts";
import { type Bots } from "./storage/bots.ts";
import { type Designs } from "./storage/designs.ts";
import { type Plans } from "./storage/plans.ts";
import { type Roadmaps } from "./storage/roadmaps.ts";
import { type Workflows } from "./storage/workflows.ts";
import { alone } from "./worktrees.ts";

// `commits` are the merges that the new worktree must contain.
type Verdict = PlanState | { kind: "ready"; commits?: string[] };

const wait = (note?: string): Verdict => ({ kind: "waiting", note });
const stop = (reason: string): Verdict => ({ kind: "stopped", reason });

// What a tool and the trackers said about who works where.
type Seen = Pick<Work, "agents" | "prs" | "tasks"> & { catalog: Catalog };

// Ready but for a place. It keeps its rank until it starts.
const queue = ({ state }: Start, { by, note }: Held): Verdict => {
  const since =
    (state.kind === "waiting" && state.queue?.since) ||
    new Date().toISOString();
  return { kind: "waiting", note, queue: { since, by } };
};

// Something else can hold back a start that waited for a place. It then holds back no
// other one, and keeps its rank. Without a note, its condition is not met any more.
const ranked = ({ state }: Start, next: PlanState): PlanState =>
  next.kind === "waiting" &&
  next.note &&
  !next.queue &&
  state.kind === "waiting" &&
  state.queue
    ? { ...next, queue: { since: state.queue.since } }
    : next;

const unchecked = (name: string) => wait(`Ducky cannot check ${name}.`);

const failure = (status: number, error: string) => ({
  status,
  body: { error },
});

// A tool can report an agent at rest just before it records how the turn ended.
const settling = 60_000;

// How long an answer about the condition can be trusted. The Mac can also sleep
// between the answer and the start.
const fresh = 60_000;

export function createPlanner(
  services: Services,
  projects: Projects,
  bots: Bots,
  plans: Plans,
  roadmaps: Roadmaps,
  workflows: Workflows,
  designs: Designs,
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
) {
  const { git } = services;
  const starts = createStarts({ plans, roadmaps });
  // The fetches that did not begin yet. Plans that are ready together share one,
  // and Git refuses two at the same time.
  const queued = new Map<string, ReturnType<typeof fetchDefault>>();
  function update(sourceId: string) {
    const known = queued.get(sourceId);
    if (known) return known;
    const next = alone("fetch " + sourceId, () => {
      queued.delete(sourceId);
      return fetchDefault(git, sourceId);
    });
    queued.set(sourceId, next);
    return next;
  }

  // The plans that are ready together share one look at the agents too.
  const linked = new WeakMap<Catalog, ReturnType<Agents["linkedAgents"]>>();

  const start = (value: ApprovedLaunch, catalog: Catalog, how: Planning) =>
    launch(
      services,
      projects,
      bots,
      workflows,
      designs,
      catalog,
      directory,
      projectSnapshot,
      value,
      how,
    );

  async function readTask(id: string, repository: string) {
    try {
      return await services.readTaskDetail(id, repository);
    } catch (error) {
      if (error instanceof RestrictedTask) return stop(error.message);
      if (
        error instanceof UnknownAsanaSource ||
        (error instanceof IssueProblem && error.status === 404)
      )
        return stop(`A task is no longer in ${trackerNames[trackerOf(id)]}.`);
      return unchecked(trackerNames[trackerOf(id)]);
    }
  }

  // Whether the work itself still makes sense, whatever it waits for.
  async function checkWork(
    request: ApprovedLaunch,
    catalog: Catalog,
  ): Promise<{
    verdict: Verdict;
    title: string;
    project?: DuckyProject;
    pr?: PR;
  }> {
    const { orchestrator, taskId, prNumber, revision } = request;
    const project = findLinked(projects, catalog, request.projectId);
    let pr: PR | null | undefined;
    const answer = (verdict: Verdict, title = "") => ({
      verdict,
      title,
      pr: pr ?? undefined,
      project: "status" in project ? undefined : project,
    });
    if (!projects.list().some((p) => p.id === request.projectId))
      return answer(stop("Its project is not in Ducky any more."));
    if (silent(catalog, orchestrator))
      return answer(unchecked(toolNames([orchestrator])));
    if ("status" in project) return answer(wait(project.body.error));
    let title = "";
    if (prNumber) {
      pr = await services
        .readOpenPR(project.repository, prNumber)
        .catch(() => null);
      if (pr === null) return answer(unchecked("GitHub"));
      if (!pr) return answer(stop("Its pull request is no longer open."));
      title = `#${prNumber} · ${pr.title}`;
      if (revision && pr.headRefOid !== revision)
        return answer(stop("Its pull request has new commits."), title);
    }
    if (taskId) {
      const task = await readTask(taskId, project.repository);
      if ("kind" in task) return answer(task, title);
      title = task.title;
      if (task.completed) return answer(stop("Its task is completed."), title);
    }
    return answer({ kind: "ready" }, title);
  }

  async function checkCondition(
    condition: Condition,
    project: DuckyProject,
    catalog: Catalog,
    { afterOthers, awaitedIn }: Pick<Start, "afterOthers" | "awaitedIn"> = {},
  ): Promise<{ verdict: Verdict; title: string }> {
    const answer = (verdict: Verdict, title = "") => ({ verdict, title });
    if (condition.type === "agent") {
      const agent = catalog.agents.find((a) => a.id === condition.id);
      if (!agent)
        return answer(
          // Older plans do not say which tool has the agent.
          (awaitedIn ? silent(catalog, awaitedIn) : catalog.errors.length)
            ? unchecked(toolNames(awaitedIn ? [awaitedIn] : catalog.errors))
            : afterOthers
              ? // It finished before the owner chose to wait. Its worktree can be gone since.
                { kind: "ready" }
              : stop(
                  "The agent it waited for is gone, or its project is not in Ducky any more.",
                ),
        );
      const { title, status, updatedAt } = agent;
      if (status === "running" || status === "waiting")
        return answer(wait(), title);
      if (status === "failed")
        return answer(stop("The agent it waited for failed."), title);
      const completed = await services.orchestrators
        .find((o) => o.id === agent.orchestrator)!
        .completed(agent.id)
        .catch(() => null);
      if (completed === null)
        return answer(
          wait(
            `${orchestratorNames[agent.orchestrator]} cannot tell if the agent finished or was stopped.`,
          ),
          title,
        );
      if (completed) return answer({ kind: "ready" }, title);
      return answer(
        Date.now() - Date.parse(updatedAt) < settling
          ? wait()
          : stop(
              "The agent it waited for was stopped, or its tool has no record that it finished.",
            ),
        title,
      );
    }
    if (condition.type === "pr") {
      const pr = await services
        .readMerge(project.repository, condition.number)
        .catch(() => null);
      if (!pr) return answer(unchecked("GitHub"));
      if (pr.state === "OPEN") return answer(wait(), pr.title);
      if (pr.state === "CLOSED")
        return answer(
          stop(`#${condition.number} was closed without a merge.`),
          pr.title,
        );
      const main = await defaultBranch(git, project.sourceId).catch(
        () => undefined,
      );
      if (main === undefined) return answer(unchecked("Git"), pr.title);
      if (!main)
        return answer(
          stop(
            "origin/HEAD is not set on this Mac. Run git remote set-head origin --auto in the project.",
          ),
          pr.title,
        );
      if ("origin/" + pr.base !== main)
        return answer(
          stop(
            `#${condition.number} was merged into ${pr.base}, which is not the default branch.`,
          ),
          pr.title,
        );
      return answer(
        pr.commit
          ? { kind: "ready", commits: [pr.commit] }
          : wait("GitHub does not name the merge commit yet."),
        pr.title,
      );
    }
    const task = await readTask(condition.id, project.repository);
    if ("kind" in task) return answer(task);
    return answer(
      task.abandoned
        ? stop("The issue it waited for was closed, but not as completed.")
        : task.completed
          ? { kind: "ready" }
          : wait(),
      task.title,
    );
  }

  // Whether every step before this one is done. A step that needs the owner never stops
  // the ones that wait for it. They start once the owner solved it.
  async function checkBefore(
    { roadmap, step }: StepCondition,
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<Verdict> {
    const steps = withoutLeft(roadmaps.get(roadmap)?.steps ?? []);
    const after = steps.find((s) => s.key === step)?.after ?? [];
    const commits: string[] = [];
    let held: Verdict | undefined;
    for (const { step: key, until } of after) {
      const before = steps.find((s) => s.key === key);
      if (!before) return stop("A step that it waits for is not in the plan.");
      const { finished, pull, state, title } = before;
      if (until === "finished" ? finished : pull) {
        if (until === "finished") continue;
        const { verdict } = await checkCondition(
          { type: "pr", number: pull!.number },
          project,
          catalog,
        );
        if (verdict.kind === "ready") {
          commits.push(...(verdict.commits ?? []));
          continue;
        }
        // It was merged, and not where the next step starts. Waiting changes nothing.
        if (verdict.kind === "stopped" && state.kind === "done") return verdict;
        if (verdict.kind === "stopped" && !needsOwner(state))
          held ??= wait(verdict.reason);
        else if (verdict.kind === "waiting" && verdict.note) held ??= verdict;
      }
      held ??= wait(
        needsOwner(state) ? `“${title}” needs you first.` : undefined,
      );
    }
    return held ?? { kind: "ready", commits };
  }

  // The worktree starts from this Mac's copy of the default branch.
  async function prepare(
    { id, request }: Start,
    { sourceId }: DuckyProject,
    catalog: Catalog,
  ): Promise<Verdict> {
    // Restoring an older database brings back a plan, but not its launch.
    const again: Verdict = {
      kind: "unconfirmed",
      reason: `An agent was already started from this plan. Check ${orchestratorNames[request.orchestrator]}.`,
    };
    if (catalog.agents.some((a) => a.launchId === id)) return again;
    try {
      if ((await git.branchesOf(sourceId, launchBranch(id))).length)
        return again;
      const latest = await update(sourceId);
      return "reason" in latest ? stop(latest.reason) : { kind: "ready" };
    } catch {
      return wait("Ducky cannot get the latest default branch from GitHub.");
    }
  }

  // The launch record is the only proof of a start. True when there is one.
  function settle({ id, request }: Start) {
    const record = projects.assignment(id);
    if (!record) return false;
    if (record.status === "started") starts.started(id);
    else
      starts.setState(id, {
        kind: "unconfirmed",
        reason: `The start was not confirmed, so Ducky does not try again. Check ${orchestratorNames[request.orchestrator]}.`,
      });
    return true;
  }

  // Who works where. It needs answers, so only a plan whose condition is met asks for it.
  async function look(
    plan: Start,
    catalog: Catalog,
    { tasks: source, repository }: DuckyProject,
  ): Promise<Seen | Verdict> {
    const known = linked.get(catalog) ?? linkedAgents(catalog);
    linked.set(catalog, known);
    const found = await known.catch(() => undefined);
    if (!found) return unchecked("Git");
    const { rows, refs } = found;
    const own = planTasks(plan);
    const data = await services
      .readProjectSources(source, repository, own, {
        prNumbers: rows.flatMap((a) => a.prNumber ?? []),
        branches: rows.flatMap((a) => a.branch ?? []),
      })
      .catch(() => undefined);
    if (!data) return unchecked(trackerNames[source.tracker]);
    const { errors, prs, tasks } = data;
    // An agent can be linked to the task only by its pull request.
    if (errors.github) return unchecked("GitHub");
    // A long list always has an error, but it holds the task that Ducky asks for by its ID.
    const unread = errors[taskErrors[source.tracker]];
    const { taskId } = plan.request;
    const listed = taskId ? tasks.some((t) => t.id === taskId) : tasks.length;
    if (unread && own.length && !listed) return wait(unread);
    const sources = catalog.sources.map((s) => s.project);
    return {
      ...{ catalog, prs, tasks },
      agents: connect({ ...data, issues: [], agents: rows, sources }, refs),
    };
  }

  // Whether somebody else works on the task. It never waits, and reads the launches and
  // the workflows again, so that a click just before the start is seen.
  function checkOthers(plan: Start, seen: Seen): Verdict | undefined {
    const { afterOthers, asApproved, condition } = plan;
    const { agents, catalog } = seen;
    if (catalog.errors.length) return unchecked(toolNames(catalog.errors));
    const work: Work = {
      ...seen,
      assignments: projects.allAssignments(),
      bots: bots.list(),
      projects: projects.list(),
      runs: workflows.runs(),
    };
    const isStep = condition.type === "steps";
    const steps = isStep ? roadmaps.get(condition.roadmap)?.steps : undefined;
    // Trying a step again is the answer of the owner to an older workflow, and to a start
    // that was not confirmed before.
    const answered = asApproved
      ? work.assignments.filter(
          (a) => a.status !== "started" && a.createdAt <= plan.createdAt,
        )
      : [];
    const facts = isStep
      ? {
          ...work,
          runs: asApproved ? [] : work.runs,
          own: new Set(
            [...(steps ?? []).map((s) => s.launch), ...answered].map(
              (l) => l.requestId,
            ),
          ),
        }
      : factsFor({ ...plan, condition }, work);
    for (const id of planTasks(plan)) {
      const reason = occupiedBy(id, facts);
      if (reason)
        return isStep
          ? stop(reason)
          : afterOthers
            ? wait(reason)
            : { kind: "stopped", asks: true, reason };
      // Its agent may still work where Ducky cannot look now.
      const hidden = launchesFor(id, facts).find(
        (a) =>
          !agents.some((x) => x.id === agentIdOf(a)) &&
          ["silent", "checking"].includes(
            hiddenIn(projects, catalog, a)?.kind ?? "",
          ),
      );
      if (hidden) return unchecked(orchestratorNames[hidden.orchestrator]);
    }
  }

  // `seen` is there when nothing holds it back.
  async function judge(
    plan: Start,
    catalog: Catalog,
  ): Promise<{ verdict: Verdict; project?: DuckyProject; seen?: Seen }> {
    const met = await checkPlan(plan, catalog);
    if (met.verdict.kind !== "ready" || !met.project) return met;
    const seen = await look(plan, catalog, met.project);
    if ("kind" in seen) return { verdict: seen };
    const others = checkOthers(plan, seen);
    return others ? { verdict: others } : { ...met, seen };
  }

  async function checkPlan(
    plan: Start,
    catalog: Catalog,
  ): Promise<{ verdict: Verdict; project?: DuckyProject }> {
    if (Date.now() - Date.parse(plan.createdAt) > planLimits.days * 86_400_000)
      return { verdict: stop(`${planLimits.days} days have passed.`) };
    const { condition } = plan;
    if (condition.type === "steps") {
      // First what it waits for, because that asks the task tracker for nothing.
      const project = findLinked(projects, catalog, plan.request.projectId);
      if (!projects.list().some((p) => p.id === plan.request.projectId))
        return { verdict: stop("Its project is not in Ducky any more.") };
      if ("status" in project) return { verdict: wait(project.body.error) };
      const before = await checkBefore(condition, project, catalog);
      if (before.kind !== "ready") return { verdict: before };
      const work = await checkWork(plan.request, catalog);
      if (work.verdict.kind !== "ready") return { verdict: work.verdict };
      return { verdict: before, project: work.project };
    }
    const { verdict, project } = await checkWork(plan.request, catalog);
    if (verdict.kind !== "ready" || !project) return { verdict };
    const found = await checkCondition(condition, project, catalog, plan);
    return { verdict: found.verdict, project };
  }

  // Undefined once it started.
  async function advance(
    plan: Start,
    first: Catalog,
  ): Promise<Verdict | undefined> {
    const early = await judge(plan, first);
    if (early.verdict.kind !== "ready" || !early.project) return early.verdict;
    const { sourceId } = early.project;
    const place = { id: plan.id, owner: plan.id, sourceId };
    const held = slots.held(first, place);
    if (held) return queue(plan, held);
    const prepared = await prepare(plan, early.project, first);
    if (prepared.kind !== "ready") return prepared;
    // A long task list can also take minutes, so the start finds it ready.
    services.forgetTasks(early.project.tasks, early.project.repository);
    try {
      await services.readProjectSources(
        early.project.tasks,
        early.project.repository,
      );
    } catch {
      return unchecked(trackerNames[early.project.tasks.tracker]);
    }
    // Only what is true after these waits counts.
    const checkedAt = Date.now();
    const catalog = await directory();
    const { verdict, project, seen } = await judge(plan, catalog);
    if (verdict.kind !== "ready" || !project || !seen) return verdict;
    const main = await defaultBranch(git, project.sourceId).catch(
      () => undefined,
    );
    if (main === undefined) return unchecked("Git");
    for (const commit of verdict.commits ?? [])
      if (!(main && (await git.contains(project.sourceId, main, commit))))
        return wait("The merge is not in the default branch on GitHub yet.");
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait("Ducky is restarting for an update.");
    try {
      let full: Held | undefined;
      let late: string | undefined;
      let others: Verdict | undefined;
      // Two new worktrees at once can fail on the lock of the Git config.
      const { status, body } = await alone("start " + project.sourceId, () =>
        start(plan.request, catalog, {
          planned: true,
          asApproved: plan.asApproved,
          approvedBot: true,
          approvedSteps: true,
          gate: () => {
            full = slots.held(catalog, place);
            late =
              full?.note ??
              (Date.now() - checkedAt > fresh
                ? "The start took too long, so Ducky checks again."
                : undefined);
            others = checkOthers(plan, seen);
            return (
              late ??
              (starts.get(plan.id)
                ? others && "The task is taken."
                : "This plan was cancelled.")
            );
          },
        }),
      );
      if (settle(plan)) return;
      if (full) return queue(plan, full);
      if (late) return wait(late);
      if (others) return others;
      const error = "error" in body ? body.error : "The start was refused.";
      return status === 502 ? wait(error) : stop(error);
    } catch {
      return settle(plan) ? undefined : unchecked("everything it needs");
    } finally {
      release();
    }
  }

  const turn = <T>(id: string, work: () => Promise<T>) =>
    alone("plan " + id, work);

  async function create({
    request,
    condition,
    replaces,
  }: Extract<PlanRequest, { type: "create" }>) {
    const id = request.requestId;
    if (!canPlan(request.profile))
      return failure(
        400,
        `“${profileOf(request.profile).job}” can push, so it cannot be planned.`,
      );
    if (request.existingAgentId)
      return failure(400, "Only a new agent can be planned.");
    if (request.worktreeId)
      return failure(400, "A planned agent always gets a new worktree.");
    if (!request.account) return failure(400, "Choose an account.");
    if (
      condition.type === "task"
        ? condition.id === request.taskId
        : condition.type === "pr" && condition.number === request.prNumber
    )
      return failure(
        400,
        "An agent cannot wait for the work that it is given.",
      );
    // The answer to an earlier request may have been lost.
    const same = plans.get(id);
    if (same)
      return JSON.stringify([same.request, same.condition]) ===
        JSON.stringify([request, condition])
        ? { status: 200, body: { ok: true } }
        : failure(409, "This launch ID was already used.");
    if (projects.assignment(id))
      return failure(409, "This launch ID was already used.");
    const catalog = await directory();
    // A plan that is changed keeps its bot as it was, also after the bot changed.
    const old = replaces ? plans.get(replaces)?.request : undefined;
    const checked = await start(request, catalog, {
      check: true,
      approvedBot:
        old?.profile === request.profile &&
        JSON.stringify(old.bot) === JSON.stringify(request.bot),
    });
    if (checked.status !== 200) return checked;
    if (
      condition.type === "agent" &&
      catalog.agents.some((a) => a.id === condition.id && a.chat)
    )
      return failure(
        409,
        "This agent is the conversation of a project. Choose something else to wait for.",
      );
    const work = await checkWork(request, catalog);
    const refuse = (verdict: Verdict) =>
      verdict.kind === "waiting"
        ? failure(502, verdict.note + " Try again.")
        : failure(409, "reason" in verdict ? verdict.reason : "");
    if (work.verdict.kind !== "ready" || !work.project)
      return refuse(work.verdict);
    const found = await checkCondition(condition, work.project, catalog);
    if (found.verdict.kind === "ready")
      return failure(409, "This is already done. Start the agent now.");
    if (found.verdict.kind !== "waiting" || found.verdict.note)
      return refuse(found.verdict);
    const awaitedIn =
      condition.type === "agent"
        ? catalog.agents.find((a) => a.id === condition.id)?.orchestrator
        : undefined;
    if (condition.type === "agent" && awaitedIn) {
      const readable = await services.orchestrators
        .find((o) => o.id === awaitedIn)!
        .completed(condition.id)
        .then(
          () => true,
          () => false,
        );
      if (!readable)
        return failure(
          409,
          `${orchestratorNames[awaitedIn]} cannot tell if this agent finishes or is stopped. Choose something else to wait for.`,
        );
    }
    const { pr } = work;
    const { repository, tasks: source } = work.project;
    // Only the tasks. The agents of the project would need a Git call each.
    const { tasks } = pr
      ? await services.readProjectSources(source, repository)
      : { tasks: [] };
    // Nothing below waits, so two requests cannot both take the last place.
    if (replaces && (!plans.get(replaces) || projects.assignment(replaces)))
      return failure(
        409,
        "The plan that you changed is gone or already started. Check Overview.",
      );
    if (starts.list().length - (replaces ? 1 : 0) >= planLimits.planned)
      return failure(
        409,
        `${planLimits.planned} agents are already planned. Cancel one first.`,
      );
    if (plans.get(id)) return failure(409, "This launch ID was already used.");
    plans.add(
      {
        id,
        title: work.title,
        awaited: found.title,
        condition,
        awaitedIn,
        request,
        // The list can miss a task that the pull request names.
        taskIds: pr && [
          ...new Set([
            ...(pr.taskIds ?? []),
            ...tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
          ]),
        ],
        createdAt: new Date().toISOString(),
        state: { kind: "waiting" },
      },
      replaces,
    );
    return { status: 200, body: { ok: true } };
  }

  // A click. It needs no condition, no free place and no switch.
  async function startNow(id: string, askedAt: string) {
    const plan = plans.get(id);
    if (!plan)
      return failure(404, "This plan was cancelled or already started.");
    if (settle(plan) || plan.state.kind === "unconfirmed")
      return failure(
        409,
        `An agent may already have started from this plan. Check ${orchestratorNames[plan.request.orchestrator]}.`,
      );
    const catalog = await directory();
    const project = findLinked(projects, catalog, plan.request.projectId);
    if ("status" in project) return project;
    const prepared = await prepare(plan, project, catalog);
    if (prepared.kind === "waiting") return failure(502, prepared.note!);
    if (prepared.kind !== "ready") {
      if (prepared.kind === "unconfirmed") plans.setState(id, prepared);
      return failure(409, prepared.reason);
    }
    try {
      return await alone("start " + project.sourceId, () =>
        start(plan.request, catalog, {
          asApproved: true,
          approvedBot: true,
          approvedSteps: true,
          askedAt,
          gate: () => (plans.get(id) ? undefined : "This plan was cancelled."),
        }),
      );
    } finally {
      settle(plan);
    }
  }

  // The answer to a plan that asks. It starts nothing.
  function waitForOthers(id: string) {
    const plan = plans.get(id);
    if (!plan)
      return failure(404, "This plan was cancelled or already started.");
    const { afterOthers, state } = plan;
    if (state.kind === "stopped" && state.asks)
      plans.wait(id, { kind: "waiting", note: state.reason });
    // A second click finds the plan as the first one left it.
    else if (!afterOthers || state.kind !== "waiting")
      return failure(409, "This plan does not ask for a choice any more.");
    return { status: 200, body: { ok: true } };
  }

  return {
    async tick() {
      const list = starts.list();
      // A start counts until Ducky saw its agent at rest, also without a plan.
      if (!list.length && !slots.inUse()) return;
      const catalog = await directory();
      slots.settle(catalog);
      await Promise.all(
        list.map(({ id }) =>
          turn(id, async () => {
            const plan = starts.get(id);
            if (!plan || settle(plan) || plan.state.kind !== "waiting") return;
            const next = await advance(plan, catalog);
            if (next && next.kind !== "ready")
              starts.setState(id, ranked(plan, next));
          }),
        ),
      );
    },
    async handle(value: PlanRequest) {
      const askedAt = new Date().toISOString();
      switch (value.type) {
        case "create":
          return create(value);
        case "start":
          return turn(value.id, () => startNow(value.id, askedAt));
        case "wait":
          return turn(value.id, async () => waitForOthers(value.id));
        case "cancel": {
          const plan = plans.get(value.id);
          if (
            plan &&
            plan.state.kind !== "unconfirmed" &&
            projects.assignment(value.id)
          )
            return failure(409, "This agent is already starting.");
          if (!plan && projects.assignment(value.id)?.status === "started")
            return failure(409, "This agent already started. Stop it instead.");
          plans.remove(value.id);
          return { status: 200, body: { ok: true } };
        }
        case "pause":
          plans.pause(value.paused);
          return { status: 200, body: { ok: true } };
      }
    },
  };
}
