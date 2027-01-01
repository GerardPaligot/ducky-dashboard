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
  type WorktreeKeeping,
  type WorktreeList,
  type WorktreeOffer,
  type WorktreeRemovals,
  type WorktreeResult,
  type WorktreeRun,
  type WorktreeSizes,
} from "../../../shared/schema/worktrees.ts";
import { names } from "../data/pulls.ts";
import { ago, days, notes, pullUrl } from "../data/basics.ts";
import { work } from "../data/folders.ts";
import { android } from "../data/projects.ts";
import { asanaTasks, githubTasks, titles } from "../data/tasks.ts";
import * as recipes from "../data/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed, read } from "../state.ts";
import { projectOf, withOutage } from "./projects.ts";
import { pullOf } from "./pulls.ts";

// Its files change between the check and the removal.
const busyWorktree = "/work/worktrees/android-tab-colors";

const notesUrl = (number: number) =>
  "https://github.com/" + notes + "/pull/" + number;

const checkouts: Record<string, string> = {
  Android: android,
  Notes: work + "/notes",
  Recipes: recipes.source.id,
};

// An agent as its worktree lists it.
const worker = (agentId: string) => {
  const { id, title, status } = read().agents.find((a) => a.id === agentId)!;
  return { id, title, status };
};

let list: Worktree[] = (
  [
    {
      id: "/work/worktrees/android-privacy",
      title: titles[3],
      branch: "ui/privacy-settings",
      group: "risk",
      activeAt: days(16),
      files: 3,
      commits: 2,
      taskIds: [asanaTasks[3].id],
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
      title: githubTasks[3].title,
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
      title: githubTasks[3].title,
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
      title: titles[6],
      branch: "update/tracker-rules",
      group: "unknown",
      note: "Git could not read it. Run git status there to see why.",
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
      note: "It has no branch, and its commits may be nowhere else. Create a branch from its commit first.",
      activeAt: days(70),
    },
    {
      id: "/work/worktrees/android-downloads",
      title: "Show the progress of each download",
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
      title: "Give each group of tabs its own color",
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
      title: "Compare two ways to search in notes",
      branch: "search-in-notes",
      group: "safe",
      reason: "inactive",
      removable: true,
      activeAt: days(22),
      files: 0,
      commits: 0,
      agents: [
        {
          id: "demo-search",
          title: "Compare two ways to search in notes",
          status: "done",
        },
      ],
    },
    // The owner keeps it.
    {
      id: "/work/worktrees/android-reader",
      branch: "try/reader-mode",
      group: "safe",
      kept: true,
      reason: "inactive",
      removable: true,
      activeAt: days(34),
      files: 0,
      commits: 0,
    },
    {
      id: "/work/worktrees/notes-export",
      project: "Notes",
      title: "Write notes as Markdown files",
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
      title: "Review the search in a note",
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
      title: titles[0],
      branch: names[0].local,
      remote: names[0].remote,
      group: "active",
      note: "An agent is working there.",
      activeAt: ago(4),
      files: 2,
      commits: 0,
      agents: [worker("demo-0")],
      pr: { number: 8431, title: titles[0], url: pullUrl(8431) },
      pulls: [pullUrl(8431)],
      manager: "orca",
    },
    // Nothing waits for it, and nobody worked there today.
    {
      id: "/work/worktrees/android-flaky-test",
      title: "Repair the test of the address bar",
      branch: "ci/address-bar-test",
      group: "recent",
      removable: true,
      activeAt: days(2),
      files: 0,
      commits: 0,
      manager: "paseo",
    },
    // Where the looks at the whole project read, and one that had its own place.
    {
      id: "/work/worktrees/android-reading",
      title: "Reading folder",
      branch: undefined,
      group: "reading",
      removable: true,
      activeAt: days(1),
      files: 0,
      commits: 0,
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-look",
      title: "Look for cleanups",
      branch: "ducky/look-for-cleanups",
      group: "safe",
      reason: "look-over",
      removable: true,
      activeAt: ago(300),
      files: 0,
      commits: 0,
      manager: "paseo",
    },
    // Those of the pull requests that are ready to merge, with a reviewer each.
    {
      id: "/work/worktrees/android-privacy-port",
      title: titles[3],
      branch: "ui/privacy",
      group: "active",
      activeAt: ago(23),
      files: 3,
      commits: 0,
      agents: [worker("demo-3")],
      pr: { number: 8428, title: titles[3], url: pullUrl(8428) },
      pulls: [pullUrl(8428)],
      manager: "paseo",
    },
    {
      id: "/work/worktrees/android-privacy-review",
      title: "Review privacy controls",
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
      title: "Test tab restore on API 35",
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
      title: "Review tab restoration",
      branch: "review/tab-restore",
      group: "active",
      activeAt: ago(32),
      files: 0,
      commits: 0,
      agents: [worker("demo-review")],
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
      title: githubTasks[4].title,
      branch: "search-note",
      group: "active",
      activeAt: ago(120),
      files: 0,
      commits: 0,
      agents: [worker("demo-find")],
      pr: {
        number: 17,
        title: "Find text in the open note",
        url: notesUrl(17),
      },
      pulls: [notesUrl(17)],
      taskIds: [githubTasks[4].id],
      manager: "paseo",
    },
    ...recipes.worktrees,
    {
      id: android,
      main: true,
      branch: "develop",
      group: "kept",
      note: "It is the main checkout.",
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
      note: "It is the main checkout.",
      activeAt: days(9),
      files: 0,
      commits: 0,
    },
    {
      id: checkouts.Recipes,
      project: "Recipes",
      main: true,
      branch: "main",
      group: "kept",
      note: "It is the main checkout.",
      activeAt: days(8),
      files: 0,
      commits: 0,
    },
  ] satisfies Partial<Worktree>[]
).map((worktree: Partial<Worktree> & Pick<Worktree, "id" | "group">, i) => ({
  project: "Android",
  main: false,
  sourceIds: [checkouts[worktree.project ?? "Android"]],
  title: worktree.branch ?? "No branch · " + String(i % 10).repeat(7),
  head: String(i % 10).repeat(40),
  kept: false,
  removable: false,
  agents: [],
  ...worktree,
}));

const shownList = (): WorktreeList => ({
  worktrees: list.filter((w) =>
    read().sources!.some((p) => w.sourceIds.includes(p.id)),
  ),
  errors: [],
});

const bytes: Record<string, number> = {
  "/work/worktrees/notes-cursor": 412e6,
  "/work/worktrees/android-downloads": 3.4e9,
  "/work/worktrees/android-reader": 2.8e9,
  [busyWorktree]: 2.9e9,
  "/work/worktrees/android-reading": 2.6e9,
  "/work/worktrees/android-look": 2.6e9,
  "/work/worktrees/notes-search": 96e6,
  "/work/worktrees/notes-find-review": 88e6,
  "/work/worktrees/android-flaky-test": 1.7e9,
  "/work/worktrees/android-privacy-port": 3.2e9,
  "/work/worktrees/android-privacy-review": 1.2e9,
  "/work/worktrees/android-tab-restore": 3.1e9,
  "/work/worktrees/android-tab-restore-review": 1.4e9,
  "/work/worktrees/notes-find": 390e6,
  "/work/worktrees/android-privacy": 3.1e9,
  "/work/worktrees/notes-import": 380e6,
  "/work/worktrees/notes-cursor-tests": 415e6,
  "/work/worktrees/android-tracker-rules": 2.7e9,
  "/work/worktrees/notes-export": 402e6,
  "/work/worktrees/android-input-focus": 3.6e9,
  [checkouts.Android]: 5.2e9,
  [checkouts.Notes]: 640e6,
  [checkouts.Recipes]: 210e6,
  ...Object.fromEntries(recipes.worktrees.map(({ id }) => [id, 254e6])),
};
const measured = new Set<string>();

// The last new safe one is still measured when the page asks for the first time. The page
// asks for the ones that are not safe apart.
function measure(all = false): WorktreeSizes {
  const safe = list.filter((w) => w.group === "safe").map((w) => w.id);
  const late = safe.findLast((id) => !measured.has(id));
  for (const id of safe) measured.add(id);
  const shown = all ? Object.keys(bytes) : safe;
  return {
    sizes: Object.fromEntries(
      shown.filter((id) => id !== late).map((id) => [id, bytes[id]]),
    ),
    measuring: !!late,
  };
}

let checks = 0;

// A scene can have each check ready as soon as the merge is done.
export const mergeCheck = { ready: false };

function checked(merge: string) {
  list = list.map((w): Worktree => {
    if (!w.pulls?.includes(merge)) return w;
    const ended = { ...w, pr: undefined, removable: !w.files };
    return w.files
      ? { ...ended, group: "risk" }
      : { ...ended, group: "safe", reason: "pr-merged" };
  });
  changed();
}

// A merge does not wait for the check that follows it.
export function checkAfter(merge: string) {
  if (mergeCheck.ready) return checked(merge);
  checks++;
  setTimeout(() => {
    checks--;
    checked(merge);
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
          files: 1,
          activeAt: ago(0),
        }
      : w,
  );
  return {
    state: "stayed",
    reason: "It has a new file that is not committed.",
  };
}

async function removeAll({ results, ...rest }: WorktreeRun) {
  const set = (i: number, change: Partial<WorktreeResult>) => {
    results = results.with(i, { ...results[i], ...change });
    run = { ...rest, results };
    changed();
  };
  for (const [i, { worktree }] of results.entries()) {
    set(i, { state: "removing" });
    await new Promise((resolve) => setTimeout(resolve, 900));
    set(i, remove(worktree.id));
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
  {
    method: "GET",
    path: "/api/worktrees/sizes",
    answer: ({ query }) => measure(query.has("all")),
  },
  {
    method: "POST",
    path: "/api/worktrees/keep",
    answer({ value }: Call<WorktreeKeeping>) {
      list = list.map((w) =>
        w.id === value.id ? { ...w, kept: value.kept } : w,
      );
    },
  },
  { method: "GET", path: "/api/worktrees/run", answer: () => run },
  {
    method: "POST",
    path: "/api/worktrees/remove",
    answer({ value }: Call<WorktreeRemovals>) {
      if (isRemoving(run)) throw new Refusal(409, removing);
      run = {
        id: crypto.randomUUID(),
        place: value.place,
        results: value.worktrees.map((worktree) => ({
          worktree,
          state: "waiting",
        })),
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
