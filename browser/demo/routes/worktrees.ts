import {
  occupied,
  unknownWorktree,
  worktreeReasons,
} from "../../../shared/launch.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import {
  isRemoving,
  type Worktree,
  type WorktreeCheck,
  type WorktreeList,
  type WorktreeOffer,
  type WorktreeRemovals,
  type WorktreeResult,
  type WorktreeRun,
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

const notesUrl = (number: number) =>
  "https://github.com/" + notes + "/pull/" + number;

function refusal({ removable, note, files, commits, pr }: Worktree) {
  if (removable) return;
  if (note) return note;
  if (files) return "It has files that are not committed.";
  if (commits) return "It has commits that are not on GitHub.";
  if (pr) return "Its pull request is open.";
}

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
        url: notesUrl(16),
      },
      pulls: [notesUrl(16)],
    },
    {
      id: "/work/worktrees/notes-find-review",
      project: "Notes",
      branch: "review/search-note",
      group: "waiting",
      activeAt: days(8),
      files: 0,
      commits: 0,
      pr: {
        number: 17,
        title: "Find text in the open note",
        url: notesUrl(17),
      },
      pulls: [notesUrl(17)],
      manager: "paseo",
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
      pulls: [pullUrl(8431)],
      manager: "orca",
    },
    // Those of the pull requests that are ready to merge, with a reviewer each.
    {
      id: "/work/worktrees/android-privacy-port",
      branch: "ui/privacy",
      group: "active",
      activeAt: ago(23),
      files: 3,
      commits: 0,
      agents: [
        { id: "demo-3", title: "Port privacy controls", status: "done" },
      ],
      pr: { number: 8428, title: titles[3], url: pullUrl(8428) },
      pulls: [pullUrl(8428)],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-privacy-review",
      branch: "review/privacy",
      group: "active",
      activeAt: ago(40),
      files: 0,
      commits: 0,
      pr: { number: 8428, title: titles[3], url: pullUrl(8428) },
      pulls: [pullUrl(8428)],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-tab-restore",
      branch: "test/tab-restore",
      group: "active",
      activeAt: ago(55),
      files: 0,
      commits: 0,
      pr: {
        number: 8426,
        title: "Test tab restore on API 35",
        url: pullUrl(8426),
      },
      pulls: [pullUrl(8426)],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-tab-restore-review",
      branch: "review/tab-restore",
      group: "active",
      activeAt: ago(32),
      files: 0,
      commits: 0,
      agents: [
        { id: "demo-review", title: "Review tab restoration", status: "done" },
      ],
      pr: {
        number: 8426,
        title: "Test tab restore on API 35",
        url: pullUrl(8426),
      },
      pulls: [pullUrl(8426)],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/notes-find",
      project: "Notes",
      branch: "search-note",
      group: "active",
      activeAt: ago(120),
      files: 0,
      commits: 0,
      agents: [
        { id: "demo-find", title: "Find words in a note", status: "idle" },
      ],
      pr: {
        number: 17,
        title: "Find text in the open note",
        url: notesUrl(17),
      },
      pulls: [notesUrl(17)],
      taskIds: [githubTasks[4].id],
      manager: "paseo",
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
)
  .map((worktree: Partial<Worktree> & Pick<Worktree, "id" | "group">, i) => ({
    project: "Android",
    main: false,
    sourceIds: [checkouts[worktree.project ?? "Android"]],
    head: String(i % 10).repeat(40),
    removable: false,
    agents: [],
    ...worktree,
  }))
  .map((worktree) => ({ ...worktree, refusal: refusal(worktree) }));

const shownList = (): WorktreeList => ({
  worktrees: list.filter((w) =>
    read().sources!.some((p) => w.sourceIds.includes(p.id)),
  ),
  errors: [],
});

const bytes: Record<string, number> = {
  "/work/worktrees/notes-cursor": 412e6,
  "/work/worktrees/android-downloads": 3.4e9,
  [busyWorktree]: 2.9e9,
  "/work/worktrees/notes-search": 96e6,
  "/work/worktrees/notes-find-review": 88e6,
  "/work/worktrees/android-privacy-review": 1.2e9,
  "/work/worktrees/android-tab-restore": 3.1e9,
  "/work/worktrees/android-tab-restore-review": 1.4e9,
  "/work/worktrees/notes-find": 390e6,
};
const measured = new Set<string>();

// The last new one is still measured when the page asks for the first time.
function measure(): WorktreeSizes {
  const safe = list.filter((w) => w.group === "safe").map((w) => w.id);
  const late = safe.findLast((id) => !measured.has(id));
  for (const id of safe) measured.add(id);
  return {
    sizes: Object.fromEntries(
      safe.filter((id) => id !== late).map((id) => [id, bytes[id]]),
    ),
    measuring: !!late,
  };
}

let checks = 0;

// A merge does not wait for the check that follows it.
export function checkAfter(merge: string) {
  checks++;
  setTimeout(() => {
    checks--;
    list = list.map((w): Worktree => {
      if (!w.pulls?.includes(merge)) return w;
      const ended = { ...w, pr: undefined, removable: !w.files };
      return {
        ...ended,
        ...(w.files
          ? { group: "risk" }
          : { group: "safe", reason: "pr-merged" }),
        refusal: refusal(ended),
      };
    });
    changed();
  }, 1500);
}

let run: WorktreeRun | null = null;

function remove(id: string): Partial<WorktreeResult> {
  if (id !== busyWorktree) {
    list = list.filter((w) => w.id !== id);
    return { state: "removed", freed: bytes[id] };
  }
  list = list.map((w) =>
    w.id === id
      ? {
          ...w,
          group: "active",
          reason: undefined,
          removable: false,
          refusal: "It has files that are not committed.",
          files: 1,
          activeAt: ago(0),
        }
      : w,
  );
  return { state: "kept", reason: "It has a new file that is not committed." };
}

async function removeAll({ results, ...rest }: WorktreeRun) {
  const set = (i: number, change: Partial<WorktreeResult>) => {
    results = results.with(i, { ...results[i], ...change });
    run = { ...rest, results };
    changed();
  };
  for (const [i, { id }] of results.entries()) {
    set(i, { state: "removing" });
    await new Promise((resolve) => setTimeout(resolve, 900));
    set(i, remove(id));
  }
}

const removing =
  "Ducky is already removing worktrees. Wait for the result, then try again.";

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
    answer: shownList,
  },
  {
    method: "GET",
    path: "/api/worktrees/check",
    answer: (): WorktreeCheck => ({
      list: shownList(),
      checking: checks > 0,
      sizes: measure(),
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
  { method: "GET", path: "/api/worktrees/run", answer: () => run },
  {
    method: "POST",
    path: "/api/worktrees/remove",
    answer({ value }: Call<WorktreeRemovals>) {
      if (isRemoving(run)) throw new Refusal(409, removing);
      run = {
        id: crypto.randomUUID(),
        projectId: value.projectId,
        results: value.worktrees.map((w) => ({ ...w, state: "waiting" })),
      };
      void removeAll(run);
      return run;
    },
  },
  {
    method: "POST",
    path: "/api/worktrees/dismiss",
    answer({ value }: Call<Pick<WorktreeRun, "id">>) {
      if (run?.id !== value.id) return;
      if (isRemoving(run)) throw new Refusal(409, removing);
      run = null;
    },
  },
];
