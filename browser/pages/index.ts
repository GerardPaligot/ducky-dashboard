import { agents } from "./Agents.tsx";
import { devices } from "./Devices.tsx";
import { anrs, crashes } from "./Issues.tsx";
import { overview } from "./Overview.tsx";
import { projects } from "./Projects.tsx";
import { pullRequests, reviews } from "./PullRequests.tsx";
import { settings } from "./Settings.tsx";
import { team } from "./Team.tsx";
import { updates } from "./Updates.tsx";
import { worktrees } from "./Worktrees.tsx";

// In the order of the menu.
export const pages = [
  overview,
  projects,
  pullRequests,
  reviews,
  worktrees,
  crashes,
  anrs,
  agents,
  team,
  devices,
  settings,
  updates,
] as const;
