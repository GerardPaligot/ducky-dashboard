import {
  occupied,
  unknownWorktree,
  worktreeReasons,
} from "../../../shared/launch.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import {
  type Worktree,
  type WorktreeList,
  type WorktreeOffer,
  type WorktreeRemoval,
  type WorktreeRemoved,
  type WorktreeSizes,
} from "../../../shared/schema/worktrees.ts";
import { ago, days, notes, pullUrl } from "../data/basics.ts";
import { work } from "../data/folders.ts";
import { android } from "../data/projects.ts";
import { githubTasks, titles } from "../data/tasks.ts";
import { source as recipes } from "../data/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed, read } from "../state.ts";
import { projectOf, withOutage } from "./projects.ts";
import { pullOf } from "./pulls.ts";

// Its files change between the check and the removal.
const busyWorktree = "/work/worktrees/android-tab-colors";

const checkouts: Record<string, string> = {
  Android: android,
  Notes: work + "/notes",
  Recipes: recipes.id,
};

let list: Worktree[] = (
  [
    {
      id: "/work/worktrees/android-privacy",
      branch: "ui/privacy-settings",
      group: "risk",
      activeAt: days(16),
      files: 3,
      commits: 2,
    },
    {
      id: "/work/worktrees/notes-import",
      project: "Notes",
      branch: "import-from-html",
      group: "risk",
      activeAt: days(41),
      files: 0,
      commits: 1,
    },
    // The two of a completed task.
    {
      id: "/work/worktrees/notes-cursor-tests",
      project: "Notes",
      branch: "test/cursor-after-sync",
      group: "risk",
      activeAt: ago(190),
      files: 0,
      commits: 4,
      taskIds: [githubTasks[3].id],
    },
    {
      id: "/work/worktrees/notes-cursor",
      project: "Notes",
      branch: "fix/cursor-after-sync",
      group: "safe",
      reason: "task-complete",
      removable: true,
      activeAt: ago(200),
      files: 0,
      commits: 0,
      taskIds: [githubTasks[3].id],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-tracker-rules",
      branch: "update/tracker-rules",
      group: "unknown",
      note: "Ducky could not read its files.",
      activeAt: days(12),
      commits: 0,
    },
    {
      id: "/work/old/android-startup",
      branch: "perf/startup-trace",
      group: "missing",
      removable: true,
      activeAt: days(63),
    },
    {
      id: "/work/old/android-experiment",
      branch: undefined,
      group: "missing",
      note: "It has no branch, and its commits may not be on GitHub.",
      activeAt: days(70),
    },
    {
      id: "/work/worktrees/android-downloads",
      branch: "fix/download-progress",
      group: "safe",
      reason: "pr-merged",
      removable: true,
      activeAt: days(9),
      files: 0,
      commits: 0,
      agents: [{ id: "demo-old", title: "Show progress", status: "done" }],
      manager: "paseo",
    },
    {
      id: busyWorktree,
      branch: "ui/tab-colors",
      group: "safe",
      reason: "pr-closed",
      removable: true,
      activeAt: days(14),
      files: 0,
      commits: 0,
      manager: "orca",
    },
    {
      id: "/work/worktrees/notes-search",
      project: "Notes",
      branch: "search-in-notes",
      group: "safe",
      reason: "inactive",
      removable: true,
      activeAt: days(22),
      files: 0,
      commits: 0,
    },
    {
      id: "/work/worktrees/notes-export",
      project: "Notes",
      branch: "export-markdown",
      group: "waiting",
      activeAt: days(8),
      files: 0,
      commits: 0,
      pr: {
        number: 16,
        title: "Write notes as Markdown files",
        url: "https://github.com/" + notes + "/pull/16",
      },
    },
    {
      id: "/work/worktrees/android-input-focus",
      branch: "fix/input-focus",
      group: "active",
      activeAt: ago(4),
      files: 2,
      commits: 0,
      agents: [
        { id: "demo-0", title: "Restore focus on reopen", status: "running" },
      ],
      pr: { number: 8431, title: titles[0], url: pullUrl(8431) },
      manager: "orca",
    },
    {
      id: android,
      main: true,
      branch: "develop",
      group: "kept",
      note: "This is the main checkout.",
      activeAt: days(11),
      files: 0,
      commits: 0,
    },
    {
      id: checkouts.Notes,
      project: "Notes",
      main: true,
      branch: "main",
      group: "kept",
      note: "This is the main checkout.",
      activeAt: days(9),
      files: 0,
      commits: 0,
    },
    {
      id: recipes.id,
      project: "Recipes",
      main: true,
      branch: "main",
      group: "kept",
      note: "This is the main checkout.",
      activeAt: days(8),
      files: 0,
      commits: 0,
    },
  ] satisfies Partial<Worktree>[]
).map((worktree: Partial<Worktree> & Pick<Worktree, "id" | "group">, i) => ({
  project: "Android",
  main: false,
  sourceIds: [checkouts[worktree.project ?? "Android"]],
  head: String(i % 10).repeat(40),
  removable: false,
  agents: [],
  ...worktree,
}));

// The last one is still measured when the page asks for the first time.
const sizes: Record<string, number> = {
  "/work/worktrees/notes-cursor": 412e6,
  "/work/worktrees/android-downloads": 3.4e9,
  [busyWorktree]: 2.9e9,
  "/work/worktrees/notes-search": 96e6,
};
let measuring = true;

function measure(): WorktreeSizes {
  const shown = Object.entries(sizes).slice(0, measuring ? -1 : undefined);
  const answer = { sizes: Object.fromEntries(shown), measuring };
  measuring = false;
  return answer;
}

async function remove(id: string): Promise<WorktreeRemoved> {
  await new Promise((resolve) => setTimeout(resolve, 900));
  const busy = id === busyWorktree;
  list = busy
    ? list.map((w) =>
        w.id === id
          ? {
              ...w,
              group: "active",
              reason: undefined,
              removable: false,
              files: 1,
              activeAt: ago(0),
            }
          : w,
      )
    : list.filter((w) => w.id !== id);
  changed();
  if (busy) throw new Refusal(409, "It has a new file that is not committed.");
  return { removed: true, freed: sizes[id] };
}

export const worktrees: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/worktree",
    answer({ params, query }): WorktreeOffer {
      const data = read();
      const tool = query.get("orchestrator") as OrchestratorId;
      const { branch } = pullOf(params.id, query.get("pr"));
      const id = data.agents.find((a) => a.branch === branch)?.workspace?.id;
      if (!id) return { reason: worktreeReasons.none };
      if (occupied(data, id)) return { reason: worktreeReasons.occupied };
      return data.agents.some(
        (a) => a.workspace?.id === id && a.orchestrator === tool,
      )
        ? { id }
        : { reason: unknownWorktree(tool) };
    },
  },
  {
    method: "GET",
    path: "/api/worktrees",
    answer: (): WorktreeList => ({
      worktrees: list.filter((w) =>
        read().sources!.some((p) => w.sourceIds.includes(p.id)),
      ),
      errors: [],
    }),
  },
  {
    method: "GET",
    path: "/api/projects/:id/worktrees",
    answer({ params }): WorktreeList {
      const { sourceId } = projectOf(params.id);
      const source = withOutage(read()).sources?.find((s) => s.id === sourceId);
      if (source?.outage?.blocked)
        throw new Refusal(502, "Ducky could not check Paseo.");
      return {
        worktrees: list.filter((w) => w.sourceIds.includes(sourceId)),
        errors: [],
      };
    },
  },
  { method: "GET", path: "/api/worktrees/sizes", answer: measure },
  {
    method: "POST",
    path: "/api/worktrees/remove",
    answer: ({ value }: Call<WorktreeRemoval>) => remove(value.id),
  },
];
