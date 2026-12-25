import { agents } from "./Agents.tsx";
import { attention } from "./Attention.tsx";
import { devices } from "./Devices.tsx";
import { anrs, crashes } from "./Issues.tsx";
import { localProjects } from "./LocalProjects.tsx";
import { myTasks } from "./MyTasks.tsx";
import { overview } from "./Overview.tsx";
import { projects } from "./Projects.tsx";
import { pullRequests, reviews } from "./PullRequests.tsx";
import { updates } from "./Updates.tsx";
import { worktrees } from "./Worktrees.tsx";

// In the order of the menu.
export const pages = [
  overview,
  attention,
  projects,
  myTasks,
  pullRequests,
  reviews,
  worktrees,
  crashes,
  anrs,
  localProjects,
  agents,
  devices,
  updates,
] as const;
