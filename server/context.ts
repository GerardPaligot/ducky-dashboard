import { randomBytes } from "node:crypto";
import { createAgents } from "./agents.ts";
import { notListed } from "./messages.ts";
import { discover } from "./orchestrators/index.ts";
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
  const { devices, plans, projects } = stores;
  const directory = () =>
    discover(services.orchestrators, projects.enabled, projects.adoptPaths);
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
    planner: createPlanner(
      services,
      projects,
      plans,
      directory,
      snapshots.projectSnapshot,
    ),
    // A linked project that is shown, or what to answer without it.
    async findProject(id: string) {
      const catalog = await directory();
      const project = projects
        .visible(catalog.sources.map((d) => d.project))
        .find((p) => p.id === id);
      return project
        ? { catalog, project }
        : notListed(
            catalog,
            "This project is disabled or its workspace is no longer available.",
          );
    },
    notify: (to: Subscription, message: Message) =>
      services.sendPush(to, message, devices.pushKeys(), publicOrigin!),
  };
}

export type Context = ReturnType<typeof createContext>;
