import { openActivity } from "./activity.ts";
import { openBackups } from "./backups.ts";
import { openDevices } from "./devices.ts";
import { openPlans } from "./plans.ts";
import { openProgress } from "./progress.ts";
import { openProjects } from "./projects.ts";
import { openPulls } from "./pulls.ts";

// Without a path, nothing outlives the server.
export function openStores(dbPath?: string) {
  const path = dbPath ?? ":memory:";
  // One line for each, in alphabetical order.
  const stores = {
    activity: openActivity(path),
    backups: openBackups(dbPath),
    devices: openDevices(path),
    plans: openPlans(path),
    progress: openProgress(path),
    projects: openProjects(path),
    pulls: openPulls(path),
  };
  return {
    ...stores,
    close: () => Object.values(stores).forEach((store) => store.close()),
  };
}

export type Stores = ReturnType<typeof openStores>;
