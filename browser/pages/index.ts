import { agents } from "./Agents.tsx";
import { devices } from "./Devices.tsx";
import { overview } from "./Overview.tsx";
import { projects } from "./Projects.tsx";
import { pullRequests, reviews } from "./PullRequests.tsx";
import { settings } from "./Settings.tsx";
import { teams } from "./Teams.tsx";
import { updates } from "./Updates.tsx";
import { worktrees } from "./Worktrees.tsx";

// In the order of the menu.
export const pages = [
  overview,
  projects,
  pullRequests,
  reviews,
  worktrees,
  agents,
  teams,
  devices,
  settings,
  updates,
] as const;
