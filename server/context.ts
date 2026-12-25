import { randomBytes } from "node:crypto";
import { createAgents } from "./agents.ts";
import { findLinked } from "./linked.ts";
import { discover } from "./orchestrators/index.ts";
import { createMemory } from "./orchestrators/memory.ts";
import { createPlanner } from "./plans.ts";
import { type Message, type Subscription } from "./push.ts";
import { type Services } from "./services.ts";
import { createSnapshots } from "./snapshots.ts";
import { openStores } from "./storage/index.ts";

// What the routes share.
export function createContext(services: Services, publicOrigin?: string) {
  // The page token.
  const csrf = randomBytes(32).toString("hex");
  const stores = openStores(services.dbPath);
  const { devices, plans, projects, tools } = stores;
  const memory = createMemory();
  const read = (saved?: (root: string) => string | undefined) =>
    discover(services.orchestrators, projects.enabled, {
      adopt: projects.adoptPaths,
      memory,
      saved,
      tools,
    });
  // Only what the tools and Git answer now. Every action uses it.
  const directory = () => read();
  // For what the page shows: the last known answer replaces a missing one.
  const view = () =>
    read(
      (root) => projects.list().find((p) => p.sourceId === root)?.repository,
    );
  const agents = createAgents(projects);
  const snapshots = createSnapshots(services, stores, agents, csrf);
  return {
    ...stores,
    ...agents,
    ...snapshots,
    services,
    publicOrigin,
    csrf,
    directory,
    view,
    planner: createPlanner(
      services,
      projects,
      plans,
      directory,
      snapshots.projectSnapshot,
    ),
    // A linked project where an agent can start now, or what to answer without it.
    async findProject(id: string) {
      const catalog = await directory();
      const project = findLinked(projects, catalog, id);
      return "status" in project ? project : { catalog, project };
    },
    // The same to read it only, so an outage does not hide it.
    async viewProject(id: string) {
      const catalog = await view();
      const project = findLinked(projects, catalog, id, "read");
      return "status" in project ? project : { catalog, project };
    },
    notify: (to: Subscription, message: Message) =>
      services.sendPush(to, message, devices.pushKeys(), publicOrigin!),
  };
}

export type Context = ReturnType<typeof createContext>;
