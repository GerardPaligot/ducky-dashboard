import { sep } from "node:path";
import { justLaunched, launchBranch } from "../shared/launch.ts";
import { canPlan, planLimits } from "../shared/plans.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import {
  type Condition,
  type Plan,
  type PlanRequest,
  type PlanState,
} from "../shared/schema/plans.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { trackerNames, trackerOf } from "../shared/tasks.ts";
import { launch, type Planning } from "./launch.ts";
import { toolNames } from "./messages.ts";
import {
  contains,
  defaultBranch,
  fetchDefault,
  hasBranch,
  type Catalog,
} from "./orchestrators/index.ts";
import { type Projects, type Services } from "./services.ts";
import { RestrictedTask, UnknownAsanaSource } from "./sources/asana.ts";
import { IssueProblem } from "./sources/github-issues.ts";
import { type Bots } from "./storage/bots.ts";
import { type Plans } from "./storage/plans.ts";
import { alone } from "./worktrees.ts";

// `commit` is a merge that the new worktree must contain.
type Verdict = PlanState | { kind: "ready"; commit?: string };

const wait = (note?: string): Verdict => ({ kind: "waiting", note });
const stop = (reason: string): Verdict => ({ kind: "stopped", reason });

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
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
) {
  // The fetches that did not begin yet. Plans that are ready together share one,
  // and Git refuses two at the same time.
  const queued = new Map<string, ReturnType<typeof fetchDefault>>();
  function update(sourceId: string) {
    const known = queued.get(sourceId);
    if (known) return known;
    const next = alone("fetch " + sourceId, () => {
      queued.delete(sourceId);
      return fetchDefault(sourceId);
    });
    queued.set(sourceId, next);
    return next;
  }

  const start = (value: ApprovedLaunch, catalog: Catalog, how: Planning) =>
    launch(
      services,
      projects,
      bots,
      catalog,
      directory,
      projectSnapshot,
      value,
      how,
    );

  const silent = (catalog: Catalog, tool: OrchestratorId) =>
    catalog.errors.includes(tool) || catalog.absent.includes(tool);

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
  ): Promise<{ verdict: Verdict; title: string; project?: DuckyProject }> {
    const { orchestrator, taskId, prNumber, revision } = request;
    const project = projects
      .visible(catalog.sources.map((d) => d.project))
      .find((p) => p.id === request.projectId);
    const answer = (verdict: Verdict, title = "") => ({
      verdict,
      title,
      project,
    });
    if (!projects.list().some((p) => p.id === request.projectId))
      return answer(stop("Its project is hidden."));
    if (silent(catalog, orchestrator))
      return answer(unchecked(toolNames([orchestrator])));
    if (!project)
      return answer(
        wait("Ducky cannot find the workspace of its project, or its origin."),
      );
    let title = "";
    if (prNumber) {
      const pr = await services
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
    awaitedIn?: OrchestratorId,
  ): Promise<{ verdict: Verdict; title: string }> {
    const answer = (verdict: Verdict, title = "") => ({ verdict, title });
    if (condition.type === "agent") {
      const agent = catalog.agents.find((a) => a.id === condition.id);
      if (!agent)
        return answer(
          awaitedIn && silent(catalog, awaitedIn)
            ? unchecked(toolNames([awaitedIn]))
            : stop(
                "The agent it waited for is gone, or its project is hidden.",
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
      const main = await defaultBranch(project.sourceId);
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
          ? { kind: "ready", commit: pr.commit }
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

  // The worktree starts from this Mac's copy of the default branch.
  async function prepare(
    { id, request }: Plan,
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
      if (await hasBranch(sourceId, launchBranch(id))) return again;
      const latest = await update(sourceId);
      return "reason" in latest ? stop(latest.reason) : { kind: "ready" };
    } catch {
      return wait("Ducky cannot get the latest default branch from GitHub.");
    }
  }

  // The launch record is the only proof of a start. True when there is one.
  function settle({ id, request }: Plan) {
    const record = projects.assignment(id);
    if (!record) return false;
    if (record.status === "started") plans.remove(id);
    else
      plans.setState(id, {
        kind: "unconfirmed",
        reason: `The start was not confirmed, so Ducky does not try again. Check ${orchestratorNames[request.orchestrator]}.`,
      });
    return true;
  }

  // Whether an agent that Ducky started by itself still takes a place.
  function busy(record: Assignment, catalog: Catalog) {
    const { requestId, agentId, workspaceId, orchestrator } = record;
    // Every chat in the same Orca worktree has the same launch ID.
    const agents = catalog.agents.filter(
      (a) => a.id === agentId || a.launchId === requestId,
    );
    if (agents.some((a) => ["running", "waiting"].includes(a.status)))
      return true;
    if (agents.some((a) => !agentId || a.id === agentId)) return false;
    // Agents of hidden projects are only here.
    if (
      workspaceId &&
      catalog.working.some(
        (path) => path === workspaceId || path.startsWith(workspaceId + sep),
      )
    )
      return true;
    if (silent(catalog, orchestrator)) return !record.ended;
    return justLaunched(record) || (!agentId && !!plans.get(requestId));
  }

  // What holds back every start, however ready the plan is.
  const held = (catalog: Catalog, id: string) =>
    plans.paused()
      ? "Planned starts are paused in Settings."
      : projects.planned().filter((a) => a.requestId !== id && busy(a, catalog))
            .length >= planLimits.running
        ? `${planLimits.running} planned agents are running, or cannot be checked.`
        : undefined;

  async function judge(
    plan: Plan,
    catalog: Catalog,
  ): Promise<{ verdict: Verdict; project?: DuckyProject }> {
    if (Date.now() - Date.parse(plan.createdAt) > planLimits.days * 86_400_000)
      return { verdict: stop(`${planLimits.days} days have passed.`) };
    const { verdict, project } = await checkWork(plan.request, catalog);
    if (verdict.kind !== "ready" || !project) return { verdict };
    const found = await checkCondition(
      plan.condition,
      project,
      catalog,
      plan.awaitedIn,
    );
    return { verdict: found.verdict, project };
  }

  // Undefined once it started.
  async function advance(
    plan: Plan,
    first: Catalog,
  ): Promise<Verdict | undefined> {
    const early = await judge(plan, first);
    if (early.verdict.kind !== "ready" || !early.project) return early.verdict;
    const note = held(first, plan.id);
    if (note) return wait(note);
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
    const { verdict, project } = await judge(plan, catalog);
    if (verdict.kind !== "ready" || !project) return verdict;
    const main = await defaultBranch(project.sourceId);
    if (
      verdict.commit &&
      !(main && (await contains(project.sourceId, main, verdict.commit)))
    )
      return wait("The merge is not in the default branch on GitHub yet.");
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait("Ducky is restarting for an update.");
    try {
      let late: string | undefined;
      // Two new worktrees at once can fail on the lock of the Git config.
      const { status, body } = await alone("start " + project.sourceId, () =>
        start(plan.request, catalog, {
          planned: true,
          approvedBot: true,
          gate: () => {
            late =
              held(catalog, plan.id) ??
              (Date.now() - checkedAt > fresh
                ? "The start took too long, so Ducky checks again."
                : undefined);
            return (
              late ??
              (plans.get(plan.id) ? undefined : "This plan was cancelled.")
            );
          },
        }),
      );
      if (settle(plan)) return;
      if (late) return wait(late);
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
    // It would start from the commit of the comparison, not from the latest one.
    if (request.comparison)
      return failure(400, "An agent of a comparison cannot be planned.");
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
    // Nothing below waits, so two requests cannot both take the last place.
    if (replaces && (!plans.get(replaces) || projects.assignment(replaces)))
      return failure(
        409,
        "The plan that you changed is gone or already started. Check Overview.",
      );
    if (plans.list().length - (replaces ? 1 : 0) >= planLimits.planned)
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
    const project = projects
      .visible(catalog.sources.map((d) => d.project))
      .find((p) => p.id === plan.request.projectId);
    if (!project)
      return failure(
        409,
        projects.list().some((p) => p.id === plan.request.projectId)
          ? "Ducky cannot find the workspace of its project, or its origin."
          : "Select its project in Settings first.",
      );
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
          askedAt,
          gate: () => (plans.get(id) ? undefined : "This plan was cancelled."),
        }),
      );
    } finally {
      settle(plan);
    }
  }

  return {
    async tick() {
      const list = plans.list();
      // A start counts until Ducky saw its agent at rest, also without a plan.
      if (!list.length && projects.planned().every((a) => a.ended)) return;
      const catalog = await directory();
      for (const record of projects.planned()) {
        const ended = !busy(record, catalog);
        if (!silent(catalog, record.orchestrator) && ended !== !!record.ended)
          projects.confirm({ ...record, ended });
      }
      await Promise.all(
        list.map(({ id }) =>
          turn(id, async () => {
            const plan = plans.get(id);
            if (!plan || settle(plan) || plan.state.kind !== "waiting") return;
            const next = await advance(plan, catalog);
            if (next && next.kind !== "ready") plans.setState(id, next);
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
