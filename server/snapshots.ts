import { type Read } from "./scopes.ts";
import { readProject, restingTasks } from "./snapshots-project.ts";
import { type createKnown } from "./known.ts";
import { type ReviewRequests, withReviews } from "./review-requests.ts";
import { type Reviewed } from "./activity.ts";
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
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Unsent } from "../shared/schema/publish.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import { setImmediate } from "node:timers/promises";
import { showRuns } from "./shown-runs.ts";
import { timed } from "./refresh-log.ts";
import { type Agents } from "./agents.ts";
import { shownNames } from "./branches.ts";
import { type Chats } from "./chats.ts";
import { type createDesigns } from "./designs.ts";
import { connect } from "./connections.ts";
import { nameIn } from "./elsewhere.ts";
import { readFindings } from "./findings.ts";
import { linkableSources, originProblem } from "./linked.ts";
import { servicesOf } from "./used.ts";
import { toolErrors, unreadOrigin, unsureTools } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type ShowOverlaps } from "./overlaps.ts";
import { createProgress, isOver } from "./progress.ts";
import { readWork } from "./publish.ts";
import { findSameModel } from "./same-model.ts";
import { type RoadmapEngine } from "./roadmaps.ts";
import { type SplitEngine } from "./splits.ts";
import { type StepState } from "../shared/schema/roadmaps.ts";
import { type createScreenshots } from "./screenshots.ts";
import { type Services } from "./services.ts";
import { inBatches, type LateIn } from "./sources/cache.ts";
import { Paused } from "./sources/gate.ts";
import { explain } from "./sources/problems.ts";
import { showTimes } from "./step-times.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { isGoingOn } from "./leaving.ts";
import { pullsAtWork, within, type Scope, askedOfOwner } from "./scopes.ts";
import { isOpen as isOpenDesign } from "../shared/designs.ts";
import { type Stores } from "./storage/index.ts";
import { showCompletions } from "./completions-shown.ts";
import { showGoals } from "./goals.ts";
import { type Talks } from "./talks.ts";
import { homeOf, rootAt } from "./located.ts";
import { repairingNow, saveList } from "./lists.ts";
import { listKey } from "../shared/tasks.ts";
import { createProjectSnapshot } from "./project-snapshot.ts";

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

// What the page shows, with the page token.
export function createSnapshots(
  services: Services,
  stores: Stores,
  { isTask, assignedAgents, linkedAgents, startedAgents }: Agents,
  chats: Pick<Chats, "shown">,
  designs: Pick<ReturnType<typeof createDesigns>, "shown">,
  // Only the page of a project compares. The others show what that found.
  overlapping: { show: ShowOverlaps; last: () => Snapshot["overlaps"] },
  showScreenshots: ReturnType<typeof createScreenshots>["shown"],
  showRoadmaps: RoadmapEngine["shown"],
  showSplits: SplitEngine["shown"],
  // What Ducky learns about the projects, and the texts from outside.
  showLearned: (
    visible: DuckyProject[],
  ) => Pick<Snapshot, "compass" | "garden" | "lessons" | "outside">,
  talks: Pick<Talks, "noteMerged" | "shown">,
  csrf: string,
  asksInTask: WorkflowEngine["asksInTask"],
  latest: Latest,
  reviews: ReviewRequests["current"],
  known: ReturnType<typeof createKnown>,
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
  // The pull requests of the last answer about the tasks at work.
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
  const { agentsIn, projectSnapshot } = createProjectSnapshot(
    ...([services, stores, { assignedAgents, startedAgents, isTask }] as const),
    ...([latest, csrf, lastKnown, withUnlistedPRs] as const),
  );
  const overAfter = new WeakMap<Snapshot, Agent[]>();
  const fromReviews = new WeakMap<Snapshot, Reviewed>();
  // The answer about the tasks at work, or about one project. `strict` only gives what was
  // read now.
  async function build(catalog: Catalog, scope: Scope): Promise<Snapshot> {
    const atWork = scope.kind === "work" ? scope.work : undefined;
    const own = scope.kind === "project" ? scope.project : undefined;
    const linked = await linkedAgents(catalog);
    const { unavailable, started, taskOf, workTaskOf, reviewedIn } = linked;
    const visible = linked.visible.filter((p) =>
      own ? p.id === own.id : atWork!.projectIds.has(p.id),
    );
    // A workflow that is over shows only with a task at work, or one that was merged and
    // that the owner did not try yet.
    const openRuns = workflows.open();
    const rootOfAgent = (a: Agent) =>
      catalog.workspaces.get(a.workspace?.id ?? "")?.root ?? "";
    const { rows, assignments } = within(scope, {
      ...{ projects, rows: linked.rows, assignments: linked.assignments },
      openRuns: new Set(openRuns.map((r) => r.id)),
      repairs: repairingNow(stores),
      ...{ taskOf, rootOf: rootOfAgent },
    });
    const ids = new Set(rows.map((a) => a.id));
    const refs = new Map([...linked.refs].filter(([id]) => ids.has(id)));
    const sources = linkableSources(projects, catalog);
    if (atWork)
      services.pace.follow({
        working: [
          ...visible.flatMap((project) =>
            rows.some(
              (a) =>
                ["running", "waiting"].includes(a.status) &&
                homeOf(projects, rootOfAgent(a)) === project.sourceId,
            )
              ? project.repository
              : [],
          ),
          ...(scope as Extract<Scope, { kind: "work" }>).open,
        ],
        waiting: waitingForCode(stores),
      });
    const requests = projects.publications().filter((p) => ids.has(p.agentId));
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
    const urls = references.flatMap((r) => ("prUrl" in r ? [r.prUrl] : []));
    const resting = restingTasks(linked.visible, linked.assignments);
    const reading: Promise<Read> = own
      ? readProject(
          services,
          own,
          rows,
          assignments,
          [...priority, ...other],
          urls,
        )
      : services
          .readAtWork(
            [...new Set([...priority, ...other, ...atWork!.taskIds])],
            resting,
          )
          .then((found) => ({ ...found, prs: [], health: [] }));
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
    for (const project of visible) {
      const listed = data.taskLists?.[listKey(project)];
      if (listed && !project.services.tasks.pausedAt)
        saveList(
          stores,
          project.id,
          data.tasks.filter((t) => listed.includes(t.id)),
        );
    }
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
    const couldNot = (repository: string, error: unknown) => {
      if (error instanceof Paused) return;
      const { errors: place, name } = codeOf(repository);
      data.errors[place] ??=
        "Some pull requests assigned to agents could not be loaded. " +
        explain(name, error);
    };
    const needed = atWork
      ? await pullsAtWork(
          services,
          atWork,
          rows,
          [...urls, ...data.tasks.flatMap((t) => t.prUrls ?? [])],
          couldNot,
        )
      : [...wanted.values()].map((a) => ({
          ...{ repository: a.prRepository!, number: a.prNumber! },
        }));
    const fetched = await Promise.all(
      needed
        .filter((p) => !have.has(p.repository.toLowerCase() + "#" + p.number))
        .map((p) =>
          services
            .readAssignedPR(p.repository, p.number, late(p.repository))
            .catch((error: unknown) => void couldNot(p.repository, error)),
        ),
    );
    // One read alone cannot say that the account failed, and then nothing shows it as the
    // owner's. A list of a project says this for itself.
    for (const found of atWork ? fetched : []) {
      if (!found || found.mine !== undefined) continue;
      const { account, name } = codeOf(repositoryOf(found.url)!);
      await services
        .readAccount(repositoryOf(found.url)!)
        .catch((error: unknown) => {
          if (error instanceof Paused) return;
          data.errors[account] ??=
            "Ducky cannot tell which pull requests are yours. " +
            explain(name, error);
        });
    }
    const current = latest.pulls([
      ...fetched.filter((p): p is PR => !!p),
      ...data.prs,
    ]);
    // A pull request at work can name a task that no agent has.
    if (atWork) {
      const held = new Set(data.tasks.map((t) => t.id));
      const named = current
        .flatMap((pr) => pr.taskIds ?? [])
        .filter((id) => !held.has(id));
      if (named.length) {
        const more = await services.readAtWork([...new Set(named)], resting);
        data.tasks = [...data.tasks, ...more.tasks];
        data.errors = { ...data.errors, ...more.errors };
      }
    }
    // A task of a list has this already.
    if (atWork)
      data.tasks = await services.withoutClosedPRs(data.tasks, current);
    if (atWork) {
      pulls.remember(current);
      overviewed = new Set(current.map((p) => p.url.toLowerCase()));
    }
    const asked = atWork ? reviews() : undefined;
    const { prs, added } = withReviews(
      atWork ? pulls.complete(current) : lastKnown(current),
      asked?.prs,
    );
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
        // One that failed also waits for the owner, so the tasks at work have them all.
        list: own
          ? plans.list().filter((p) => p.request.projectId === own.id)
          : plans.list(),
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
    const taskIds = new Set([
      ...(atWork ? atWork.taskIds : []),
      ...(own ? result.tasks.map((t) => t.id) : []),
    ]);
    const stored = own
      ? workflows
          .runs()
          .filter((r) => r.projectId === own.id || taskIds.has(r.taskId ?? ""))
      : workflows.shown([...atWork!.taskIds]);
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
    const ended = stores.completions
      .shown()
      .filter((c) =>
        own ? c.projectId === own.id : atWork!.taskIds.has(c.taskId),
      );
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
      // The usual time of a step comes from all the earlier ones.
      {
        ...{ agents, runs: stored, errors: work.errors },
        assignments: linked.assignments,
      },
      Date.now(),
    );
    await setImmediate();
    const starts = projects.starts();
    // What Ducky itself asks comes from the database, so the tasks at work have it for
    // every project.
    const enabledProjects = projects
      .list()
      .filter((p) => projects.enabled().has(p.sourceId));
    const learned = atWork
      ? askedOfOwner(showLearned(enabledProjects), atWork)
      : showLearned(visible);
    const shownSplits = atWork
      ? showSplits(enabledProjects).filter(
          (s) => s.state.kind !== "over" || atWork.projectIds.has(s.projectId),
        )
      : showSplits(visible);
    // What the page of each project at work has of this answer. The page of a project has
    // more than these.
    const heldRead = designsRead.then((shownDesigns) =>
      Promise.all(
        (atWork ? visible : []).map(async (project) => {
          const { rows, taskIds } = await agentsIn(project, catalog, starts);
          const repository = project.repository.toLowerCase();
          return {
            ...heldBy(
              project.id,
              {
                tasks: result.tasks.filter((t) => taskIds.includes(t.id)),
                agents: rows.filter((a) => ids.has(a.id)),
                prs: result.prs.filter(
                  (pr) => repositoryOf(pr.url) === repository,
                ),
              },
              {
                ...{ completions, designs: shownDesigns, prs: result.prs },
                splits: shownSplits,
                ...{ tasks: result.tasks, workflows: { runs, saved: [] } },
                outside: learned.outside,
              },
            ),
            ...(unread.has(repository) && { unread: true as const }),
          };
        }),
      ),
    );
    const [overlaps, shownDesigns, held, screenshots] = await Promise.all([
      own
        ? overlapping.show({ ...result, agents }, catalog, (agent) =>
            isOver(checked, agent, result),
          )
        : overlapping.last(),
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
    const lessons = learned.lessons;
    const roadmaps = atWork
      ? showRoadmaps(enabledProjects).filter(
          (r) =>
            r.state.kind === "proposed" ||
            r.state.kind === "running" ||
            r.state.kind === "stopped" ||
            atWork!.projectIds.has(r.projectId),
        )
      : showRoadmaps(visible);
    // A project with nothing at work is here when a record of the owner names it.
    const named = new Set(
      [
        ...roadmaps,
        ...shownSplits,
        ...(lessons?.list ?? []),
        ...(learned.compass ?? []),
        ...(learned.garden?.cleanups ?? []),
        ...(learned.garden?.looks ?? []),
        ...(result.plans?.list ?? []).map((p) => p.request),
        ...stored,
      ].map((record) => record.projectId),
    );
    const shownProjects = [
      ...(result.projects ?? []),
      ...(atWork
        ? linked.visible.filter(
            (p) => named.has(p.id) && !atWork!.projectIds.has(p.id),
          )
        : []),
    ];
    const roots = new Set(shownProjects.map((p) => p.sourceId));
    // The computer where the owner merges the work of a project without a code service.
    const placeOf = ({ projectId }: { projectId: string }) =>
      checkouts.find(
        (c) =>
          c.runs &&
          linked.visible.some(
            (p) => p.id === projectId && p.sourceId === c.home,
          ),
      )?.name;
    const mergedOn = <T extends { state: StepState }>(step: T, on: string) =>
      step.state.kind === "ready" && step.state.here
        ? { ...step, state: { ...step.state, on } }
        : step;
    const answer = snapshot.parse({
      ...result,
      projects: shownProjects,
      sources: sources.filter((source) => roots.has(source.id)),
      errors: { ...result.errors, screenshots: imageProblem },
      agents,
      held: atWork ? held : undefined,
      reviews: asked?.state,
      overlaps,
      workflows: {
        ...{ saved: workflows.list(), runs, merging: checks.merging() },
        answering: checks.answering(),
        approving: checks.approving(),
        rules: workflows.rules(),
        places: workflows.places(),
        stacking: workflows.stacking(),
        refining: workflows.refining(),
        // The last checks of the project, which only its page shows.
        history: own ? historyOf(workflows.checked(), [own]) : undefined,
      },
      ...learned,
      names: shownNames(stores, visible),
      sameModel: findSameModel(stores, work.assignments),
      limits: limits.get(),
      points: services.limits.status(),
      ways: services.ways?.(),
      cannotShow: await cannotShowRead,
      toolNames: stores.toolList.names(),
      ...(services.computers?.on().length && {
        computers: services.computers.shown(),
      }),
      ...(checkouts.length && { checkouts }),
      // Read last, so that a refresh after a change has them.
      // The owner opens a conversation from anywhere, and the database has them all.
      chats: chats.shown(catalog, own ? visible : linked.visible),
      talks: talks.shown(catalog, own ? visible : linked.visible),
      completions,
      goals,
      designs: atWork
        ? shownDesigns.filter(
            (d) => atWork.taskIds.has(d.taskId) || isOpenDesign(d),
          )
        : shownDesigns,
      roadmaps: roadmaps.map((plan) => {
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
    if (atWork) {
      known.remember({
        projects: linked.visible.map((project) => ({
          ...project,
          uses: servicesOf(
            project,
            rootAt(projects, project),
            catalog,
            data.states,
          ),
        })),
        sources,
        unavailable,
      });
      answer.known = known.answer().version;
    }
    if (atWork)
      fromReviews.set(answer, { added, read: asked?.prs !== undefined });
    if (atWork)
      overAfter.set(
        answer,
        rows.filter((a) => !isGoingOn(a) && isOver(checked, a, result)),
      );
    return answer;
  }
  return {
    ...{ lastKnown, projectSnapshot, build },
    // The agents of an answer about the tasks at work whose work is over.
    overIn: (answer: Snapshot) => overAfter.get(answer) ?? [],
    // What of an answer about the tasks at work only the request for reviews said.
    reviewedOnly: (answer: Snapshot) => fromReviews.get(answer),
  };
}
