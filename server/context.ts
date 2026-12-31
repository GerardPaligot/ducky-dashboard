import { randomBytes, randomUUID } from "node:crypto";
import { type Git } from "./git.ts";
import { noteOfIdea } from "./ideas.ts";
import { jobsOf } from "../shared/bug-tests.ts";
import { completionLaunches } from "../shared/completions.ts";
import { concerns, hasAgents } from "../shared/services.ts";
import { hasCode } from "../shared/tasks.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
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
import { undecided } from "./decisions.ts";
import { findDesignCheck } from "./design-checks.ts";
import { createDesigns } from "./designs.ts";
import { createChoices } from "./choices.ts";
import { createCompass } from "./compass.ts";
import { createCorrections } from "./corrections.ts";
import { createGarden } from "./garden.ts";
import { createKeyCleaner } from "./keys-end.ts";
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
} from "./orchestrators/index.ts";
import { type GuardedTool, type ToolReads } from "./orchestrators/guarded.ts";
import { createMemory } from "./orchestrators/memory.ts";
import { createOutside } from "./outside.ts";
import { createOverlaps } from "./overlaps.ts";
import { createPlanner } from "./plans.ts";
import { type Message, type Subscription } from "./push.ts";
import { createQuotas } from "./quotas.ts";
import { createChanges, share } from "./refresh.ts";
import { waits } from "./sources/cache.ts";
import { keepPages, pageText } from "./pages.ts";
import { showRuns } from "./shown-runs.ts";
import { createRefreshLog, timed } from "./refresh-log.ts";
import { historyFor } from "../shared/history.ts";
import { createRemover } from "./removals.ts";
import { createResults } from "./results.ts";
import { type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { createScreenshots } from "./screenshots.ts";
import { createStarts } from "./starts.ts";
import { createSlots } from "./slots.ts";
import { createSnapshots } from "./snapshots.ts";
import { openStores } from "./storage/index.ts";
import { createLatest, learnEnds } from "./latest.ts";
import { createTalks, findTalk, withoutTalks } from "./talks.ts";
import { createToolReader } from "./tools.ts";
import {
  touchNames,
  touchOf,
  touching,
  type Records,
  type Touch,
} from "./touched.ts";
import { createWorkflows } from "./workflows.ts";

// The same object, whose calls count for the part "Git" of a refresh.
const timedCalls = (git: Git): Git =>
  new Proxy(git, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const made: unknown = value.apply(target, args);
        return made instanceof Promise ? timed("Git", () => made) : made;
      };
    },
  });

// An agent of a tool that its project does not use any more is still there until it ended
// and the owner read what it said.
const isGoingOn = ({ status, unread }: Pick<Agent, "status" | "unread">) =>
  ["running", "waiting"].includes(status) || unread;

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
  // Code is a choice for the whole folder. The agent tools are one for each project.
  const isAlone = (root: string) =>
    projects.list().some((p) => p.sourceId === root && !hasCode(p));
  const baseIn = (root: string) =>
    projects.all().find((p) => p.sourceId === root && p.services.code.base)
      ?.services.code.base;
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
  const keyFiles = openKeyFiles(given.dbPath);
  const guardedTools = new WeakMap<object, GuardedTool>();
  const services: Services = Object.create(given, {
    ...ends,
    git: {
      get: () => {
        const { git } = given;
        if (!gits.has(git))
          gits.set(git, timedCalls(withLocalDefaults(git, isAlone, baseIn)));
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
    whyClick: { value: (taskIds: string[]) => outside.whyClick(taskIds) },
    // Over the ends, so that a read with two names still says that one ended.
    ...withNames(Object.create(given, ends), stores, () => services.git),
    compassNames: {
      value: (project: DuckyProject) => namesOf({ services, stores }, project),
    },
    ideaNote: {
      value: (...asked: Parameters<NonNullable<Services["ideaNote"]>>) =>
        noteOfIdea(stores, ...asked),
    },
  }) as Services;
  const outside = createOutside({ services, stores });
  const without = () => {
    const linked = projects.list();
    const rootsOf = (own: (project: DuckyProject) => boolean) =>
      new Set(linked.filter(own).map((p) => p.sourceId));
    return {
      agents: rootsOf((p) => !hasAgents(p)),
      code: rootsOf((p) => !hasCode(p)),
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
    tools,
    workflows,
  } = stores;
  const slots = createSlots(stores, (ref) => services.tools?.missing(ref));
  // What the reads of the background need to know after each change of the projects.
  function followServices() {
    const linked = projects.list();
    services.gate.follow(linked);
    answers.save(services.pausedAnswers(linked));
  }
  services.restoreAnswers(answers.list());
  services.gate.follow(projects.list());
  services.followWritten(stores.written.list);
  // Whether something in Ducky needs this tool. An agent of a removed project that works
  // without a click still takes a place.
  const isUsed = (tool: OrchestratorId) => {
    const linked = projects.all();
    return (
      [...projects.enabled()].some((root) => {
        const own = linked.filter((p) => p.sourceId === root);
        // A folder without tasks shows the agents of every tool.
        return !own.length || own.some((p) => concerns(p, tool));
      }) ||
      projects.unattended().some((a) => !a.ended && a.orchestrator === tool)
    );
  };
  // Also a tool where Ducky started an agent before. It can still have what the agent used.
  const wasUsed = (tool: OrchestratorId) =>
    isUsed(tool) ||
    projects
      .all()
      .some((p) =>
        projects.assignments(p.id).some((a) => a.orchestrator === tool),
      );
  const quotaReader = createQuotas(services, stores.quotas, isUsed);
  services.tools = createToolReader(services, stores.toolList, isUsed);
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
  // The tools that its workflows and its open designs use, also for what the owner
  // started on their pull requests. While something is planned, also those of its other
  // launches, because a planned start waits until Ducky knows that nobody works there.
  const toolsOf = (projectId: string) => {
    const live = workflows
      .runs()
      .filter((run) => !run.dismissed && run.state.kind !== "stopped");
    const pulls = new Set(live.flatMap((run) => run.pull?.number ?? []));
    const steps = live
      .filter((run) => run.projectId === projectId)
      .flatMap(({ id, next: { review, fix, final, conflicts } }) => [
        ...[projects.assignment(id), ...(review ?? []), fix, conflicts],
        ...[final?.check, final?.author, final?.findings, final?.ci],
      ]);
    const planned = !!createStarts({ plans, roadmaps }).list().length;
    const launches =
      pulls.size || planned
        ? projects
            .allAssignments()
            .filter(
              (a) =>
                a.projectId === projectId &&
                (pulls.has(a.prNumber!) || (planned && !a.ended)),
            )
        : [];
    const learners = stores.lessons
      .list()
      .filter((l) => l.projectId === projectId && l.state.kind === "working")
      .map((l) => projects.assignment(l.id));
    const gardeners = stores.garden.looks
      .list()
      .filter((l) => l.projectId === projectId && l.state.kind === "working")
      .map((l) => projects.assignment(l.id));
    const guides = [
      ...stores.compass.proposals.list(),
      ...stores.compass.tests.list(),
    ]
      .filter((c) => c.projectId === projectId)
      .flatMap(({ id, state }) =>
        state.kind === "working" || state.kind === "writing"
          ? [id]
          : state.kind === "testing"
            ? [state.launch]
            : [],
      )
      .map((id) => projects.assignment(id));
    const testers = stores.bugTests
      .running()
      .filter((test) => test.projectId === projectId)
      .flatMap((test) => jobsOf(test))
      .filter((job) => job.state === "working")
      .map((job) => projects.assignment(job.id));
    const enders = stores.completions
      .open()
      .filter((c) => c.projectId === projectId && c.events.length > 0)
      .flatMap((c) => [c.id, ...completionLaunches(c)])
      .map((id) => projects.assignment(id))
      .filter((a) => a && !a.ended);
    const designers = undecided(stores)
      .filter((design) => design.projectId === projectId)
      .flatMap(({ id, opinions = [] }) => [id, ...opinions.map((o) => o.id)])
      .map((id) => projects.assignment(id));
    return new Set(
      [
        ...steps,
        ...launches,
        ...designers,
        ...enders,
        ...learners,
        ...gardeners,
        ...guides,
        ...testers,
      ].flatMap((step) => step?.orchestrator ?? []),
    );
  };
  // What each tool listed when it last answered, and when.
  const lastSeen = new Map<
    OrchestratorId,
    { at: number; agents: Catalog["agents"] }
  >();
  // Whether something of the project is not finished in this tool. Of a silent one, Ducky
  // knows what it listed before, and what Ducky started there since.
  function hasWork({ id, sourceId }: DuckyProject, tool: OrchestratorId) {
    const seen = lastSeen.get(tool);
    return (
      toolsOf(id).has(tool) ||
      seen?.agents.some((a) => a.sourceId === sourceId && isGoingOn(a)) ||
      projects
        .assignments(id)
        .some(
          (a) =>
            a.orchestrator === tool &&
            !a.ended &&
            Date.parse(a.createdAt) >= (seen?.at ?? 0),
        )
    );
  }
  // A tool that the owner removed is asked until its last agent there ends.
  function settleLeaving(
    tools: ToolReads[],
    { agents, errors, older }: Catalog,
    at: number,
  ) {
    for (const { id } of tools)
      if (!errors.includes(id) && !older.includes(id))
        lastSeen.set(id, {
          at,
          agents: agents.filter((a) => a.orchestrator === id),
        });
    for (const project of projects.list()) {
      const { agents: own } = project.services;
      const leaving = own.leaving?.filter((tool) => hasWork(project, tool));
      if (leaving?.length !== own.leaving?.length)
        projects.rebind({
          ...project,
          services: {
            ...project.services,
            agents: { ...own, leaving: leaving?.length ? leaving : undefined },
          },
        });
    }
  }
  const read = async (
    orchestrators: ToolReads[],
    saved?: (root: string) => string | undefined,
    again?: (root: string) => boolean,
  ) => {
    const at = Date.now();
    const catalog = await discover(
      services.git,
      orchestrators.map((tool) => ({
        ...tool,
        inventory: (late) => timed("agent tools", () => tool.inventory(late)),
      })),
      projects.enabled,
      {
        adopt: projects.adoptPaths,
        memory,
        saved,
        again,
        tools,
        without: without(),
      },
    );
    settleLeaving(orchestrators, catalog, at);
    services.gate.follow(projects.list());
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
  const directory: Directory = (tools) =>
    read(tools ? services.orchestrators : asked(services.orchestrators));
  // Also the tools that no project uses. The owner chooses among them, and an agent can
  // work there.
  const everyTool = () => directory("every");
  const kept = keepInventories(services.orchestrators, services.failures);
  // For what a page shows: the last known answer replaces a missing one.
  const view = async (again?: (root: string) => boolean) => {
    const linked = projects.list();
    const catalog = await read(
      asked(kept),
      (root) =>
        linked.find((p) => p.sourceId === root && hasCode(p))?.repository,
      again,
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
  const overlaps = createOverlaps(services, () => startsNow(stores));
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
  const snapshots = createSnapshots(
    services,
    stores,
    agents,
    chats,
    designEngine,
    overlaps.show,
    images.shown,
    (visible) => roadmapEngine.shown(visible),
    (visible) => ({
      lessons: lessonEngine.shown(visible),
      compass: compassEngine.shown(visible),
      garden: gardenEngine.shown(visible),
      outside: outside.shown(),
    }),
    talks,
    csrf,
    (agent) => workflowEngine.asksInTask(agent),
    latest,
  );
  const workflowEngine = createWorkflows(
    services,
    stores,
    slots,
    agents.linkedAgents,
    directory,
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
    () => overview.recent(),
    address,
    // In the background, because it takes long.
    () => worktreeCheck.changed(afterAnswer),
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
  const proposing = {
    ...{ services, stores, turnOf: workflowEngine.turnOf, directory, address },
    projectSnapshot: (project: DuckyProject, catalog: Catalog) =>
      snapshots.projectSnapshot(project, catalog),
  };
  const choiceEngine = createChoices(stores);
  const correctionEngine = createCorrections(choiceEngine, stores);
  const lessonEngine = createLessons(
    proposing,
    slots,
    () => overview.recent(),
    correctionEngine,
  );
  const gardenEngine = createGarden(proposing, slots, () => overview.recent());
  const compassEngine = createCompass(proposing, choiceEngine, () =>
    overview.recent(),
  );
  const bugTestEngine = createBugTests({
    ...{ services, stores, slots, directory, address },
    ...{ costEngine, resultEngine, turnOf: workflowEngine.turnOf },
    projectSnapshot: (project, catalog) =>
      snapshots.projectSnapshot(project, catalog),
  });
  const changes = createChanges();
  // What the last catalog of the pages said.
  let lastView: Awaited<ReturnType<typeof view>> | undefined;
  const keptView = async (again?: (root: string) => boolean) =>
    (lastView = await view(again));
  // One catalog for the pages that are read at the same time. A full refresh of the
  // overview starts a new one.
  const catalogs = share(() => keptView(), changes, { kept: services.shared });
  // The builds after one change share a catalog too.
  let after: { count: number; catalog: ReturnType<typeof view> } | undefined;
  // The agent tools and Git are asked again for the touched projects only.
  function catalogAfter(touch: Touch) {
    if (!lastView || touch.kind === "everything") return catalogs.next();
    // Nothing outside Ducky changed.
    if (touch.kind === "ducky") return Promise.resolve(lastView);
    const count = changes.count();
    if (after?.count !== count) {
      const roots = new Set(
        projects
          .all()
          .filter((p) => touch.ids.includes(p.id))
          .map((p) => p.sourceId),
      );
      after = { count, catalog: keptView((root) => roots.has(root)) };
    }
    return after.catalog;
  }
  // A linked project to read only, so an outage does not hide it.
  async function viewProject(id: string, listed?: ReturnType<typeof view>) {
    const catalog = await (listed ?? catalogs.recent());
    const project = findLinked(projects, catalog, id, "read");
    return "status" in project ? project : { catalog, project };
  }
  // The first full refresh after a start waits for every source, so that what was
  // saved is not replaced by a page without its lists.
  let refreshed = false;
  const waiting = <T>(touch: Touch | undefined, build: () => Promise<T>) =>
    waits.run({ touched: !!touch, unhurried: !refreshed && !touch }, build);
  const run = randomUUID();
  const slowness = createRefreshLog((line) => services.failures?.note(line));
  const pages = keepPages(stores.pages, () => projects.list());
  const overview = share(
    (touch) =>
      waiting(touch, async () => {
        const make = async () =>
          snapshots.overview(
            await (touch ? catalogAfter(touch) : catalogs.next()),
          );
        // Only a full refresh says how slow Ducky is.
        const built = await (touch ? make() : slowness.refresh(make));
        if (!touch) refreshed = true;
        return built;
      }),
    changes,
    {
      kept: services.shared,
      text: pageText,
      saved: () => pages.saved("overview"),
      refreshed: (json) => pages.refreshed("overview", json),
    },
  );
  const views = new Map<string, ReturnType<typeof share<Snapshot | Answer>>>();
  // What the page of a project shows.
  function projectView(id: string) {
    let view = views.get(id);
    if (!view) {
      // Anyone can ask for an address that has no project.
      const known = projects.list().some((p) => p.id === id);
      view = share<Snapshot | Answer>(
        (touch) =>
          waiting(touch, async () => {
            const found = await viewProject(id, touch && catalogAfter(touch));
            return "status" in found
              ? found
              : snapshots.projectSnapshot(found.project, found.catalog, true);
          }),
        changes,
        {
          kept: services.shared && known,
          lasts: (value) => !("status" in value),
          concerns: touching(id),
          text: (value) => ("status" in value ? "" : pageText(value)),
          saved: () => (known ? pages.saved(id) : undefined),
          refreshed: (json) => pages.refreshed(id, json),
        },
      );
      if (known) views.set(id, view);
    }
    return view;
  }
  const fillReview = (requestId: string, prompt: string, runId: string) =>
    giveKey(stores, address(), requestId, prompt, runId);
  // The owner can start an agent in any tool, and its worktree must stay.
  const cleanup = { ...stores, ...agents, services, directory: everyTool };
  const worktreeCheck = createWorktreeCheck((sourceId) =>
    listWorktrees(cleanup, sourceId),
  );
  const records: Records = {
    projects: () => projects.list(),
    projectOf: (id) =>
      projects.assignment(id)?.projectId ??
      [
        workflows.runs(),
        designs.latest(),
        plans.list(),
        roadmaps.list(),
        stores.lessons.list(),
        stores.compass.proposals.list(),
        stores.compass.tests.list(),
        stores.garden.looks.list(),
        stores.garden.cleanups.list(),
      ]
        .flatMap((list): { id?: string; projectId?: string }[] => list)
        .find((record) => record.id === id)?.projectId,
  };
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
    chatOwners: chats.owners,
    knownChats: chats.known,
    lastKnown: snapshots.lastKnown,
    touchOf: (
      route: Parameters<typeof touchOf>[0],
      call: Parameters<typeof touchOf>[1],
    ) => touchOf(route, call, records),
    latest,
    projectSnapshot: snapshots.projectSnapshot,
    overview,
    // It asks no tool, Git or service, so only the designs come from the last refresh.
    // Before the first one after a start, a design waits for it.
    async historyOf(of: string) {
      const linked = projects.list();
      const ids = new Set(linked.map((p) => p.id));
      const assignments = projects.allAssignments();
      const runs = workflows.runs().filter((r) => ids.has(r.projectId));
      const hasDesign = () =>
        designs
          .latest()
          .some((d) => [d.id, d.taskId, d.build.requestId].includes(of));
      const whole =
        overview.peek() ?? (hasDesign() ? await overview.recent() : undefined);
      return historyFor(of, {
        runs: await showRuns(stores, runs, assignments),
        designs: whole?.designs ?? [],
        assignments,
        projects: linked,
      });
    },
    // In place of its store, which nothing else uses.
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
    everyTool,
    followServices,
    // One list for the parts of a check, until something changes.
    listedOnce: () => share(() => directory(), changes, { kept: true }).recent,
    view,
    planner: createPlanner(
      services,
      projects,
      bots,
      plans,
      roadmaps,
      workflows,
      designs,
      designEngine.start,
      slots,
      agents.linkedAgents,
      directory,
      fillReview,
      fillEnd,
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
    ...{ lessonEngine, choiceEngine, compassEngine, bugTestEngine },
    ...{ correctionEngine, gardenEngine },
    quotaReader,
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
      for (const view of [overview, ...views.values()]) view.close();
      pages.flush();
      worktreeCheck.close();
      costEngine.close();
      resultEngine.close();
      aftermathEngine.close();
      void overlaps.close();
      keyFiles.close();
      stores.close();
    },
  };
}

export type Context = ReturnType<typeof createContext>;
