import { randomBytes } from "node:crypto";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { createAgents } from "./agents.ts";
import { notListed } from "./messages.ts";
import {
  discover,
  keepInventories,
  type Catalog,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { createPlanner } from "./plans.ts";
import { type Message, type Subscription } from "./push.ts";
import { createChanges, share } from "./refresh.ts";
import { type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { createSnapshots } from "./snapshots.ts";
import { openStores } from "./storage/index.ts";

// What the routes share.
export function createContext(services: Services, publicOrigin?: string) {
  // The page token.
  const csrf = randomBytes(32).toString("hex");
  const stores = openStores(services.dbPath);
  const { bots, devices, plans, projects } = stores;
  const read = (tools: Orchestrator[]) =>
    discover(tools, projects.enabled, projects.adoptPaths);
  const directory = () => read(services.orchestrators);
  // For what a page shows. A change always uses the other one.
  const kept = keepInventories(services.orchestrators, services.failures);
  const agents = createAgents(projects);
  const snapshots = createSnapshots(services, stores, agents, csrf);
  const findIn = (catalog: Catalog, id: string) => {
    const project = projects
      .visible(catalog.sources.map((d) => d.project))
      .find((p) => p.id === id);
    return project
      ? { catalog, project }
      : notListed(
          catalog,
          "This project is disabled or its workspace is no longer available.",
        );
  };
  const changes = createChanges();
  const overview = share(
    async () => snapshots.overview(await read(kept)),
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
          const found = findIn(await read(kept), id);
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
  return {
    ...stores,
    ...agents,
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
    planner: createPlanner(
      services,
      projects,
      bots,
      plans,
      directory,
      snapshots.projectSnapshot,
    ),
    // A linked project that is shown, or what to answer without it.
    findProject: async (id: string) => findIn(await directory(), id),
    notify: (to: Subscription, message: Message) =>
      services.sendPush(to, message, devices.pushKeys(), publicOrigin!),
    close() {
      for (const view of [overview, ...views.values()]) view.close();
      stores.close();
    },
  };
}

export type Context = ReturnType<typeof createContext>;
