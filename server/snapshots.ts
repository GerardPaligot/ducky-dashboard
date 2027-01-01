import { type Latest } from "./latest.ts";
import { codeOf } from "../services/index.ts";
import { visibleActivity } from "../shared/attention.ts";
import {
  findCleared,
  launchStarts,
  publicationStarts,
  startedProfile,
  withCleared,
} from "../shared/cleared.ts";
import { fixesOf, settledFix } from "../shared/conflicts.ts";
import { historyOf } from "../shared/final.ts";
import { settledFinish, settledSend } from "../shared/findings.ts";
import { heldBy } from "../shared/held.ts";
import {
  assignedTaskIds,
  codeNameAt,
  repositoryOf,
  taskPRs,
} from "../shared/links.ts";
import { type WorkflowEngine } from "./workflows.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import {
  type DuckyProject,
  type LinkedProject,
} from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Unsent } from "../shared/schema/publish.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import { setImmediate } from "node:timers/promises";
import { showRuns } from "./shown-runs.ts";
import { timed } from "./refresh-log.ts";
import { type Agents, type Starts } from "./agents.ts";
import { shownNames } from "./branches.ts";
import { type Chats } from "./chats.ts";
import { type createDesigns } from "./designs.ts";
import { connect, localReferences } from "./connections.ts";
import { nameIn } from "./elsewhere.ts";
import { readFindings } from "./findings.ts";
import { linkableSources, originProblem, seenBy } from "./linked.ts";
import { servicesOf } from "./used.ts";
import { toolErrors, unreadOrigin, unsureTools } from "./messages.ts";
import {
  cleanCheckout,
  describeAgents,
  type Catalog,
} from "./orchestrators/index.ts";
import { type ShowOverlaps } from "./overlaps.ts";
import { createProgress, isOver } from "./progress.ts";
import { examinerOf, readWork } from "./publish.ts";
import { findSameModel } from "./same-model.ts";
import { type RoadmapEngine } from "./roadmaps.ts";
import { type SplitEngine } from "./splits.ts";
import { type StepState } from "../shared/schema/roadmaps.ts";
import { type createScreenshots } from "./screenshots.ts";
import { type Services } from "./services.ts";
import { inBatches, quietly, type LateIn } from "./sources/cache.ts";
import { Paused } from "./sources/gate.ts";
import { explain } from "./sources/problems.ts";
import { showTimes } from "./step-times.ts";
import { type Stores } from "./storage/index.ts";
import { showCompletions } from "./completions-shown.ts";
import { showGoals } from "./goals.ts";
import { type Talks } from "./talks.ts";
import { homeOf, rootAt } from "./located.ts";

// The repositories where the next step of a workflow or of a plan depends on an answer about
// the code.
function waitingForCode({
  plans,
  projects,
  roadmaps,
  splits,
  workflows,
}: Stores) {
  const ids = new Set([
    ...workflows
      .runs()
      .filter(
        ({ dismissed, next, state }) =>
          !dismissed &&
          (state.kind === "waiting" ||
            // A new commit or a conflict wakes it.
            (state.kind === "ready" && (next.conflicts || next.final))),
      )
      .map((run) => run.projectId),
    ...plans
      .list()
      .filter((p) => p.state.kind === "waiting" && p.condition.type !== "agent")
      .map((p) => p.request.projectId),
    ...roadmaps
      .list()
      .filter((r) => r.state.kind === "running")
      .map((r) => r.projectId),
    ...splits
      .list()
      .filter((s) => s.state.kind === "running")
      .map((s) => s.projectId),
  ]);
  return projects
    .list()
    .filter((p) => ids.has(p.id))
    .map((p) => p.repository);
}

// The tasks that only projects with paused tasks gave to an agent.
function restingTasks(projects: LinkedProject[], assignments: Assignment[]) {
  const paused = new Set(
    projects.filter((p) => p.services.tasks.pausedAt).map((p) => p.id),
  );
  const resting = new Set<string>();
  for (const { projectId, taskId } of assignments)
    if (taskId && paused.has(projectId)) resting.add(taskId);
  for (const { projectId, taskId } of assignments)
    if (taskId && !paused.has(projectId)) resting.delete(taskId);
  return resting;
}

// The pull requests of an open project are not older than this, unless Ducky was slowed
// down.
const readLately = 120_000;

// What the page shows, with the page token.
export function createSnapshots(
  services: Services,
  stores: Stores,
  { isTask, assignedAgents, linkedAgents, startedAgents }: Agents,
  chats: Pick<Chats, "shown">,
  designs: Pick<ReturnType<typeof createDesigns>, "shown">,
  showOverlaps: ShowOverlaps,
  showScreenshots: ReturnType<typeof createScreenshots>["shown"],
  showRoadmaps: RoadmapEngine["shown"],
  showSplits: SplitEngine["shown"],
  // What Ducky learns about the projects, and the texts from outside.
  showLearned: (
    visible: DuckyProject[],
  ) => Pick<Snapshot, "compass" | "garden" | "lessons" | "outside" | "ownBots">,
  talks: Pick<Talks, "noteMerged" | "shown">,
  csrf: string,
  asksInTask: WorkflowEngine["asksInTask"],
  latest: Latest,
) {
  const {
    activity,
    backups,
    bots,
    checks,
    cleared,
    limits,
    plans,
    projects,
    pulls,
    screenshots: storedImages,
    stars,
    team,
    workflows,
  } = stores;
  const progress = createProgress(services, stores);
  // The work to send of each agent, until Git reads its project again.
  const lastUnsent = new Map<string, Unsent | undefined>();
  // The pull requests of the last overview.
  let overviewed = new Set<string>();
  // The other lists have their own caches, which can be older than the one of the
  // overview. So they only teach what the overview does not hold.
  function lastKnown(list: PR[]) {
    const prs = latest.pulls(list);
    pulls.remember(prs.filter((p) => !overviewed.has(p.url.toLowerCase())));
    return pulls.complete(prs);
  }
  // A colleague's pull request is not listed. Without it, an agent on its branch
  // would appear on the one of its task.
  async function withUnlistedPRs(data: Snapshot) {
    const agents = [...data.agents];
    const errors = { ...data.errors };
    // The agents whose branch could not be checked.
    const unchecked = new Set<string>();
    await inBatches([...agents.entries()], async ([i, agent]) => {
      const { branch, branchRepository, prNumber, branchPRs } = agent;
      if (!branch || !branchRepository || prNumber || branchPRs) return;
      if (
        !assignedTaskIds(agent, data).some(
          (id) => taskPRs(id, data).length === 1,
        )
      )
        return;
      const code = codeOf(branchRepository);
      try {
        const urls = await services.readBranchPRs(
          branchRepository,
          branch,
          (error, readAt) => {
            errors[code.errors] ??= explain(code.name, error, { readAt });
          },
        );
        if (urls.length) agents[i] = { ...agent, branchPRs: urls };
      } catch (error) {
        unchecked.add(agent.id);
        if (error instanceof Paused) return;
        errors[code.errors] ??=
          "Could not check the pull requests of some agents. " +
          explain(code.name, error);
      }
    });
    return { data: { ...data, agents, errors }, unchecked };
  }
  // Clears the agents that ended before newer work. The page takes this from the
  // overview for a project too, so that every number agrees.
  function clear(
    data: Snapshot,
    unchecked: Set<string>,
    sure: boolean,
    assignments: Assignment[],
    runs: Run[],
  ) {
    // What was cleared stays, but a missing agent could change what is next.
    if (sure) {
      const opened = new Set(
        runs.flatMap(({ next }) => [
          next.open?.requestId,
          next.local?.requestId,
        ]),
      );
      cleared.clear(
        findCleared({ ...data, assignments }, [
          ...launchStarts(assignments, projects.list()),
          // The owner did not send the message of a workflow.
          ...publicationStarts(
            projects.lastPublications().filter((p) => !opened.has(p.requestId)),
          ),
          ...projects.globalRuns().flatMap(({ agentId, taskId, ...run }) =>
            agentId && taskId && run.askedAt && run.profile
              ? [
                  {
                    at: run.askedAt,
                    what: startedProfile(run.profile),
                    on: { taskId },
                  },
                ]
              : [],
          ),
          // These may be on another pull request than the one of their task.
        ]).filter((c) => !unchecked.has(c.agentId)),
      );
    }
    return withCleared(data.agents, cleared.list());
  }
  const examiner = examinerOf(services.git);
  // Tells whether each checkout is clean, as the last examination found it.
  async function readClean({ git }: Catalog, root: string, rows: Agent[]) {
    const [trees, origin] = await Promise.all([
      git.worktrees(root),
      git.originState(root),
    ]);
    return async (agent: Agent) => {
      const path = agent.checkout ?? "";
      const tree = trees.get(path);
      if (!tree) return cleanCheckout(services.git, agent.cwd!);
      const place = { path, head: tree.head, origin };
      return !(await examiner.changes(place, rows, quietly));
    };
  }
  // The agents of a project, and what they say about its tasks and its pull requests.
  async function agentsIn(
    project: LinkedProject,
    catalog: Catalog,
    starts?: Starts,
  ) {
    const inventory = await describeAgents(catalog, project.sourceId);
    const assignments = projects.assignments(project.id);
    const rows = assignedAgents(
      inventory,
      assignments,
      catalog,
      project,
      starts,
    );
    const active = assignments.filter(
      (a) => a.status === "started" || a.status === "uncertain",
    );
    return {
      ...{ assignments, rows },
      taskIds: active.flatMap((a) => (a.taskId ? [a.taskId] : [])),
      hints: {
        prNumbers: active.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        branches: rows.flatMap((a) =>
          a.branchRepository && a.branch ? [a.branch] : [],
        ),
      },
    };
  }
  // Only a page may set `older`, as in readProjectSources.
  async function projectSnapshot(
    project: LinkedProject,
    catalog: Catalog,
    older = false,
  ): Promise<Snapshot> {
    const { assignments, hints, rows, taskIds } = await agentsIn(
      project,
      catalog,
    );
    const isClean = older
      ? await readClean(catalog, rootAt(projects, project), rows).catch(
          () => undefined,
        )
      : undefined;
    const clean = new Map<string, Promise<boolean>>();
    await Promise.all(
      rows.map(async (agent) => {
        if (
          !agent.reusable ||
          !agent.cwd ||
          !["idle", "done"].includes(agent.status)
        )
          return;
        const check =
          clean.get(agent.cwd) ??
          (isClean?.(agent) ?? cleanCheckout(services.git, agent.cwd)).catch(
            () => false,
          );
        clean.set(agent.cwd, check);
        agent.reusable = await check;
      }),
    );
    const refs = await localReferences(
      services.orchestrators,
      rows.filter((a) => !a.launchId),
      isTask,
    );
    const data = await services.readProjectSources(
      project.tasks,
      project.repository,
      taskIds,
      hints,
      older,
    );
    const result = {
      ...data,
      tasks: latest.tasks(data.tasks),
      prs: lastKnown(data.prs),
      errors: {
        ...data.errors,
        ...toolErrors(seenBy(project, catalog)),
      },
      assignments,
      agents: rows,
      projects: [project],
      csrf,
    };
    const readAt = older ? services.pullsReadAt(project.repository) : undefined;
    const { data: complete } = await withUnlistedPRs({
      ...result,
      pullsReadAt:
        readAt && Date.now() - readAt > readLately
          ? new Date(readAt).toISOString()
          : undefined,
      agents: connect(result, refs, startedAgents()),
    });
    return snapshot.parse(complete);
  }
  async function overview(catalog: Catalog): Promise<Snapshot> {
    const sources = linkableSources(projects, catalog);
    const {
      visible,
      unavailable,
      assignments,
      rows,
      refs,
      started,
      taskOf,
      workTaskOf,
      reviewedIn,
    } = await linkedAgents(catalog);
    services.pace.follow({
      working: visible.flatMap((project) =>
        rows.some(
          (a) =>
            ["running", "waiting"].includes(a.status) &&
            homeOf(
              projects,
              catalog.workspaces.get(a.workspace?.id ?? "")?.root ?? "",
            ) === project.sourceId,
        )
          ? project.repository
          : [],
      ),
      waiting: waitingForCode(stores),
    });
    const requests = projects.publications();
    // Nothing below needs what these read, so they wait with the rest.
    const designsRead = designs.shown(catalog, visible);
    // Its failure comes where it is awaited.
    designsRead.catch(() => {});
    const cannotShowRead = services.cannotShow?.();
    const references = [...refs.values()];
    const priority: string[] = [];
    const other: string[] = [];
    for (const agent of rows) {
      const id = taskOf(agent);
      if (!id) continue;
      if (agent.unread || agent.launchId) priority.push(id);
      else other.push(id);
    }
    const reading = services.readSources(
      [...priority, ...other],
      {
        prNumbers: rows.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        prUrls: references.flatMap((r) => ("prUrl" in r ? [r.prUrl] : [])),
        branches: rows.flatMap((a) =>
          a.branchRepository && a.branch ? [a.branch] : [],
        ),
      },
      visible,
      restingTasks(visible, assignments),
    );
    // By the place of the notice.
    const lateOutcomes = new Map<string, string>();
    const late: LateIn = (repository) => (error, readAt) => {
      const { errors, name } = codeOf(repository);
      if (!lateOutcomes.has(errors))
        lateOutcomes.set(errors, explain(name, error, { readAt }));
    };
    const [data, { unsent, sent }, checked] = await Promise.all([
      reading,
      readWork(services, projects, catalog, rows, workTaskOf, reviewedIn, {
        late,
      }),
      progress.check(
        catalog,
        rows,
        new Map(
          [...refs].flatMap(([id, r]) =>
            "prUrl" in r ? [[id, r.prUrl] as const] : [],
          ),
        ),
        late,
      ),
    ]);
    data.tasks = latest.tasks(data.tasks);
    const wanted = new Map(
      rows.flatMap((a) =>
        a.prNumber && a.prRepository
          ? [[a.prRepository + "#" + a.prNumber, a] as const]
          : [],
      ),
    );
    const have = new Set(
      data.prs.map((p) => repositoryOf(p.url) + "#" + p.number),
    );
    const fetched = await Promise.all(
      [...wanted.values()]
        .filter(
          (a) => !have.has(a.prRepository!.toLowerCase() + "#" + a.prNumber),
        )
        .map((a) =>
          services
            .readAssignedPR(a.prRepository!, a.prNumber!, late(a.prRepository!))
            .catch((error: unknown) => {
              if (error instanceof Paused) return;
              const { errors: place, name } = codeOf(a.prRepository);
              data.errors[place] ??=
                "Some pull requests assigned to agents could not be loaded. " +
                explain(name, error);
            }),
        ),
    );
    const current = latest.pulls([
      ...fetched.filter((p): p is PR => !!p),
      ...data.prs,
    ]);
    pulls.remember(current);
    overviewed = new Set(current.map((p) => p.url.toLowerCase()));
    const prs = pulls.complete(current);
    const connected = connect(
      { ...data, prs, agents: rows, sources },
      refs,
      started,
    ).map((a) => {
      const root = catalog.workspaces.get(a.workspace?.id ?? "")?.root ?? "";
      const blocked = catalog.sources.some(
        (s) => s.unread && s.project.id === root,
      )
        ? unreadOrigin
        : originProblem(projects, catalog, root);
      if (!blocked) {
        lastUnsent.set(a.id, unsent.get(a.id));
        return { ...a, unsent: unsent.get(a.id) };
      }
      const known = unsent.get(a.id) ?? lastUnsent.get(a.id);
      return { ...a, unsent: known && { ...known, blocked } };
    });
    const publications = requests.filter((p) => {
      const agent = rows.find((a) => a.id === p.agentId);
      if (!agent) return false;
      if (!sent.has(agent.id) || agent.updatedAt === p.previousUpdate)
        return true;
      // Later work of this agent is not the work of this request.
      projects.savePublication({ ...p, done: true });
      return false;
    });
    const work = {
      agents: rows,
      assignments: projects.allAssignments(),
      projects: projects.list(),
      errors: unsureTools(catalog),
    };
    for (const pr of current)
      for (const settled of [
        settledFix(pr, work),
        settledSend(pr, work),
        settledFinish(pr, work),
      ])
        if (settled) projects.confirm(settled);
    // They have a store of their own, and the page works without it.
    let imageProblem = storedImages.problem;
    const screenshotsRead = showScreenshots(catalog, current, visible).catch(
      () => {
        process.stderr.write("Ducky could not read the images of tests.\n");
        imageProblem ??=
          "Ducky could not read the images of tests, so a pull request can change more on screen than it shows.";
        return [];
      },
    );
    let lateFindings: string | undefined;
    // The repositories where some comments could not be read.
    const unread = new Set<string>();
    const findingsRead = readFindings(
      services,
      current,
      work,
      (pr) => (error, readAt) => {
        unread.add(repositoryOf(pr.url)!);
        lateFindings ??= explain(codeNameAt(pr.url), error, { readAt });
      },
      (error, pr) => {
        if (error instanceof Paused) return;
        unread.add(repositoryOf(pr.url)!);
        data.errors.findings ??=
          "The robot comments of some pull requests could not be read. " +
          explain(codeNameAt(pr.url), error);
      },
    );
    const findings = await findingsRead;
    data.errors.findings ??= lateFindings;
    for (const [place, problem] of lateOutcomes) data.errors[place] ??= problem;
    await setImmediate();
    const { data: result, unchecked } = await withUnlistedPRs({
      ...data,
      prs,
      assignments,
      plans: {
        paused: plans.paused(),
        // An older release can turn the switch and leave it behind.
        reason: plans.paused() ? plans.reason() : undefined,
        list: plans.list(),
      },
      publications,
      findings,
      fixes: fixesOf(prs, work),
      agents: connected,
      sources,
      projects: visible.map((project) => ({
        ...project,
        uses: servicesOf(
          project,
          rootAt(projects, project),
          catalog,
          data.states,
        ),
      })),
      unavailable,
      errors: {
        ...data.errors,
        ...toolErrors(catalog),
        backup: backups.problem(),
      },
      csrf,
      activity: visibleActivity(activity.list(), connected),
    });
    await setImmediate();
    const stored = workflows.runs();
    const kept = clear(
      result,
      unchecked,
      !catalog.errors.length && !catalog.older.length,
      work.assignments,
      stored,
    );
    await setImmediate();
    const runs = await timed("workflows", () =>
      showRuns(stores, stored, work.assignments, (id) => nameIn(services, id)),
    );
    talks.noteMerged(checked.pulls);
    // Read once, for the results and for the goals.
    const ended = stores.completions.shown();
    const completions = showCompletions(
      ...([stores, catalog, visible, result.tasks, ended] as const),
    );
    const goals = showGoals(ended, visible, {
      agents: catalog.agents,
      assignment: (id) => projects.assignment(id),
      runOf: (id) => runs.find((r) => r.id === id) ?? workflows.run(id),
    });
    const agents = progress.apply(
      {
        ...result,
        completions,
        agents: kept.map((a) => ({
          ...a,
          asksInTask: asksInTask(a) || undefined,
        })),
      },
      checked,
      runs,
    );
    const times = showTimes(
      stores,
      { agents, assignments, runs: stored, errors: work.errors },
      Date.now(),
    );
    await setImmediate();
    // From the lists that were just read. The page of a project has more than these.
    const starts = projects.starts();
    const learned = showLearned(visible);
    const shownSplits = showSplits(visible);
    const taskEnds = stores.taskEnds
      .shown()
      .filter((end) => visible.some((p) => p.id === end.projectId));
    const heldRead = designsRead.then((shownDesigns) =>
      Promise.all(
        visible.map(async (project) => {
          const { hints, rows, taskIds } = await agentsIn(
            project,
            catalog,
            starts,
          );
          const listed = services.lastListed(
            project.tasks,
            project.repository,
            data.tasks.filter((t) => taskIds.includes(t.id)),
            hints,
            data.withheld,
          );
          return {
            ...heldBy(
              project.id,
              { ...listed, agents: rows, prs: lastKnown(listed.prs) },
              {
                ...{ completions, designs: shownDesigns, prs: result.prs },
                ...{ splits: shownSplits, taskEnds },
                ...{ tasks: result.tasks, workflows: { runs, saved: [] } },
                outside: learned.outside,
              },
            ),
            ...((listed.unread ||
              unread.has(project.repository.toLowerCase())) && {
              unread: true as const,
            }),
          };
        }),
      ),
    );
    const [overlaps, shownDesigns, held, screenshots] = await Promise.all([
      showOverlaps({ ...result, agents }, catalog, (agent) =>
        isOver(checked, agent, result),
      ),
      designsRead,
      heldRead,
      screenshotsRead,
    ]);
    await setImmediate();
    const enabled = projects.enabled();
    const checkouts = projects
      .checkouts()
      .filter((c) => enabled.has(c.home))
      .map((c) => ({ ...c, name: nameIn(services, c.computer) }));
    // The computer where the owner merges the work of a project without a code service.
    const placeOf = ({ projectId }: { projectId: string }) =>
      checkouts.find(
        (c) =>
          c.runs &&
          visible.some((p) => p.id === projectId && p.sourceId === c.home),
      )?.name;
    const mergedOn = <T extends { state: StepState }>(step: T, on: string) =>
      step.state.kind === "ready" && step.state.here
        ? { ...step, state: { ...step.state, on } }
        : step;
    return snapshot.parse({
      ...result,
      errors: { ...result.errors, screenshots: imageProblem },
      agents,
      held,
      overlaps,
      workflows: {
        ...{ saved: workflows.list(), runs, merging: checks.merging() },
        answering: checks.answering(),
        approving: checks.approving(),
        rules: workflows.rules(),
        places: workflows.places(),
        stacking: workflows.stacking(),
        refining: workflows.refining(),
        history: historyOf(workflows.checked(), projects.list()),
      },
      ...learned,
      names: shownNames(stores, visible),
      sameModel: findSameModel(stores, work.assignments),
      limits: limits.get(),
      points: services.limits.status(),
      ways: services.ways?.(),
      cannotShow: await cannotShowRead,
      notHere: catalog.notHere,
      toolNames: stores.toolList.names(),
      ...(services.computers?.on().length && {
        computers: services.computers.shown(),
      }),
      ...(checkouts.length && { checkouts }),
      // Read last, so that a refresh after a change has them.
      chats: chats.shown(catalog, visible),
      talks: talks.shown(catalog, visible),
      completions,
      ...(taskEnds.length && { taskEnds }),
      goals,
      designs: shownDesigns,
      roadmaps: showRoadmaps(visible).map((plan) => {
        const on = placeOf(plan);
        return on
          ? { ...plan, steps: plan.steps.map((s) => mergedOn(s, on)) }
          : plan;
      }),
      splits: shownSplits.map((split) => {
        const on = placeOf(split);
        return on
          ? { ...split, parts: split.parts.map((p) => mergedOn(p, on)) }
          : split;
      }),
      screenshots,
      bots: bots.list(),
      suggestions: bots.suggestions(),
      keptNames: bots.keptNames(),
      follows: team.follows(),
      harnesses: stores.harnesses.list(),
      teams: team.teams(),
      starred: stars.list(),
      times,
    });
  }
  return { lastKnown, projectSnapshot, overview };
}
