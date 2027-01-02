import { randomBytes, randomUUID } from "node:crypto";
import { type Git } from "./git.ts";
import { noteOfIdea } from "./ideas.ts";
import { concerns, hasAgents } from "../shared/services.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { createAftermath } from "./aftermath.ts";
import { createAgents } from "./agents.ts";
import { createApprovals } from "./approvals.ts";
import { findBlock } from "./blocks.ts";
import { findName, giveNameKey, withNames } from "./branches.ts";
import { findChoice } from "./reviewer-choices.ts";
import { createBugTests } from "./bug-tests.ts";
import { createChats } from "./chats.ts";
import { afterAnswer, createWorktreeCheck } from "./checks.ts";
import { listWorktrees } from "./cleanup-list.ts";
import { removeWorktree } from "./cleanup-remove.ts";
import { findEnd, findJudge, giveEnd } from "./completions.ts";
import { namesOf } from "./compass-files.ts";
import { createCosts } from "./costs.ts";
import { findDesignCheck } from "./design-checks.ts";
import { createDesigns } from "./designs.ts";
import { undecided } from "./decisions.ts";
import { createChoices } from "./choices.ts";
import { createCompass } from "./compass.ts";
import { nameIn } from "./elsewhere.ts";
import { createCorrections } from "./corrections.ts";
import { createGarden } from "./garden.ts";
import { createKeyCleaner, removeStrays } from "./keys-end.ts";
import { openKeyFiles } from "./keys.ts";
import { createLessons } from "./lessons.ts";
import { giveReport } from "./reports.ts";
import { createRoadmaps } from "./roadmaps.ts";
import { findLead } from "./leads.ts";
import {
  findFix,
  findReview,
  giveKey,
  reviewedIn,
  startsNow,
} from "./reviews.ts";
import { findCheck } from "./verdicts.ts";
import {
  findLinked,
  seenBy,
  trackProblems,
  withLinkedOrigins,
} from "./linked.ts";
import {
  discover,
  keepInventories,
  withLocalDefaults,
  type Catalog,
  type Directory,
  type Orchestrator,
  type Scoped,
} from "./orchestrators/index.ts";
import { type GuardedTool, type ToolReads } from "./orchestrators/guarded.ts";
import { createMemory } from "./orchestrators/memory.ts";
import { createOwnEvents } from "./own-events.ts";
import { createOwnQuestion } from "./own-question.ts";
import { createOwnStarts } from "./own-starts.ts";
import { createOutside } from "./outside.ts";
import { createOverlaps } from "./overlaps.ts";
import { createPlanner } from "./plans.ts";
import { type Message, type Subscription } from "./push.ts";
import { createQuotas } from "./quotas.ts";
import { createChanges, share } from "./refresh.ts";
import { checkRead, watchReads } from "./refreshes.ts";
import { showRuns } from "./shown-runs.ts";
import { createReading } from "./reading.ts";
import { timed, timedCalls } from "./refresh-log.ts";
import { historyFor } from "../shared/history.ts";
import { createRemover } from "./removals.ts";
import { createResults } from "./results.ts";
import { type Services } from "./services.ts";
import { createScreenshots } from "./screenshots.ts";
import { createSplits } from "./splits.ts";
import { findSplit, giveSplitKey, noteOfSplit } from "./splits-answers.ts";
import { createConfirmations } from "./confirmations.ts";
import { createSlots } from "./slots.ts";
import { createSizes, measureWith } from "./sizes.ts";
import { createReviewRequests } from "./review-requests.ts";
import { sharedWhile } from "./shared-while.ts";
import { createSnapshots } from "./snapshots.ts";
import { createKnown } from "./known.ts";
import { createViews } from "./views.ts";
import { createCatalogs, reachOf } from "./context-catalogs.ts";
import { openStores } from "./storage/index.ts";
import { createLatest, learnEnds } from "./latest.ts";
import { createTalks, findTalk, withoutTalks } from "./talks.ts";
import { setHarnesses } from "../shared/harness.ts";
import { createToolReader } from "./tools.ts";
import { toolsByProject } from "./tools-in-use.ts";
import { recordsIn, touchNames, touchOf } from "./touched.ts";
import { createLeaving, isGoingOn } from "./leaving.ts";
import { createTaskCommands } from "./task-commands.ts";
import { createTaskEnds } from "./task-ends.ts";
import { createUnclear } from "./unclear.ts";
import { createChecks, foldersIn } from "./computers/check.ts";
import { createClones } from "./computers/clone.ts";
import { workThere } from "./computers/held.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { usedTools } from "./used-tools.ts";
import { createWorkflows } from "./workflows.ts";
import { homeOf, rootAt, rootsOf } from "./located.ts";
import { createProjectRead } from "./project-read.ts";
import { saveHealth } from "./lists.ts";
import { foldersOf } from "./context-folders.ts";
import { listedIn } from "./signals.ts";

// What the routes share.
export function createContext(
  given: Services,
  publicOrigin?: string,
  // Where an agent on this Mac reaches Ducky.
  address = () => "",
) {
  // The page token.
  const csrf = randomBytes(32).toString("hex");
  const stores = openStores(given.dbPath);
  // Each prompt reads them again, so a choice of the owner counts at once.
  setHarnesses(() => ({
    harnesses: stores.harnesses.list(),
    follows: stores.team.follows(),
  }));
  given.computers?.keepIn(stores.computerStates);
  const { isAlone, baseIn } = foldersOf(stores.projects);
  // One object for each Git, because the caches of its answers belong to it.
  const gits = new WeakMap<Git, Git>();
  const latest = createLatest();
  const ends = Object.fromEntries(
    Object.entries(learnEnds(given, latest)).map(([name, value]) => [
      name,
      { value, writable: true, enumerable: true },
    ]),
  );
  // Two guards are around each tool. The outer one lets nothing start an agent on a text from
  // outside that the owner did not confirm. The inner one sees the whole prompt, and hands
  // over each key as a file, so no tool gets a key. Everything here gets the guarded tool.
  const keyFiles = openKeyFiles(given.dbPath, given.computers, given.command);
  given.computers?.listen("changed", (computer, link) => {
    if (link.state().kind !== "ready") return;
    removeStrays(keyFiles, link).catch(() => {});
    // What it has for the projects at work can be read again.
    const atWork = new Set(
      work
        .peek()
        ?.held?.filter((h) => h.agents.length + h.prs.length + h.tasks.length)
        .map((h) => h.projectId),
    );
    worktreeCheck.changed(
      projects
        .list()
        .filter(
          (p) => atWork.has(p.id) && computerOf(p.sourceId) === computer.id,
        )
        .map((p) => p.sourceId),
      afterAnswer,
    );
  });
  const guardedTools = new WeakMap<object, GuardedTool>();
  const services: Services = Object.create(given, {
    ...ends,
    git: {
      get: () => {
        const { git } = given;
        if (!gits.has(git))
          gits.set(
            git,
            timedCalls(
              withLocalDefaults(git, isAlone, baseIn),
              (name, [root]) =>
                checkRead(
                  "Git " + name,
                  typeof root === "string" ? root : undefined,
                ),
            ),
          );
        return gits.get(git)!;
      },
    },
    orchestrators: {
      get: () =>
        given.orchestrators.map((tool) => {
          const known =
            guardedTools.get(tool) ??
            outside.guard(keyFiles.guard(tool as Orchestrator));
          guardedTools.set(tool, known);
          return known;
        }),
    },
    // Whoever asks, the last answer is kept.
    readHealth: {
      value: async (...asked: Parameters<Services["readHealth"]>) => {
        const read: Services["readHealth"] =
          (ends.readHealth?.value as unknown as Services["readHealth"]) ??
          given.readHealth;
        const found = await read(...asked);
        if (found) saveHealth(stores, found);
        return found;
      },
      writable: true,
      enumerable: true,
    },
    whyClick: { value: (taskIds: string[]) => outside.whyClick(taskIds) },
    whyPage: {
      value: (work: Parameters<typeof outside.whyPage>[0]) =>
        outside.whyPage(work),
    },
    // Over the ends, so that a read with two names still says that one ended.
    ...withNames(Object.create(given, ends), stores, () => services.git),
    compassNames: {
      value: (project: DuckyProject) => namesOf({ services, stores }, project),
    },
    ideaNote: {
      value: (...asked: Parameters<NonNullable<Services["ideaNote"]>>) =>
        noteOfIdea(stores, ...asked),
    },
    splitNote: {
      value: (requestId: string) => noteOfSplit(stores, requestId),
    },
  }) as Services;
  const outside = createOutside({ services, stores });
  watchReads({
    projectsOf(where) {
      const found = projects
        .all()
        .filter(
          (p) =>
            p.repository.toLowerCase() === where.toLowerCase() ||
            rootsOf(projects, p).includes(where),
        );
      return found.length ? found.map((p) => p.id) : undefined;
    },
    report: (line) => services.failures?.note(line),
  });
  const without = () => {
    const linked = projects.list();
    const rootsWhere = (own: (project: DuckyProject) => boolean) =>
      new Set(linked.filter(own).flatMap((p) => rootsOf(projects, p)));
    return {
      agents: rootsWhere((p) => !hasAgents(p)),
      code: rootsWhere((p) => !hasCode(p)),
    };
  };
  const {
    answers,
    bots,
    designs,
    devices,
    plans,
    projects,
    roadmaps,
    splits,
    tools,
    workflows,
  } = stores;
  const slots = createSlots(
    stores,
    (ref, where) => services.tools?.missing(ref, where),
    given.computers?.nameOf,
  );
  // What the reads of the background need to know after each change of the projects.
  function followServices() {
    const linked = projects.list();
    services.gate.follow(linked);
    answers.save(services.pausedAnswers(linked));
  }
  services.restoreAnswers(answers.list());
  services.gate.follow(projects.list());
  services.followWritten(stores.written);
  const listEngine = createTaskCommands(services, stores);
  const { elsewhere, isUsed, wasUsed } = usedTools(given, stores);
  const quotaReader = createQuotas(services, stores.quotas, isUsed);
  services.tools = createToolReader(
    ...([services, stores.toolList, isUsed, elsewhere] as const),
    given.computers?.nameOf,
  );
  const checks =
    given.checks ??
    (given.computers &&
      createChecks(given.computers, undefined, foldersIn(projects)));
  services.checks = checks;
  services.standIns = stores.standIns;
  // The answers of the tools are never from before, because something was just added.
  const clones =
    checks && createClones(services, projects, checks, () => everyTool());
  services.unclear = createUnclear(services, stores, (tools) =>
    directory(tools),
  );
  const costEngine = createCosts(services, stores, wasUsed);
  const resultEngine = createResults(services, stores, costEngine);
  const aftermathEngine = createAftermath(services, stores);
  const chats = createChats(stores);
  const talks = createTalks(stores);
  const mark = <T extends Pick<Agent, "id" | "reusable">>(
    agents: T[],
    catalog: Catalog,
  ) => talks.mark(chats.mark(agents, catalog));
  const memory = createMemory();
  const toolsOf = () => toolsByProject(stores);
  const { lastSeen, settleLeaving } = createLeaving(projects, toolsOf);
  const { rootsFor, above } = reachOf(projects);
  const read = async (
    orchestrators: ToolReads[],
    saved?: (root: string) => string | undefined,
    again?: (root: string) => boolean,
    only?: "mac",
    scope?: Scoped,
  ) => {
    const at = Date.now();
    const catalog = await discover(
      services,
      orchestrators.map((tool) => ({
        ...tool,
        inventory: (late, only) =>
          timed("agent tools", () => tool.inventory(late, only)),
      })),
      () =>
        new Set(
          [...projects.enabled()].flatMap((sourceId) =>
            rootsOf(projects, { sourceId }),
          ),
        ),
      {
        homeOf: (root) => homeOf(projects, root),
        adopt: projects.adoptPaths,
        memory,
        saved,
        again,
        ...{ only, tools, scope },
        without: without(),
      },
    );
    settleLeaving(orchestrators, catalog, at);
    services.gate.follow(projects.list());
    // Without `saved`, what Git said about the other folders is old.
    if (saved || !again)
      trackProblems(projects, catalog, toolsOf, services.failures);
    // A mark takes `reusable` away, which also says if a tool can send a message.
    const agents = mark(catalog.agents, catalog).map((agent, i) => {
      const { crowded, reusable } = catalog.agents[i];
      return agent.chat ? { ...agent, hears: reusable || !!crowded } : agent;
    });
    return withoutTalks({ ...catalog, agents });
  };
  const asked = (tools: ToolReads[]) => tools.filter((t) => isUsed(t.id));
  // Only what the tools and Git answer now. Every action uses it.
  const directory: Directory = (tools, only, about) =>
    read(
      tools ? services.orchestrators : asked(services.orchestrators),
      ...[undefined, undefined, only],
      about && rootsFor(about),
    );
  // Also the tools that no project uses. The owner chooses among them, and an agent can
  // work there.
  const everyTool = () => directory("every");
  const listedFor = listedIn(projects, (again) =>
    read(asked(services.orchestrators), undefined, again),
  );
  const kept = keepInventories(
    services.orchestrators,
    services.failures,
    services.computers?.lastOf,
  );
  // For what a page shows: the last known answer replaces a missing one.
  const view = async (again?: (root: string) => boolean, scope?: Scoped) => {
    const linked = projects.list();
    const catalog = await read(
      asked(kept),
      (root) => {
        const home = homeOf(projects, root);
        return linked.find((p) => p.sourceId === home && hasCode(p))
          ?.repository;
      },
      ...[again, undefined, scope],
    );
    return withLinkedOrigins(projects, {
      ...catalog,
      agents: catalog.agents.filter((agent) => {
        const own = linked.filter((p) => p.sourceId === agent.sourceId);
        return (
          !own.length ||
          own.some((p) => concerns(p, agent.orchestrator)) ||
          isGoingOn(agent)
        );
      }),
    });
  };
  const fillEnd = (task: Parameters<typeof giveEnd>[2], prompt: string) =>
    giveEnd(stores, address(), task, prompt);
  const fillName = (requestId: string, prompt: string) =>
    giveNameKey(stores, address(), requestId, prompt);
  const fillReport = (
    requestId: string,
    prompt: string,
    profile: ProfileId,
    work: Pick<Run, "cleanup" | "lessons" | "repair">,
  ) =>
    giveReport(
      ...([stores, address(), prompt] as const),
      // The launch and its workflow have the same ID.
      ...([{ requestId, runId: requestId, profile, work }] as const),
    );
  const agents = createAgents(projects, services.orchestrators, mark, () =>
    reviewedIn(stores),
  );
  const overlaps = createOverlaps(
    services,
    () => startsNow(stores),
    (project) => rootAt(projects, project),
  );
  const images = createScreenshots(services, stores);
  const designEngine = createDesigns(
    services,
    stores,
    agents.linkedAgents,
    directory,
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
    fillEnd,
    fillReport,
  );
  const reviewRequests = createReviewRequests(services, projects);
  const known = createKnown(services, stores, () => worktreeCheck.last());
  const snapshots = createSnapshots(
    services,
    stores,
    agents,
    chats,
    designEngine,
    overlaps,
    images.shown,
    (visible) => roadmapEngine.shown(visible),
    (visible) => splitEngine.shown(visible),
    (visible) => ({
      lessons: lessonEngine.shown(visible),
      compass: compassEngine.shown(visible),
      garden: gardenEngine.shown(visible),
      outside: outside.shown(),
      ownBots: ownQuestions.shown(visible),
    }),
    talks,
    csrf,
    (agent) => workflowEngine.asksInTask(agent),
    latest,
    reviewRequests.current,
    known,
  );
  const workflowEngine = createWorkflows(
    services,
    stores,
    slots,
    agents.linkedAgents,
    directory,
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
    (id) => readProject(id),
    address,
    // In the background, because it takes long.
    (projectId) =>
      worktreeCheck.changed(
        projects
          .list()
          .filter((p) => p.id === projectId)
          .map((p) => p.sourceId),
        afterAnswer,
      ),
    talks,
    (id) => {
      for (const { agents, at } of lastSeen.values()) {
        const agent = agents.find((a) => a.id === id);
        if (agent) return { agent, at };
      }
    },
    designEngine,
  );
  const approvalEngine = createApprovals(
    services,
    stores,
    designEngine,
    workflowEngine,
    agents.linkedAgents,
    address,
  );
  const roadmapEngine = createRoadmaps(
    services,
    stores,
    agents.linkedAgents,
    workflowEngine,
    designEngine,
    directory,
  );
  const splitEngine = createSplits(
    services,
    stores,
    agents.linkedAgents,
    workflowEngine,
    roadmapEngine.following,
    designEngine.start,
    directory,
  );
  const proposing = {
    ...{ services, stores, turnOf: workflowEngine.turnOf, directory, address },
    reading: createReading({ services, stores, directory: everyTool }),
    projectSnapshot: (project: DuckyProject, catalog: Catalog) =>
      snapshots.projectSnapshot(project, catalog),
  };
  const choiceEngine = createChoices(stores);
  const correctionEngine = createCorrections(choiceEngine, stores);
  const lessonEngine = createLessons(
    proposing,
    slots,
    correctionEngine,
    resultEngine,
  );
  const gardenEngine = createGarden(proposing, slots, async (id) => {
    const value = await projectView(id).recent();
    return "status" in value ? undefined : value;
  });
  const compassEngine = createCompass(proposing, choiceEngine);
  const bugTestEngine = createBugTests({
    ...{ services, stores, slots, directory, address },
    ...{ costEngine, resultEngine, turnOf: workflowEngine.turnOf },
    projectSnapshot: (project, catalog) =>
      snapshots.projectSnapshot(project, catalog),
  });
  const ownStarts = createOwnStarts(proposing);
  const ownQuestions = createOwnQuestion({
    ...{ ...proposing, costs: costEngine, ownStarts, slots },
  });
  const ownEvents = createOwnEvents({ services, stores });
  const changes = createChanges();
  const readProject = createProjectRead({
    ...{ projects, changes },
    directory: (...asked) => directory(...asked),
    projectSnapshot: (project, catalog) =>
      snapshots.projectSnapshot(project, catalog),
  });
  const endEngine = createTaskEnds({
    ...{ directory, services, stores },
    readProject,
    moved: () => changes.add({ kind: "ducky" }),
  });
  const {
    keptView,
    lastView,
    workScope,
    projectScope,
    catalogs,
    catalogAfter,
    viewProject,
    projectPullsOf,
  } = createCatalogs({
    ...{ services, stores, changes, view, rootsFor, above },
    lastKnown: snapshots.lastKnown,
  });
  const run = randomUUID();
  const {
    work,
    projectView,
    openNews: newsOfOpen,
    close: closeViews,
  } = createViews({
    ...{ services, stores, changes, snapshots, aftermathEngine, costEngine },
    ...{ catalogs, catalogAfter, workScope, viewProject, projectScope },
    ...{ keptView, lastView },
  });
  const fillReview = (requestId: string, prompt: string, runId: string) =>
    giveKey(stores, address(), requestId, prompt, runId);
  // The owner can start an agent in any tool, and its worktree must stay.
  const cleanup = { ...stores, ...agents, services, directory: everyTool };
  const { computers } = services;
  const inventories = sharedWhile(everyTool, () => changes.count());
  const worktreeCheck = createWorktreeCheck(
    // The checks of single projects run side by side, as the page asks for them.
    (sourceId) =>
      sourceId
        ? inventories((directory) =>
            listWorktrees({ ...cleanup, directory }, sourceId),
          )
        : listWorktrees(cleanup),
    { sizes: computers && createSizes(measureWith(computers.run)) },
  );
  const records = recordsIn(stores);
  const worktreeRemover = createRemover(
    stores.removals,
    worktreeCheck,
    (worktree) => removeWorktree(cleanup, worktree),
    {
      changed: (worktree) => changes.add(touchNames(worktree.project, records)),
      updates: services.updates,
    },
  );
  return {
    ...stores,
    ...agents,
    clones,
    workThere: (computer: ComputerId, tool: OrchestratorId) =>
      workThere(stores, given.computers!, toolsOf, computer, tool),
    chatOwners: chats.owners,
    knownChats: chats.known,
    shownChats: chats.shown,
    lastKnown: snapshots.lastKnown,
    touchOf: (
      route: Parameters<typeof touchOf>[0],
      call: Parameters<typeof touchOf>[1],
    ) => touchOf(route, call, records),
    latest,
    projectSnapshot: snapshots.projectSnapshot,
    work,
    openNews: newsOfOpen,
    overIn: snapshots.overIn,
    reviewedOnly: snapshots.reviewedOnly,
    reviewRequests,
    known: known.answer,
    projectPullsOf,
    // It asks no tool, Git or service.
    async historyOf(of: string) {
      const linked = projects.list();
      const ids = new Set(linked.map((p) => p.id));
      const assignments = projects.allAssignments();
      const runs = workflows.runs().filter((r) => ids.has(r.projectId));
      // Those at work are in the last answer about them, and the others are over.
      const hasOpen = () =>
        undecided(stores).some((d) =>
          [d.id, d.taskId, d.build.requestId].includes(of),
        );
      const seen = new Map(
        (
          work.peek() ?? (hasOpen() ? await work.recent() : undefined)
        )?.designs?.map((d) => [d.id, d]),
      );
      const shownDesigns = designs
        .latest()
        .filter((d) => ids.has(d.projectId))
        .flatMap((d) => seen.get(d.id) ?? designEngine.asDecided(d) ?? []);
      return historyFor(of, {
        runs: await showRuns(stores, runs, assignments, (id) =>
          nameIn(services, id),
        ),
        designs: shownDesigns,
        assignments,
        projects: linked,
      });
    },
    // In place of their stores, which nothing else uses. `server.ts` opens the first one.
    confirmations: createConfirmations(stores.confirmations),
    outside,
    projectView,
    // A random ID of this run of the server. It is not the page token.
    run,
    // What the pages kept of what this touches is wrong after it.
    changed: changes.add,
    services,
    publicOrigin,
    csrf,
    keyFiles,
    removeEndedKeys: createKeyCleaner(),
    directory,
    listedFor,
    records,
    everyTool,
    followServices,
    // One list for the parts of a check, until something changes.
    listedOnce: () =>
      share(
        () =>
          read(
            asked(services.orchestrators),
            undefined,
            undefined,
            undefined,
            workScope,
          ),
        changes,
        { kept: true },
      ).recent,
    readProject,
    view,
    planner: createPlanner(
      services,
      projects,
      bots,
      plans,
      roadmaps,
      splits,
      stores.ownBots,
      workflows,
      designs,
      designEngine.start,
      slots,
      agents.linkedAgents,
      directory,
      fillReview,
      fillEnd,
      (requestId, prompt) => giveSplitKey(stores, address(), requestId, prompt),
      stores.completions,
    ),
    fillReview,
    fillEnd,
    fillReport,
    fillName,
    costEngine,
    designEngine,
    approvalEngine,
    images,
    workflowEngine,
    resultEngine,
    aftermathEngine,
    roadmapEngine,
    splitEngine,
    ...{ lessonEngine, choiceEngine, compassEngine, bugTestEngine },
    ...{ correctionEngine, endEngine, gardenEngine, listEngine, quotaReader },
    ...{ ownEvents, ownQuestions, ownStarts },
    slots,
    address,
    findBlock: (key: string) => findBlock(stores, key),
    findChoice: (key: string) => findChoice(stores, key),
    findDesignCheck: (key: string) => findDesignCheck(stores, key),
    findCheck: (key: string) => findCheck(stores, key),
    findEnd: (key: string) => findEnd(stores, key),
    findJudge: (key: string) => findJudge(stores, key),
    findFix: (key: string) => findFix(stores, key),
    findName: (key: string) => findName(stores, key),
    findReview: (key: string) =>
      findReview(stores, key) ?? bugTestEngine.findReview(key),
    findComparison: bugTestEngine.findComparison,
    findLead: (key: string) => findLead(stores, chats.known(), key),
    findLesson: lessonEngine.find,
    findSplit: (key: string) => findSplit(stores, key),
    findStarter: ownQuestions.findStarter,
    findCompass: compassEngine.find,
    findGarden: gardenEngine.find,
    findTalk: (key: string) => findTalk(stores, key),
    // A linked project where an agent can start now, or what to answer without it.
    async findProject(id: string) {
      const catalog = await directory();
      const project = findLinked(projects, catalog, id);
      return "status" in project
        ? project
        : { catalog: seenBy(project, catalog), project };
    },
    viewProject,
    worktreeCheck,
    worktreeRemover,
    notify: (to: Subscription, message: Message) =>
      services.sendPush(to, message, devices.pushKeys(), publicOrigin!),
    // Waits for the comparisons of pull requests that run.
    compared: overlaps.idle,
    close() {
      endEngine.close();
      closeViews();
      reviewRequests.close();
      worktreeCheck.close();
      costEngine.close();
      resultEngine.close();
      aftermathEngine.close();
      void overlaps.close();
      computers?.close();
      keyFiles.close();
      stores.close();
    },
  };
}

export type Context = ReturnType<typeof createContext>;
