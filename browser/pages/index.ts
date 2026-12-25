import { attention } from "./Attention.tsx";
import { anrs, crashes } from "./Issues.tsx";
import { myTasks } from "./MyTasks.tsx";
import { overview } from "./Overview.tsx";
import { projects } from "./Projects.tsx";
import { pullRequests, reviews } from "./PullRequests.tsx";
import { settings } from "./Settings.tsx";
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
  settings,
] as const;
