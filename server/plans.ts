import { hasCode } from "../shared/tasks.ts";
import { firstOf, launchBranch } from "../shared/launch.ts";
import { agentIdOf } from "../shared/launches.ts";
import { linksTask } from "../shared/links.ts";
import {
  factsFor,
  launchesFor,
  occupiedBy,
  planTasks,
  type Work,
} from "../shared/occupied.ts";
import { canPlan, planDays } from "../shared/plans.ts";
import { type Agent } from "../shared/schema/agents.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import {
  type Condition,
  type PlanRequest,
  type PlanState,
} from "../shared/schema/plans.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import {
  pausedReason,
  resumedAt,
  toolOff,
  usesTool,
} from "../shared/services.ts";
import { codeName, codeOf, tasksIn, tasksOf } from "../services/index.ts";
import { endOf } from "./completions.ts";
import { type Agents } from "./agents.ts";
import { waitingDesigns } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { type Planning } from "./launch-planning.ts";
import { findLinked, hiddenIn, seenBy } from "./linked.ts";
import { toolNames, unanswered } from "./messages.ts";
import {
  defaultBranch,
  fetchDefault,
  type Catalog,
  type Directory,
} from "./orchestrators/index.ts";
import { needsOwner, withoutLeft } from "../shared/roadmaps.ts";
import { readOthers, type Seen as Others } from "./others.ts";
import { errorIn } from "./route.ts";
import { type Projects, type Services } from "./services.ts";
import { heldUntil, silent, type Held, type Slots } from "./slots.ts";
import { NotThere, Withheld } from "./sources/roles.ts";
import { atMost } from "./sources/cache.ts";
import { createStarts, type Start, type StepCondition } from "./starts.ts";
import { type Bots } from "./storage/bots.ts";
import { type Completions } from "./storage/completions.ts";
import { type Designs } from "./storage/designs.ts";
import { type Plans } from "./storage/plans.ts";
import { type Roadmaps } from "./storage/roadmaps.ts";
import { type Workflows } from "./storage/workflows.ts";
import { alone } from "./worktrees.ts";

// `commits` are the merges that the new worktree must contain.
type Verdict = PlanState | { kind: "ready"; commits?: string[] };

const wait = (note?: string): Verdict => ({ kind: "waiting", note });
const stop = (reason: string): Verdict => ({ kind: "stopped", reason });

// What the tools and the trackers said about who works where.
type Seen = Others & { catalog: Catalog };

// Ready but for a place. It keeps its rank until it starts.
const queue = ({ state }: Start, { account, by, note }: Held): Verdict => {
  const since =
    (state.kind === "waiting" && state.queue?.since) ||
    new Date().toISOString();
  return { kind: "waiting", note, queue: { since, by, account } };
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

const heldOf = ({ state }: Start) => ({
  state,
  heldUntil: state.kind === "waiting" ? state.heldUntil : undefined,
});

// Keeps until when its account held it back, whatever holds it back now. A plan that asks
// can wait again.
function withHold(plan: Start, next: PlanState): PlanState {
  if (
    next.kind === "unconfirmed" ||
    (next.kind === "stopped" && !next.asks) ||
    (next.kind === "waiting" && next.queue?.account)
  )
    return next;
  const until = heldUntil(heldOf(plan), Date.now());
  return until ? { ...next, heldUntil: new Date(until).toISOString() } : next;
}

const failure = (status: number, error: string) => ({
  status,
  body: { error },
});

// A tool can report an agent at rest just before it records how the turn ended.
const settling = 60_000;

// How often Ducky reads what a plan works on while the agent before it still works.
const checkedEvery = 5 * 60_000;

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
  // Starts an agent, and first the design of its task if it has a designer.
  begin: DesignEngine["start"],
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: Directory,
  fillReview: (requestId: string, prompt: string, runId: string) => string,
  fillEnd: NonNullable<Planning["fillEnd"]>,
  completions: Completions,
) {
  const { git } = services;
  const starts = createStarts({ plans, roadmaps });
  const unchecked = (name: string) => wait(`Ducky cannot check ${name}.`);
  const unreadCode = ({ repository }: DuckyProject) =>
    wait(unanswered(services, codeOf(repository)));
  // The fetches that did not begin yet. Plans that are ready together share one,
  // and Git refuses two at the same time.
  const queued = new Map<string, ReturnType<typeof fetchDefault>>();
  function update({ sourceId, ...project }: DuckyProject) {
    const known = queued.get(sourceId);
    if (known) return known;
    const next = alone("fetch " + sourceId, () => {
      queued.delete(sourceId);
      return fetchDefault(git, sourceId, hasCode(project));
    });
    queued.set(sourceId, next);
    return next;
  }

  // The plans that are ready together share one look at the agents too.
  const linked = new WeakMap<Catalog, ReturnType<Agents["linkedAgents"]>>();

  // And what the services say, also a failure. The check just before a start has a
  // new catalog, so it asks again, and does not wait behind the questions of the others.
  const newLook = () => ({
    answers: new Map<string, Promise<unknown>>(),
    run: atMost(8, (read: () => Promise<unknown>) => read()),
  });
  const looks = new WeakMap<Catalog, ReturnType<typeof newLook>>();
  function once<T>(catalog: Catalog, asked: unknown[], read: () => Promise<T>) {
    const look = looks.get(catalog) ?? newLook();
    looks.set(catalog, look);
    const key = JSON.stringify(asked);
    const answer = look.answers.get(key) ?? look.run(read);
    look.answers.set(key, answer);
    return answer as Promise<T>;
  }

  // The answers for the plans whose agent before them still works. Nothing starts from
  // them, so they stay for some minutes, also a failure.
  let early: { catalog: Catalog; at: number } | undefined;
  function answersFor({ condition }: Start, catalog: Catalog) {
    const status =
      condition.type === "agent"
        ? catalog.agents.find((a) => a.id === condition.id)?.status
        : undefined;
    if (status !== "running" && status !== "waiting") return catalog;
    if (!early || Date.now() - early.at >= checkedEvery)
      early = { catalog, at: Date.now() };
    return early.catalog;
  }

  const start = (value: ApprovedLaunch, catalog: Catalog, how: Planning) =>
    begin(value, catalog, { ...how, fillReview });

  // Two new worktrees at once can fail on the lock of the Git config. A designer waits for
  // its turn itself, once Ducky knows the file of its design.
  const inTurn = <T>(
    { designer }: ApprovedLaunch,
    sourceId: string,
    work: () => Promise<T>,
  ) => (designer ? work() : alone("start " + sourceId, work));

  async function readTask(id: string, repository: string, catalog: Catalog) {
    try {
      return await once(catalog, ["task", id, repository], () =>
        services.readTaskDetail(id, repository),
      );
    } catch (error) {
      if (error instanceof Withheld) return stop(error.message);
      if (error instanceof NotThere)
        return stop(`A task is no longer in ${tasksOf(id).name}.`);
      return wait(unanswered(services, tasksOf(id)));
    }
  }

  // Whether the work itself still makes sense, whatever it waits for.
  async function checkWork(
    request: ApprovedLaunch,
    catalog: Catalog,
    // Whose answers of the services are recent enough.
    answers = catalog,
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
    const linked = projects.list().find((p) => p.id === request.projectId);
    if (!linked) return answer(stop("Its project is not in Ducky any more."));
    if (!usesTool(linked, orchestrator))
      return answer(stop(toolOff(orchestrator, linked)));
    if (silent(catalog, orchestrator))
      return answer(unchecked(toolNames([orchestrator])));
    if ("status" in project) return answer(wait(project.body.error));
    let title = "";
    if (prNumber) {
      pr = await once(answers, ["open", project.repository, prNumber], () =>
        services.readOpenPR(project.repository, prNumber),
      ).catch(() => null);
      if (pr === null) return answer(unreadCode(project));
      if (!pr) return answer(stop("Its pull request is no longer open."));
      title = `#${prNumber} · ${pr.title}`;
      if (revision && pr.headRefOid !== revision)
        return answer(stop("Its pull request has new commits."), title);
    }
    if (taskId) {
      const task = await readTask(taskId, project.repository, answers);
      if ("kind" in task) return answer(task, title);
      title = task.title;
      if (task.completed) return answer(stop("Its task is completed."), title);
    }
    return answer({ kind: "ready" }, title);
  }

  // Whether the work of an agent that writes code has a pull request, in any state. Undefined
  // when the code service does not answer.
  async function hasPull(
    { projectId, requestId }: Assignment,
    { branch, prNumber }: Agent,
    catalog: Catalog,
  ) {
    const run = workflows.run(requestId);
    if (prNumber || run?.pull || run?.done?.includes("code")) return true;
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return false;
    const names = [
      ...new Set(["ducky/" + requestId, ...(branch ? [branch] : [])]),
    ];
    const found = await once(
      catalog,
      ["pulls", project.repository, names],
      () =>
        Promise.all(services.readOutcomes(project.repository, names).values()),
    ).catch(() => undefined);
    return found?.flat().some((p) => !p.isCrossRepository);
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
          // Older plans do not say which tool has the agent.
          (awaitedIn ? silent(catalog, awaitedIn) : catalog.errors.length)
            ? unchecked(toolNames(awaitedIn ? [awaitedIn] : catalog.errors))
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
      if (completed) {
        // It can have ended with a question, or without what its task asked for.
        // Its last task counts, which can have come in a message.
        const launch = projects
          .allAssignments()
          .filter(
            (a) =>
              agentIdOf(a) === agent.id && completions.wasAsked(a.requestId),
          )
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .at(-1);
        const ending =
          launch && endOf({ completions, projects }, launch.requestId);
        if (ending?.kind === "needsYou")
          return answer(
            wait("The agent it waits for did not finish. It needs you."),
            title,
          );
        if (ending?.kind === "open") return answer(wait(), title);
        // One that writes code ends with a pull request, or says that nothing has to change.
        if (launch && !ending) {
          const opened = await hasPull(launch, agent, catalog);
          if (opened === undefined) return answer(unreadCode(project), title);
          if (!opened)
            return answer(
              wait(
                "The agent it waits for ended without a pull request, and did not say that it finished.",
              ),
              title,
            );
        }
        return answer({ kind: "ready" }, title);
      }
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
      const { number } = condition;
      const pr = await once(
        catalog,
        ["merge", project.repository, number],
        () => services.readMerge(project.repository, number),
      ).catch(() => null);
      if (!pr) return answer(unreadCode(project));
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
          : wait(
              `${codeName(project.repository)} does not name the merge commit yet.`,
            ),
        pr.title,
      );
    }
    const task = await readTask(condition.id, project.repository, catalog);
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
    const merges: number[] = [];
    let held: Verdict | undefined;
    for (const { step: key, until } of after) {
      const before = steps.find((s) => s.key === key);
      if (!before) return stop("A step that it waits for is not in the plan.");
      const { finished, pull, state, title } = before;
      if (until === "finished" && finished) continue;
      const run = workflows.run(before.launch.requestId);
      // The owner merges such work, or says that it is done, and nothing names its commit.
      if (until === "merged" && run?.next.local?.stays && run.local?.done)
        continue;
      if (until === "merged" && state.kind === "done" && pull)
        merges.push(pull.number);
      else
        held ??= wait(
          needsOwner(state) ? `“${title}” needs you first.` : undefined,
        );
    }
    // Before the code service is asked, or a long plan would ask for each step that
    // waits.
    if (held) return held;
    const commits: string[] = [];
    for (const number of merges) {
      const { verdict } = await checkCondition(
        { type: "pr", number },
        project,
        catalog,
      );
      if (verdict.kind !== "ready") return verdict;
      commits.push(...(verdict.commits ?? []));
    }
    return { kind: "ready", commits };
  }

  // The worktree starts from this Mac's copy of the default branch.
  async function prepare(
    { id, request }: Start,
    home: DuckyProject,
    catalog: Catalog,
  ): Promise<Verdict> {
    const { sourceId } = home;
    // Restoring an older database brings back a plan, but not its launch.
    const again: Verdict = {
      kind: "unconfirmed",
      reason: `An agent was already started from this plan. Check ${orchestratorNames[request.orchestrator]}.`,
    };
    const ids = [id, request.designer?.requestId];
    if (catalog.agents.some((a) => a.launchId && ids.includes(a.launchId)))
      return again;
    try {
      if ((await git.branchesOf(sourceId, launchBranch(id))).length)
        return again;
      const latest = await update(home);
      return "reason" in latest ? stop(latest.reason) : { kind: "ready" };
    } catch {
      return wait(
        hasCode(home)
          ? `Ducky cannot get the latest default branch from ${codeName()}.`
          : "Ducky cannot read the default branch of the folder.",
      );
    }
  }

  // The launch record is the only proof of a start. True when there is one.
  function settle({ id, request }: Start) {
    const record = projects.assignment(firstOf(request).requestId);
    if (!record) return false;
    if (record.status === "started") starts.started(id);
    else
      starts.setState(id, {
        kind: "unconfirmed",
        reason: `The start was not confirmed, so Ducky does not try again. Check ${orchestratorNames[request.orchestrator]}.`,
      });
    return true;
  }

  // Who works where. It costs a read of the code service, so only a plan that has a place
  // asks.
  async function look(
    plan: Start,
    catalog: Catalog,
    project: DuckyProject,
  ): Promise<Seen | Verdict> {
    const known = linked.get(catalog) ?? linkedAgents(catalog);
    linked.set(catalog, known);
    const found = await readOthers(
      ...[services, known, catalog, project, planTasks(plan)],
      plan.request.taskId,
    );
    return "unread" in found ? wait(found.unread) : { ...found, catalog };
  }

  // Whether somebody else works on the task. It never waits, and reads the launches and
  // the workflows again, so that a click just before the start is seen.
  function checkOthers(plan: Start, seen: Seen): Verdict | undefined {
    const { afterOthers, asApproved, condition } = plan;
    const { agents, catalog } = seen;
    const work: Work = {
      ...seen,
      publications: projects.publications(),
      assignments: projects.allAssignments(),
      bots: bots.list(),
      projects: projects.list(),
      runs: workflows.runs(),
      designs: waitingDesigns({ designs, projects }),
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
            [
              ...(steps ?? []).flatMap(({ launch }) => [
                launch,
                ...(launch.designer ? [launch.designer] : []),
              ]),
              ...answered,
            ].map((l) => l.requestId),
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

  async function findOthers(
    plan: Start,
    catalog: Catalog,
    project: DuckyProject,
  ): Promise<{ others: Verdict } | { seen: Seen }> {
    const seen = await look(plan, catalog, project);
    if ("kind" in seen) return { others: seen };
    const others = checkOthers(plan, seen);
    return others ? { others } : { seen };
  }

  // What holds it back, except the limits and who else is on its task.
  async function checkPlan(
    plan: Start,
    catalog: Catalog,
  ): Promise<{ verdict: Verdict; project?: DuckyProject }> {
    const { afterOthers, condition, createdAt, idleSince = createdAt } = plan;
    const now = Date.now();
    const linked = projects.list().find((p) => p.id === plan.request.projectId);
    // Even one that waits for an agent starts from the code and reads its tasks.
    const paused = linked && pausedReason(linked, "code", "tasks");
    if (paused) return { verdict: wait(paused) };
    const since = Math.max(
      Date.parse(idleSince),
      heldUntil(heldOf(plan), now),
      linked ? resumedAt(linked) : 0,
    );
    if (now - since > planDays * 86_400_000)
      return { verdict: stop(`${planDays} days have passed.`) };
    // Somebody can be on its task where Ducky cannot look now.
    const { errors } = linked ? seenBy(linked, catalog) : catalog;
    const sure = (verdict: Verdict) =>
      verdict.kind === "ready" && errors.length
        ? unchecked(toolNames(errors))
        : verdict;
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
      return { verdict: sure(before), project: work.project };
    }
    const { verdict, project } = await checkWork(
      plan.request,
      catalog,
      answersFor(plan, catalog),
    );
    if (verdict.kind !== "ready" || !project) return { verdict };
    // It was met before the owner chose to wait for the others, and what happened since
    // does not count. Only a merge is read again, for its commit.
    if (afterOthers && condition.type !== "pr")
      return { verdict: sure({ kind: "ready" }), project };
    const found = await checkCondition(
      condition,
      project,
      catalog,
      plan.awaitedIn,
    );
    return { verdict: sure(found.verdict), project };
  }

  // Undefined once it started.
  async function advance(
    plan: Start,
    first: Catalog,
  ): Promise<Verdict | undefined> {
    const early = await checkPlan(plan, first);
    if (early.verdict.kind !== "ready" || !early.project) return early.verdict;
    const { sourceId } = early.project;
    const starting = firstOf(plan.request);
    const place = {
      ...{ id: starting.requestId, launcher: starting },
      ...{ owner: plan.id, sourceId },
    };
    const held = slots.held(first, place);
    if (held) return queue(plan, held);
    // This one can wait for hours, so it does not get the default branch and the tasks
    // again at each check.
    if (plan.afterOthers) {
      const now = await findOthers(plan, first, early.project);
      if ("others" in now) return now.others;
    }
    const prepared = await prepare(plan, early.project, first);
    if (prepared.kind !== "ready") return prepared;
    // A long task list can also take minutes, so the start finds it ready.
    const { repository, tasks } = early.project;
    try {
      await once(first, ["tasks", tasks, repository], () => {
        services.forgetTasks(tasks, repository);
        return services.readProjectSources(tasks, repository);
      });
    } catch {
      return wait(unanswered(services, tasksIn(tasks)));
    }
    // Only what is true after these waits counts.
    const checkedAt = Date.now();
    const catalog = await directory();
    const { verdict, project } = await checkPlan(plan, catalog);
    if (verdict.kind !== "ready" || !project) return verdict;
    const found = await findOthers(plan, catalog, project);
    if ("others" in found) return found.others;
    const { seen } = found;
    const main = await defaultBranch(git, project.sourceId).catch(
      () => undefined,
    );
    if (main === undefined) return unchecked("Git");
    for (const commit of verdict.commits ?? [])
      if (!(main && (await git.contains(project.sourceId, main, commit))))
        return wait(
          `The merge is not in the default branch on ${codeName(project.repository)} yet.`,
        );
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait("Ducky is restarting for an update.");
    try {
      let full: Held | undefined;
      let late: string | undefined;
      let others: Verdict | undefined;
      const answer = await inTurn(plan.request, project.sourceId, () =>
        start(plan.request, catalog, {
          ...{ planned: true, always: plan.always },
          ...{ rules: plan.rules, corrects: plan.corrects },
          asApproved: plan.asApproved,
          readyAt:
            plan.state.kind === "waiting" ? plan.state.queue?.since : undefined,
          ...{ approvedBot: true, approvedSteps: true },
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
      if (services.limits.held(codeOf(project.repository)))
        return unreadCode(project);
      const error = errorIn(answer) ?? "The start was refused.";
      return answer.status === 502 ? wait(error) : stop(error);
    } catch {
      if (settle(plan)) return;
      return services.limits.held(codeOf(project.repository))
        ? unreadCode(project)
        : unchecked("everything it needs");
    } finally {
      release();
    }
  }

  const hasStarted = (request: ApprovedLaunch) =>
    !!projects.assignment(firstOf(request).requestId);

  const turn = <T>(id: string, work: () => Promise<T>) =>
    alone("plan " + id, work);

  async function create({
    request,
    always,
    condition,
    replaces,
  }: Extract<PlanRequest, { type: "create" }>) {
    const id = request.requestId;
    if (!canPlan(request.profile))
      return failure(
        400,
        `“${profileOf(request.profile).use}” can push, so it cannot be planned.`,
      );
    if (request.existingAgentId)
      return failure(400, "Only a new agent can be planned.");
    if (request.worktreeId)
      return failure(400, "A planned agent always gets a new worktree.");
    if (!firstOf(request).account || !request.account)
      return failure(400, "Choose an account.");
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
      return JSON.stringify([same.request, same.condition, same.always]) ===
        JSON.stringify([request, condition, always])
        ? { status: 200, body: { ok: true } }
        : failure(409, "This launch ID was already used.");
    if (projects.assignment(id) || hasStarted(request))
      return failure(409, "This launch ID was already used.");
    const catalog = await directory();
    // A plan that is changed keeps its bot as it was, also after the bot changed.
    const old = replaces ? plans.get(replaces)?.request : undefined;
    const checked = await start(request, catalog, {
      check: true,
      approvedBot:
        old?.profile === request.profile &&
        JSON.stringify([old.bot, old.designer?.bot]) ===
          JSON.stringify([request.bot, request.designer?.bot]),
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
    // Nothing below waits, so what started or was planned meanwhile counts.
    const replaced = replaces && plans.get(replaces);
    if (replaces && (!replaced || hasStarted(replaced.request)))
      return failure(
        409,
        "The plan that you changed is gone or already started. Check Overview.",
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
        always,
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
      return await inTurn(plan.request, project.sourceId, () =>
        start(plan.request, catalog, {
          asApproved: true,
          approvedBot: true,
          approvedSteps: true,
          ...{ always: plan.always, askedAt },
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
      plans.wait(id, {
        ...{ kind: "waiting", note: state.reason },
        heldUntil: state.heldUntil,
      });
    // A second click finds the plan as the first one left it.
    else if (!afterOthers || state.kind !== "waiting")
      return failure(409, "This plan does not ask for a choice any more.");
    return { status: 200, body: { ok: true } };
  }

  return {
    async tick(listed: typeof directory) {
      const list = starts.list();
      // A start counts until Ducky saw its agent at rest, also without a plan.
      if (!list.length && !slots.inUse()) return;
      const catalog = await listed();
      slots.settle(catalog);
      await Promise.all(
        list.map(({ id }) =>
          turn(id, async () => {
            const plan = starts.get(id);
            if (!plan || settle(plan) || plan.state.kind !== "waiting") return;
            const verdict = await advance(plan, catalog);
            if (!verdict || verdict.kind === "ready") return;
            const next = withHold(plan, ranked(plan, verdict));
            // Each write of a step writes its whole plan again.
            if (JSON.stringify(next) !== JSON.stringify(plan.state))
              starts.setState(id, next);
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
            hasStarted(plan.request)
          )
            return failure(409, "This agent is already starting.");
          const started =
            projects.assignment(value.id) ??
            projects.assignment(designs.ofWork(value.id)?.id ?? "");
          if (!plan && started?.status === "started")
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
