import { randomBytes } from "node:crypto";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { createAgents } from "./agents.ts";
import { findBlock } from "./blocks.ts";
import { createChats } from "./chats.ts";
import { createWorktreeCheck } from "./checks.ts";
import { listWorktrees, removeWorktree } from "./cleanup.ts";
import { createCosts } from "./costs.ts";
import { undecided } from "./decisions.ts";
import { createDesigns } from "./designs.ts";
import { createLessons } from "./lessons.ts";
import { createRoadmaps } from "./roadmaps.ts";
import { findLead } from "./leads.ts";
import { findFix, findReview, giveKey, reviewedIn } from "./reviews.ts";
import { findCheck } from "./verdicts.ts";
import { findLinked, trackProblems, withLinkedOrigins } from "./linked.ts";
import {
  discover,
  keepInventories,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { createMemory } from "./orchestrators/memory.ts";
import { createOverlaps } from "./overlaps.ts";
import { createPlanner } from "./plans.ts";
import { type Message, type Subscription } from "./push.ts";
import { createQuotas } from "./quotas.ts";
import { createChanges, share } from "./refresh.ts";
import { createRemover } from "./removals.ts";
import { createResults } from "./results.ts";
import { type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { createScreenshots } from "./screenshots.ts";
import { createStarts } from "./starts.ts";
import { createSlots } from "./slots.ts";
import { createSnapshots } from "./snapshots.ts";
import { openStores } from "./storage/index.ts";
import { createWorkflows } from "./workflows.ts";

// What the routes share.
export function createContext(
  services: Services,
  publicOrigin?: string,
  // Where an agent on this Mac reaches Ducky.
  address = () => "",
) {
  // The page token.
  const csrf = randomBytes(32).toString("hex");
  const stores = openStores(services.dbPath);
  const {
    bots,
    designs,
    devices,
    plans,
    projects,
    roadmaps,
    tools,
    workflows,
  } = stores;
  const slots = createSlots(stores);
  const quotaReader = createQuotas(services, stores.quotas);
  const costEngine = createCosts(services, stores);
  const resultEngine = createResults(services, stores, costEngine);
  const chats = createChats(stores);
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
    const designers = undecided(stores)
      .filter((design) => design.projectId === projectId)
      .flatMap(({ id, opinions = [] }) => [id, ...opinions.map((o) => o.id)])
      .map((id) => projects.assignment(id));
    return new Set(
      [...steps, ...launches, ...designers, ...learners].flatMap(
        (step) => step?.orchestrator ?? [],
      ),
    );
  };
  const read = async (
    orchestrators: Orchestrator[],
    saved?: (root: string) => string | undefined,
  ) => {
    const catalog = await discover(
      services.git,
      orchestrators,
      projects.enabled,
      {
        adopt: projects.adoptPaths,
        memory,
        saved,
        tools,
      },
    );
    trackProblems(projects, catalog, toolsOf, services.failures);
    return { ...catalog, agents: chats.mark(catalog.agents, catalog) };
  };
  // Only what the tools and Git answer now. Every action uses it.
  const directory = () => read(services.orchestrators);
  const kept = keepInventories(services.orchestrators, services.failures);
  // For what a page shows: the last known answer replaces a missing one.
  const view = async () =>
    withLinkedOrigins(
      projects,
      await read(
        kept,
        (root) => projects.list().find((p) => p.sourceId === root)?.repository,
      ),
    );
  const agents = createAgents(projects, chats.mark, () => reviewedIn(stores));
  const overlaps = createOverlaps(services);
  const images = createScreenshots(services, stores);
  const designEngine = createDesigns(
    services,
    stores,
    agents.linkedAgents,
    directory,
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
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
    (visible) => lessonEngine.shown(visible),
    csrf,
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
    () => worktreeCheck.changed(),
  );
  const roadmapEngine = createRoadmaps(
    services,
    stores,
    agents.linkedAgents,
    workflowEngine.turnOf,
    directory,
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
  );
  const lessonEngine = createLessons(
    ...([services, stores, slots, workflowEngine.turnOf, directory] as const),
    (project, catalog) => snapshots.projectSnapshot(project, catalog),
    () => overview.recent(),
    address,
  );
  // A linked project to read only, so an outage does not hide it.
  async function viewProject(id: string) {
    const catalog = await view();
    const project = findLinked(projects, catalog, id, "read");
    return "status" in project ? project : { catalog, project };
  }
  const changes = createChanges();
  const overview = share(
    async () => snapshots.overview(await view()),
    changes,
    {
      kept: services.shared,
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
        async () => {
          const found = await viewProject(id);
          return "status" in found
            ? found
            : snapshots.projectSnapshot(found.project, found.catalog, true);
        },
        changes,
        {
          kept: services.shared && known,
          lasts: (value) => !("status" in value),
        },
      );
      if (known) views.set(id, view);
    }
    return view;
  }
  const fillReview = (requestId: string, prompt: string, runId: string) =>
    giveKey(stores, address(), requestId, prompt, runId);
  const cleanup = { ...stores, ...agents, directory, services };
  const worktreeCheck = createWorktreeCheck((sourceId) =>
    listWorktrees(cleanup, sourceId),
  );
  const worktreeRemover = createRemover(
    stores.removals,
    worktreeCheck,
    (worktree) => removeWorktree(cleanup, worktree),
    { changed: changes.add, updates: services.updates },
  );
  return {
    ...stores,
    ...agents,
    chatOwners: chats.owners,
    knownChats: chats.known,
    lastKnown: snapshots.lastKnown,
    projectSnapshot: snapshots.projectSnapshot,
    overview,
    projectView,
    // What the pages kept is wrong after this.
    changed: changes.add,
    services,
    publicOrigin,
    csrf,
    directory,
    // One list for the parts of a check, until something changes.
    listedOnce: () => share(directory, changes, { kept: true }).recent,
    view,
    planner: createPlanner(
      services,
      projects,
      bots,
      plans,
      roadmaps,
      workflows,
      designs,
      slots,
      agents.linkedAgents,
      directory,
      snapshots.projectSnapshot,
      fillReview,
    ),
    fillReview,
    costEngine,
    designEngine,
    images,
    workflowEngine,
    resultEngine,
    roadmapEngine,
    lessonEngine,
    quotaReader,
    slots,
    address,
    findBlock: (key: string) => findBlock(stores, key),
    findCheck: (key: string) => findCheck(stores, key),
    findFix: (key: string) => findFix(stores, key),
    findReview: (key: string) => findReview(stores, key),
    findLead: (key: string) => findLead(stores, chats.known(), key),
    findLesson: lessonEngine.find,
    // A linked project where an agent can start now, or what to answer without it.
    async findProject(id: string) {
      const catalog = await directory();
      const project = findLinked(projects, catalog, id);
      return "status" in project ? project : { catalog, project };
    },
    viewProject,
    worktreeCheck,
    worktreeRemover,
    notify: (to: Subscription, message: Message) =>
      services.sendPush(to, message, devices.pushKeys(), publicOrigin!),
    close() {
      for (const view of [overview, ...views.values()]) view.close();
      worktreeCheck.close();
      costEngine.close();
      resultEngine.close();
      void overlaps.close();
      stores.close();
    },
  };
}

export type Context = ReturnType<typeof createContext>;
