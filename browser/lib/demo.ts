import { visibleActivity } from "../../shared/attention.ts";
import { fixesOf } from "../../shared/conflicts.ts";
import {
  authorReasons,
  eligibleAgents,
  launchPrompt,
  occupied,
  unknownWorktree,
  worktreeReasons,
} from "../../shared/launch.ts";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { planItem, planLimits } from "../../shared/plans.ts";
import {
  type Account,
  type AccountChoices,
  type AccountDefault,
} from "../../shared/schema/accounts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  type AgentChanges,
  type FilePatch,
} from "../../shared/schema/changes.ts";
import { type Commenter } from "../../shared/schema/comments.ts";
import {
  type ComparisonStart,
  type KeptRequest,
} from "../../shared/schema/comparisons.ts";
import { type AuthorOffer } from "../../shared/schema/conflicts.ts";
import {
  type LaunchModel,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import {
  type Plan,
  type PlanRequest,
  type PlanState,
} from "../../shared/schema/plans.ts";
import { profiles } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PublishRequest } from "../../shared/schema/publish.ts";
import { type CI, type PR } from "../../shared/schema/pulls.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type AsanaSource, type Task } from "../../shared/schema/tasks.ts";
import {
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import {
  type Progress,
  type UpdateRequest,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import {
  type Worktree,
  type WorktreeOffer,
} from "../../shared/schema/worktrees.ts";
import { isParentTask, issueRepository, taskName } from "../../shared/tasks.ts";
import { inProject } from "./work.ts";

export const demoModels: Record<Provider, LaunchModel[]> = {
  codex: [
    {
      id: "demo-codex",
      model: "Codex demo",
      thinkingOptionIds: ["low", "high"],
    },
    { id: "demo-fast", model: "Fast demo", thinkingOptionIds: [] },
  ],
  claude: [
    {
      id: "demo-claude",
      model: "Claude demo",
      thinkingOptionIds: ["medium", "high"],
    },
  ],
};

const accounts: Record<OrchestratorId, Record<Provider, Account[]>> = {
  paseo: {
    codex: [{ id: "codex", name: "Codex", usable: true }],
    claude: [
      { id: "claude", name: "Claude", usable: true },
      { id: "claude-personal", name: "Claude (Personal)", usable: true },
    ],
  },
  orca: {
    codex: [{ id: "system", name: "System default", usable: true }],
    claude: [
      {
        id: "system",
        name: "System default (work@example.com)",
        usable: true,
      },
      { id: "demo-personal", name: "personal@example.com", usable: true },
    ],
  },
};

const accountKey = (
  sourceId: string,
  orchestrator: OrchestratorId,
  provider: Provider,
) => [sourceId, orchestrator, provider].join(" ");

const preferredAccounts = new Map([
  [accountKey("mobile", "paseo", "claude"), "claude"],
  [accountKey("mobile", "orca", "claude"), "system"],
]);

export const demoAccounts = (
  orchestrator: OrchestratorId,
  provider: Provider,
  sourceId?: string,
): AccountChoices => ({
  accounts: accounts[orchestrator][provider],
  sourceId,
  preferred:
    sourceId &&
    preferredAccounts.get(accountKey(sourceId, orchestrator, provider)),
});

export function saveDemoAccount(value: AccountDefault) {
  const { sourceId, orchestrator, provider, account } = value;
  const key = accountKey(sourceId, orchestrator, provider);
  if (account) preferredAccounts.set(key, account);
  else preferredAccounts.delete(key);
}

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60000).toISOString();

const titles = [
  "Fix native input focus after restoring a tab",
  "Improve autofill on multi-step forms",
  "Investigate slow startup on Android 14",
  "Migrate privacy settings to Compose",
  "Add shortcuts to the downloads screen",
  "Refine tab switcher animations",
  "Update tracker blocking rules",
  "Audit background sync retries",
];

const projects = ["Browser", "Autofill", "Performance", "Settings"].map(
  (name, i) => ({ id: String(200 + i), name }),
);

const repository = "example/android";

const pullUrl = (number: number) =>
  "https://github.com/" + repository + "/pull/" + number;

const notes = "example/notes";

// One task that blocks another, seen from both sides.
function block(blocked: Task, blocker: Task) {
  const side = ({ id, title, url, completed }: Task) => ({
    tasks: [{ id, title, url, completed: !!completed }],
    unchecked: 0,
  });
  blocked.relations = { ...unrelated, blockedBy: side(blocker) };
  blocker.relations = { ...unrelated, blocking: side(blocked) };
}

const unrelated = {
  blockedBy: { tasks: [], unchecked: 0 },
  blocking: { tasks: [], unchecked: 0 },
};

const issues: Task[] = (
  [
    [12, "Sync notes between devices", {}],
    [13, "Resolve edits made offline", { parentId: notes + "#12" }],
    [14, "Export a note as Markdown", { author: "sample-reader" }],
    [9, "Keep the cursor after a sync", { completed: true }],
  ] as const
).map(([number, title, more]) => ({
  id: notes + "#" + number,
  title,
  url: "",
  project: "notes",
  projects: [{ id: notes, name: "notes" }],
  due: number === 12 ? ago(-1440 * 9).slice(0, 10) : undefined,
  relations: unrelated,
  ...more,
}));

block(issues[1], issues[0]);

const asanaTasks = titles.map((title, i): Task => ({
  title,
  id: String(1000 + i),
  url: "",
  project: projects[i % 4].name,
  projects: [projects[i % 4]],
  prUrls: (i === 0 ? [8426] : i === 5 ? [8411] : []).map(pullUrl),
  due: ago(-1440 * i).slice(0, 10),
  relations: unrelated,
}));

const shortcuts = [
  "Add a shortcut for new tabs",
  "Let people edit shortcuts",
].map((title, i): Task => ({
  id: String(2000 + i),
  title,
  project: "Browser",
  url: "",
}));

block(asanaTasks[7], asanaTasks[6]);
// Another task that Ducky cannot read.
asanaTasks[7].relations!.blockedBy.unchecked = 1;
block(shortcuts[1], shortcuts[0]);

const builds: [CI, PR["review"], number][] = [
  ["failed", "approved", 2],
  ["passed", "changes", 3],
  ["pending", "requested", 0],
  ["passed", "approved", 0],
  ["pending", "pending", 0],
];

const prs: PR[] = builds.map(([ci, review, unresolved], i) => ({
  number: 8431 - i,
  headRefOid: "a".repeat(40),
  baseRefName: "develop",
  isCrossRepository: false,
  title: titles[i],
  url: pullUrl(8431 - i),
  branch: [
    "fix/input-focus",
    "fix/autofill",
    "perf/startup",
    "ui/privacy",
    "feat/downloads",
  ][i],
  taskId: asanaTasks[i].id,
  ci,
  review,
  mine: true,
  conflicts: false,
  unresolved,
  updatedAt: ago([2, 8, 13, 28, 49][i]),
  checks: ["Unit tests", "Detekt", "Build", "Lint", "UI tests"].map(
    (name, n) => ({ name, status: n === 4 ? ci : "passed" }),
  ),
}));
prs.push({
  ...prs[3],
  number: 8426,
  url: pullUrl(8426),
  title: "Test tab restore on API 35",
  branch: "test/tab-restore",
  taskId: undefined,
});
prs.push({
  ...prs[1],
  number: 15,
  url: "https://github.com/" + notes + "/pull/15",
  title: "Merge edits made offline",
  branch: "sync-offline",
  baseRefName: "main",
  taskId: issues[1].id,
  conflicts: true,
  // This repository has no CI.
  ci: undefined,
  checks: [],
  review: "unknown",
  unresolved: 1,
  updatedAt: ago(95),
});
prs.push({
  ...prs[6],
  number: 16,
  url: "https://github.com/" + notes + "/pull/16",
  title: "Write notes as Markdown files",
  branch: "export-markdown",
  taskId: issues[2].id,
  conflicts: false,
  review: "approved",
  unresolved: 0,
  updatedAt: ago(110),
});

// A stack, newest first as GitHub lists it, then one that nobody touches.
prs.push(
  ...(
    [
      [8425, "Animate the new tab switcher", "tabs/animate", "tabs/grid"],
      [8424, "Show tabs in a grid", "tabs/grid", "tabs/previews"],
      [8423, "Save a preview of each tab", "tabs/previews", "tabs/model"],
      [8422, "Move tabs to a shared model", "tabs/model", "develop"],
      [8421, "Try a shorter address bar", "ui/address-bar", "develop"],
    ] as const
  ).map(([number, title, branch, baseRefName], i): PR => {
    const bottom = number === 8422;
    const quiet = number === 8421;
    return {
      ...prs[4],
      number,
      title,
      url: pullUrl(number),
      branch,
      baseRefName,
      // Two of the stack have a task, each in its own project.
      taskId:
        number === 8424
          ? asanaTasks[5].id
          : number === 8423
            ? asanaTasks[4].id
            : undefined,
      ci: "passed",
      checks: prs[1].checks,
      review: bottom ? "changes" : "pending",
      // The second conflicts with the branch of the first.
      conflicts: bottom || number === 8423,
      draft: quiet || number === 8425,
      updatedAt: ago(quiet ? 12 * 1440 : 130 + i * 20),
    };
  }),
);

const sessions: [number, string, Agent["status"], string, number][] = [
  [2, "Codex", "running", "Running tests", 1],
  [0, "Claude", "running", "Fixing lint", 4],
  [4, "Codex", "running", "Verifying", 6],
  [5, "Claude", "waiting", "Needs input", 10],
  [6, "Codex", "running", "Implementing", 18],
  [1, "Claude", "idle", "Idle", 21],
  [3, "Codex", "done", "Done", 23],
];

const parents = [
  { id: "9001", name: "Privacy improvements", children: ["1003", "1007"] },
  { id: "9002", name: "Plan the release", children: [] },
];

export function demoAsanaSearch(term: string): AsanaSource[] {
  const id = term.match(/\/(?:task|project)\/(\d+)\/?$/)?.[1] ?? term;
  const parent = parents.find((p) => p.id === id);
  if (parent) return [{ id, name: parent.name, asanaKind: "task" }];
  return projects
    .filter(
      (p) => p.name.toLowerCase().includes(term.toLowerCase()) || p.id === id,
    )
    .map((p) => ({ ...p, asanaKind: "project" }));
}

const activity = (
  [
    ["agent-finished", "Agent:demo-review", "Review tab restoration", 32],
    ["pr-failed", "example/android#8431", titles[0], 41],
    ["agent-waiting", "Agent:demo-3", "Port privacy controls", 55],
    ["pr-changes", "example/android#8430", titles[1], 64],
    ["pr-merged", "example/android#8402", "Remember the last tab group", 90],
    ["task-added", "Task:1007", titles[7], 120],
  ] as const
).map(([kind, item, title, minutes], i) => ({
  id: i,
  at: ago(minutes),
  kind,
  item,
  title,
  url: kind === "pr-merged" ? pullUrl(8402) : undefined,
}));

// The demo derives the list of files from these, so the counts always match.
const tabPatches: Record<string, string | undefined> = {
  "app/src/main/java/com/example/tabs/TabRestorer.kt": `@@ -18,5 +18,7 @@ class TabRestorer(
     fun restore(tab: Tab) {
         webView.restoreState(tab.state)
-        webView.requestFocus()
+        webView.post {
+            if (webView.isAttachedToWindow) webView.requestFocus()
+        }
     }
`,
  "app/src/test/java/com/example/tabs/TabRestorerTest.kt": `@@ -0,0 +1,8 @@
+class TabRestorerTest {
+    @Test
+    fun focusReturnsAfterRestore() {
+        val webView = FakeWebView()
+        TabRestorer(webView).restore(sampleTab)
+        assertTrue(webView.hasFocus)
+    }
+}
`,
  "app/src/main/res/raw/tab.webp": undefined,
};

const downloads = "app/src/main/java/com/example/downloads/";

const strings = "app/src/main/res/values/strings.xml";

// Two results for the same task.
const comparedPatches: Record<string, typeof tabPatches> = {
  "demo-4": {
    [downloads + "DownloadsActivity.kt"]:
      `@@ -31,5 +31,9 @@ class DownloadsActivity : AppCompatActivity() {
         setContentView(binding.root)
-        binding.toolbar.inflateMenu(R.menu.downloads)
+        binding.toolbar.inflateMenu(R.menu.downloads_with_shortcuts)
+        binding.toolbar.setOnMenuItemClickListener { item ->
+            if (item.itemId == R.id.add_shortcut) addShortcut()
+            true
+        }
     }
 
     override fun onResume() {
`,
    [downloads + "ShortcutMenu.kt"]: `@@ -0,0 +1,5 @@
+fun DownloadsActivity.addShortcut() {
+    val shortcut = ShortcutInfoCompat.Builder(this, "downloads")
+        .setShortLabel(getString(R.string.downloads)).build()
+    ShortcutManagerCompat.requestPinShortcut(this, shortcut, null)
+}
`,
    [strings]: `@@ -112,2 +112,3 @@
     <string name="downloads">Downloads</string>
+    <string name="downloads_add_shortcut">Add a shortcut</string>
     <string name="downloads_empty">No downloads yet</string>
`,
  },
  "demo-downloads-b": {
    [downloads + "DownloadsActivity.kt"]:
      `@@ -31,5 +31,6 @@ class DownloadsActivity : AppCompatActivity() {
         setContentView(binding.root)
         binding.toolbar.inflateMenu(R.menu.downloads)
+        DownloadShortcuts(this).publish()
     }
 
     override fun onResume() {
`,
    [downloads + "DownloadShortcuts.kt"]: `@@ -0,0 +1,9 @@
+class DownloadShortcuts(private val context: Context) {
+    fun publish() {
+        val shortcut = ShortcutInfoCompat.Builder(context, "downloads")
+            .setShortLabel(context.getString(R.string.downloads_shortcut))
+            .setIntent(Intent(context, DownloadsActivity::class.java))
+            .build()
+        ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
+    }
+}
`,
    "app/src/test/java/com/example/downloads/DownloadShortcutsTest.kt": `@@ -0,0 +1,7 @@
+class DownloadShortcutsTest {
+    @Test
+    fun publishesOneShortcut() {
+        DownloadShortcuts(context).publish()
+        assertEquals(1, ShortcutManagerCompat.getDynamicShortcuts(context).size)
+    }
+}
`,
    [strings]: `@@ -112,2 +112,3 @@
     <string name="downloads">Downloads</string>
     <string name="downloads_empty">No downloads yet</string>
+    <string name="downloads_shortcut">Latest downloads</string>
`,
  },
};

const demoPatches = (agent: Agent) => comparedPatches[agent.id] ?? tabPatches;

export function demoChanges(agent: Agent): AgentChanges {
  const files = Object.entries(demoPatches(agent)).map(([path, patch]) => {
    if (!patch) return { path, status: "changed" as const };
    const count = (sign: string) =>
      patch.split("\n").filter((line) => line.startsWith(sign)).length;
    return {
      path,
      status: patch.startsWith("@@ -0,0")
        ? ("added" as const)
        : ("changed" as const),
      added: count("+"),
      removed: count("-"),
    };
  });
  return { base: "origin/develop", files, hidden: 0 };
}

export const demoPatch = (agent: Agent, path: string): FilePatch => ({
  patch: demoPatches(agent)[path] ?? "",
  cut: false,
});

const demoCommit = (start: string) => start.padEnd(40, "0");

export const demoStart: ComparisonStart = {
  commit: demoCommit("4c5d6e7"),
  latest: true,
};

const pair = { id: crypto.randomUUID(), commit: demoStart.commit };

export const demo: Snapshot = {
  activity,
  sources: [
    {
      orchestrators: ["paseo", "orca"],
      id: "mobile",
      name: "Android",
      repository,
      workspaceCount: 4,
      enabled: true,
      canStart: true,
      workspaces: ["Browser UI", "Autofill", "Performance", "Privacy"].map(
        (name, i) => ({ name, id: "ws-" + i }),
      ),
    },
    {
      orchestrators: ["orca"],
      id: "tools",
      name: "Developer tools",
      repository: "example/tools",
      workspaceCount: 1,
      enabled: false,
      canStart: false,
      workspaces: [{ id: "ws-4", name: "Tooling" }],
    },
    {
      orchestrators: ["paseo"],
      id: "notes",
      name: "Notes",
      repository: notes,
      workspaceCount: 1,
      enabled: true,
      canStart: false,
      workspaces: [{ id: "ws-5", name: "Main" }],
    },
  ],
  projects: [
    {
      id: "browser",
      sourceId: "mobile",
      workspaceId: "ws-0",
      workspaceName: "Browser UI",
      tasks: { tracker: "asana", kind: "project", id: "200" },
      name: "Browser",
      repository,
    },
    {
      id: "notes",
      sourceId: "notes",
      workspaceId: "ws-5",
      workspaceName: "Main",
      tasks: { tracker: "github" },
      name: "notes",
      repository: notes,
    },
  ],
  tasks: [...asanaTasks, ...issues],
  prs,
  errors: {},
  assignments: [
    {
      requestId: crypto.randomUUID(),
      projectId: "browser",
      workspaceId: "review",
      taskId: asanaTasks[0].id,
      profile: "reviewer",
      orchestrator: "paseo",
      provider: "codex",
      agentId: "demo-review",
      createdAt: ago(40),
      status: "started",
    },
    ...(
      [
        ["demo-downloads-b", "claude", "downloads-b"],
        ["demo-4", "codex", "downloads"],
      ] as const
    ).map(([agentId, provider, workspaceId]) => ({
      requestId: crypto.randomUUID(),
      projectId: "browser",
      workspaceId,
      taskId: asanaTasks[4].id,
      profile: "auto" as const,
      orchestrator: "paseo" as const,
      provider,
      model: "demo-" + provider,
      agentId,
      createdAt: ago(60),
      status: "started" as const,
      comparison: pair,
      instructions: "",
      includeRelated: false,
    })),
    {
      requestId: crypto.randomUUID(),
      projectId: "notes",
      workspaceId: "sync",
      taskId: issues[0].id,
      profile: "auto",
      orchestrator: "paseo",
      provider: "claude",
      agentId: "demo-sync",
      createdAt: ago(80),
      status: "started",
    },
    {
      requestId: crypto.randomUUID(),
      projectId: "notes",
      workspaceId: "offline",
      taskId: issues[1].id,
      profile: "auto",
      orchestrator: "paseo",
      provider: "claude",
      agentId: "demo-offline",
      createdAt: ago(170),
      status: "started",
    },
  ],
  agents: [
    ...sessions.map<Agent>(([i, provider, status, stage, minutes]) => ({
      id: "demo-" + i,
      // The first session runs in Orca, which cannot be stopped from Ducky.
      orchestrator: i === 0 ? "orca" : "paseo",
      canStop: i !== 0,
      canOpen: i === 0,
      title: [
        "Restore focus on reopen",
        "Check password handoff",
        "Profile cold starts",
        "Port privacy controls",
        "Downloads shortcuts",
        "Smooth tab gestures",
        "Review tracker rules",
      ][i],
      workspace:
        i === 4
          ? { id: "downloads", name: "Downloads" }
          : {
              id: "ws-" + (i % 4),
              name: ["Browser UI", "Autofill", "Performance", "Privacy"][i % 4],
            },
      taskId: i === 6 ? undefined : asanaTasks[i].id,
      taskLinks:
        i === 6
          ? []
          : [{ taskId: asanaTasks[i].id, via: i === 2 ? "branch" : "agent" }],
      prNumber: i < 5 ? prs[i].number : undefined,
      prVia: i < 5 ? "branch" : undefined,
      branchPRs: i < 5 ? [prs[i].url] : undefined,
      provider,
      // Ducky did not start the session in Orca, so its account is unknown.
      account:
        i === 0
          ? undefined
          : i === 5
            ? "claude-personal"
            : provider.toLowerCase(),
      status,
      stage,
      updatedAt: ago(minutes),
      branch: i < 5 ? prs[i].branch : undefined,
      unsent:
        i === 3
          ? {
              repository,
              branch: prs[i].branch,
              base: "develop",
              files: 3,
              prNumber: prs[i].number,
              taskId: asanaTasks[i].id,
              draft: false,
            }
          : undefined,
    })),
    // They share the worktree and the branch of the "Profile cold starts" session.
    ...(
      [
        ["trace", "Claude", "running", "Trace the first frame", 9],
        ["baseline", "Codex", "idle", "Record a startup baseline", 26],
      ] as const
    ).map<Agent>(([id, provider, status, title, minutes]) => ({
      id: "demo-" + id,
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      title,
      workspace: { id: "ws-2", name: "Performance" },
      taskLinks: [{ taskId: asanaTasks[2].id, via: "branch" }],
      prNumber: prs[2].number,
      prVia: "branch",
      branchPRs: [prs[2].url],
      provider,
      account: provider.toLowerCase(),
      status,
      stage: status === "running" ? "Reading traces" : "Idle",
      updatedAt: ago(minutes),
      branch: prs[2].branch,
    })),
    {
      id: "demo-downloads-b",
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      workspace: { id: "downloads-b", name: "Downloads B" },
      branch: "feat/latest-downloads",
      provider: "Claude",
      account: "claude",
      title: "Latest downloads shortcut",
      taskId: asanaTasks[4].id,
      taskLinks: [{ taskId: asanaTasks[4].id, via: "agent" }],
      status: "done",
      stage: "Done",
      updatedAt: ago(15),
    },
    {
      id: "demo-sync",
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      workspace: { id: "sync", name: "Sync notes" },
      branch: "sync-notes",
      provider: "claude",
      account: "claude",
      title: "Sync notes between devices",
      taskId: issues[0].id,
      taskLinks: [{ taskId: issues[0].id, via: "agent" }],
      status: "done",
      updatedAt: ago(36),
      unsent: {
        repository: notes,
        branch: "sync-notes",
        base: "main",
        files: 3,
        taskId: issues[0].id,
        draft: false,
      },
    },
    {
      id: "demo-offline",
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      workspace: { id: "offline", name: "Offline edits" },
      branch: "sync-offline",
      provider: "claude",
      account: "claude",
      title: "Resolve edits made offline",
      taskId: issues[1].id,
      taskLinks: [{ taskId: issues[1].id, via: "agent" }],
      status: "done",
      updatedAt: ago(95),
    },
    {
      id: "demo-review",
      orchestrator: "paseo",
      canStop: true,
      canOpen: false,
      workspace: { id: "review", name: "Review" },
      branch: "test/tab-restore",
      prNumber: 8426,
      prVia: "branch",
      branchPRs: [pullUrl(8426)],
      provider: "codex",
      account: "codex",
      title: "Review tab restoration",
      taskId: asanaTasks[0].id,
      taskLinks: [{ taskId: asanaTasks[0].id, via: "agent" }],
      status: "done",
      unread: true,
      updatedAt: ago(32),
    },
  ],
  issues: [
    "WebView.onTouchEvent",
    "TabRepository.restoreTabs",
    "AutofillService.onFillRequest",
    "SettingsActivity.onCreate",
  ].map((title, i) => ({
    title,
    id: String(i),
    kind: i % 2 ? "anr" : "crash",
    users: i < 2 ? "10-99" : "1-9",
    events: i === 0 ? "100+" : "10-99",
    version: "5.234.0",
    details:
      i % 2
        ? "Input dispatch timed out while waiting for the main thread."
        : "IllegalStateException while accessing a detached view.",
  })),
};

const plannedRequest: LaunchRequest = {
  requestId: crypto.randomUUID(),
  projectId: "browser",
  taskId: shortcuts[0].id,
  profile: "auto",
  orchestrator: "paseo",
  provider: "codex",
  account: "codex",
  model: "demo-codex",
  reasoning: "high",
  includeRelated: false,
  instructions: "Reuse the shortcut dialog of the downloads screen.",
};

demo.plans = {
  paused: false,
  list: [
    {
      id: plannedRequest.requestId,
      title: shortcuts[0].title,
      awaited: "Downloads shortcuts",
      condition: { type: "agent", id: "demo-4" },
      request: {
        ...plannedRequest,
        prompt: launchPrompt(plannedRequest, demo),
      },
      createdAt: ago(75),
      state: { kind: "waiting" },
    },
  ],
};

// The plans whose condition was met in this demo.
const met = new Set<string>();

function startPlan(data: Snapshot, plan: Plan): Snapshot {
  const project = data.projects!.find((p) => p.id === plan.request.projectId)!;
  return {
    ...simulateLaunch(data, project, plan.request),
    plans: {
      ...data.plans!,
      list: data.plans!.list.filter((p) => p.id !== plan.id),
    },
  };
}

// Does what the server does every minute.
function settle(data: Snapshot): Snapshot {
  let next = data;
  for (const plan of data.plans?.list ?? []) {
    if (plan.state.kind !== "waiting") continue;
    const { condition } = plan;
    const mark = (state: PlanState) => {
      const list = next.plans!.list.map((p) =>
        p.id === plan.id ? { ...p, state } : p,
      );
      next = { ...next, plans: { ...next.plans!, list } };
    };
    const agent =
      condition.type === "agent" &&
      next.agents.find((a) => a.id === condition.id);
    const running = next.assignments?.filter(
      (a) =>
        a.planned &&
        next.agents.some((x) => x.id === a.agentId && x.status === "running"),
    ).length;
    if (agent && agent.stage === "Stopped")
      mark({
        kind: "stopped",
        reason: "The agent it waited for was stopped.",
      });
    else if (!met.has(plan.id)) continue;
    else if (next.plans!.paused)
      mark({ kind: "waiting", note: "Planned starts are paused." });
    else if (running && running >= planLimits.running)
      mark({
        kind: "waiting",
        note: `${planLimits.running} planned agents are running.`,
      });
    else {
      next = startPlan(next, plan);
      const [started, ...others] = next.assignments!;
      next = {
        ...next,
        assignments: [{ ...started, planned: true }, ...others],
        activity: [
          {
            id: Date.now(),
            at: ago(0),
            kind: "plan-started",
            item: planItem(plan.id),
            title: plan.title,
          },
          ...(next.activity ?? []),
        ],
      };
    }
  }
  return next;
}

export function simulateCondition(data: Snapshot, id: string): Snapshot {
  const plan = data.plans?.list.find((p) => p.id === id);
  if (!plan) return data;
  const { condition } = plan;
  met.add(id);
  return settle({
    ...data,
    agents: data.agents.map((a) =>
      condition.type === "agent" && a.id === condition.id
        ? {
            ...a,
            status: "done",
            stage: "Done",
            unread: true,
            updatedAt: ago(0),
          }
        : a,
    ),
    tasks: data.tasks.map((t) =>
      condition.type === "task" && t.id === condition.id
        ? { ...t, completed: true }
        : t,
    ),
    prs: data.prs.filter(
      (p) =>
        condition.type !== "pr" ||
        p.number !== condition.number ||
        repositoryOf(p.url) !==
          data.projects?.find((x) => x.id === plan.request.projectId)
            ?.repository,
    ),
  });
}

export function simulatePlan(data: Snapshot, value: PlanRequest): Snapshot {
  const { paused, list } = data.plans!;
  switch (value.type) {
    case "pause":
      return settle({ ...data, plans: { paused: value.paused, list } });
    case "cancel":
      return {
        ...data,
        plans: { paused, list: list.filter((p) => p.id !== value.id) },
      };
    case "start": {
      const plan = list.find((p) => p.id === value.id);
      return plan ? startPlan(data, plan) : data;
    }
    case "create": {
      const { request, condition, replaces } = value;
      const taskTitle = (id?: string) =>
        [...data.tasks, ...shortcuts].find((t) => t.id === id)?.title;
      const pullTitle = (number?: number) =>
        data.prs.find((p) => p.number === number)?.title;
      const plan: Plan = {
        id: request.requestId,
        title: taskTitle(request.taskId) ?? pullTitle(request.prNumber) ?? "",
        awaited:
          (condition.type === "agent"
            ? data.agents.find((a) => a.id === condition.id)?.title
            : condition.type === "pr"
              ? pullTitle(condition.number)
              : taskTitle(condition.id)) ?? "",
        condition,
        request,
        createdAt: ago(0),
        state: { kind: "waiting" },
      };
      return {
        ...data,
        plans: {
          paused,
          list: [...list.filter((p) => p.id !== replaces), plan],
        },
      };
    }
  }
}

export const simulateHide = (data: Snapshot, url: string): Snapshot => ({
  ...data,
  prs: data.prs.map((p) => (p.url === url ? { ...p, quietHidden: true } : p)),
});

export function simulate(data: Snapshot, action: Action): Snapshot {
  const updatedAt = ago(0);
  if (action.type === "start") {
    const run: Agent = {
      id: "demo-" + action.requestId,
      orchestrator: action.orchestrator,
      canStop: action.orchestrator === "paseo",
      canOpen: action.orchestrator === "orca",
      title:
        action.instructions.trim() ||
        (action.taskId ? taskName(action.taskId) : ""),
      taskId: action.taskId,
      taskLinks: action.taskId ? [{ taskId: action.taskId, via: "agent" }] : [],
      provider: action.provider,
      account: action.account,
      status: "running",
      stage: "Starting",
      updatedAt,
    };
    return { ...data, agents: [run, ...data.agents] };
  }
  if (action.type === "open") return data;
  return settle({
    ...data,
    agents: data.agents.map((agent) =>
      agent.id !== action.id
        ? agent
        : {
            ...agent,
            status: "idle",
            stage: "Stopped",
            updatedAt,
          },
    ),
  });
}

export function simulatePublish(
  data: Snapshot,
  { id, updatedAt, unsent }: Agent,
  { requestId, draft }: PublishRequest,
): Snapshot {
  const { prNumber, repository } = unsent!;
  return {
    ...data,
    publications: [
      {
        requestId,
        agentId: id,
        sourceId: repository,
        prNumber,
        draft: prNumber ? undefined : draft,
        status: "started",
        createdAt: ago(0),
        previousUpdate: updatedAt,
      },
      ...(data.publications ?? []).filter((p) => p.agentId !== id),
    ],
    agents: data.agents.map((agent) => ({
      ...agent,
      ...(agent.id === id && {
        status: "running",
        stage: "Running checks",
        unread: false,
        updatedAt: ago(0),
      }),
      // The project remembers the choice.
      unsent:
        agent.unsent && !prNumber && agent.unsent.repository === repository
          ? { ...agent.unsent, draft }
          : agent.unsent,
    })),
  };
}

export const demoCommenter: Commenter = {
  account: "sample-owner",
  audience: "public",
};

export function demoWorktree(
  data: Snapshot,
  pr: PR,
  tool: OrchestratorId,
): WorktreeOffer {
  const id = data.agents.find((a) => a.branch === pr.branch)?.workspace?.id;
  if (!id) return { reason: worktreeReasons.none };
  if (occupied(data, id)) return { reason: worktreeReasons.occupied };
  return data.agents.some(
    (a) => a.workspace?.id === id && a.orchestrator === tool,
  )
    ? { id }
    : { reason: unknownWorktree(tool) };
}

export function demoAuthor(
  data: Snapshot,
  projectId: string,
  pr: PR,
): AuthorOffer {
  const author = data.agents.find((a) => a.branch === pr.branch);
  if (!author) return { reason: authorReasons.unknown };
  return eligibleAgents(data, projectId).some((a) => a.id === author.id)
    ? { id: author.id }
    : { reason: authorReasons.unavailable };
}

// The agent pushed the merge, and GitHub shows no conflict.
export const simulateFix = (
  data: Snapshot,
  { requestId, projectId, prNumber }: LaunchRequest,
): Snapshot => {
  const { repository } = data.projects!.find((p) => p.id === projectId)!;
  const updatedAt = ago(0);
  return {
    ...data,
    agents: data.agents.map((a) =>
      a.launchId === requestId
        ? { ...a, status: "done", stage: "Done", unread: true, updatedAt }
        : a,
    ),
    prs: data.prs.map((p) =>
      p.number === prNumber && repositoryOf(p.url) === repository
        ? { ...p, headRefOid: "b".repeat(40), conflicts: false, updatedAt }
        : p,
    ),
  };
};

export function simulateLaunch(
  data: Snapshot,
  project: DuckyProject,
  launch: LaunchRequest,
): Snapshot {
  const {
    requestId,
    taskId,
    projectId,
    profile,
    provider,
    prNumber,
    revision,
  } = launch;
  const previous = data.agents.find(
    (agent) => agent.id === launch.existingAgentId,
  );
  const host =
    previous ??
    data.agents.find(
      (a) => launch.worktreeId && a.workspace?.id === launch.worktreeId,
    );
  const agentId = previous?.id ?? "demo-" + requestId;
  const createdAt = ago(0);
  const run: Agent = {
    ...previous,
    id: agentId,
    orchestrator: launch.orchestrator,
    canStop: launch.orchestrator === "paseo",
    canOpen: launch.orchestrator === "orca",
    launchId: requestId,
    title: previous?.title ?? profiles.find((p) => p.id === profile)!.label,
    provider,
    account: launch.account ?? previous?.account,
    unread: false,
    stage: "Starting",
    updatedAt: createdAt,
    status: "running",
    taskId: taskId ?? previous?.taskId,
    prNumber: prNumber ?? previous?.prNumber,
    branch: host?.branch,
    workspace: host?.workspace ?? {
      id: agentId,
      name: project.workspaceName,
    },
  };
  return {
    ...data,
    agents: [run, ...data.agents.filter((agent) => agent.id !== agentId)],
    assignments: [
      {
        requestId,
        taskId,
        projectId,
        profile,
        orchestrator: launch.orchestrator,
        provider,
        model: launch.model,
        reasoning: launch.reasoning,
        prNumber,
        revision,
        worktreeId: launch.worktreeId,
        agentId,
        workspaceId: run.workspace?.id,
        createdAt,
        status: "started",
        comparison: launch.comparison,
        instructions: launch.instructions,
        includeRelated: launch.includeRelated,
      },
      ...(data.assignments ?? []),
    ],
  };
}

export function simulateKept(
  data: Snapshot,
  { taskId, agentId }: KeptRequest,
): Snapshot {
  const { [taskId]: _, ...kept } = data.kept ?? {};
  return { ...data, kept: agentId ? { ...kept, [taskId]: agentId } : kept };
}

export function demoSnapshot(
  example: Snapshot,
  project?: DuckyProject,
): Snapshot {
  const enabled = example.sources?.filter((p) => p.enabled) ?? [];
  const agents = enabled.some((p) => p.id === "mobile") ? example.agents : [];
  const shown = (repository?: string) =>
    repository !== notes || enabled.some((p) => p.repository === notes);
  if (!project)
    return {
      ...example,
      agents,
      fixes: fixesOf(example.prs, example),
      prs: example.prs.filter((p) => shown(repositoryOf(p.url))),
      // Other people's issues are only in their project.
      tasks: example.tasks.filter(
        (t) => !(t.author || t.completed) && shown(issueRepository(t.id)),
      ),
      activity: visibleActivity(example.activity ?? [], agents),
      projects: example.projects?.filter((p) =>
        enabled.some((e) => e.id === p.sourceId),
      ),
    };
  const source = project.tasks;
  const parent =
    source.tracker === "asana" && source.kind === "task"
      ? parents.find((p) => p.id === source.id)
      : undefined;
  const tasks = example.tasks.filter((t) =>
    isParentTask(source)
      ? parent?.children.includes(t.id)
      : inProject(t, project),
  );
  if (parent?.id === "9001")
    tasks.splice(
      1,
      0,
      {
        id: "9010",
        title: "Review system theme colors",
        parentId: "1003",
        completed: true,
        url: "",
      },
      { id: "9011", title: "Verify text contrast", parentId: "9010", url: "" },
    );
  if (source.tracker === "asana" && source.id === "200")
    tasks.push(...shortcuts);
  const assignments = example.assignments?.filter(
    (a) => a.projectId === project.id,
  );
  return {
    projects: [project],
    assignments,
    kept: example.kept,
    agents: example.agents.filter(
      (a) =>
        a.workspace?.id === project.workspaceId ||
        assignments?.some((assignment) => assignment.agentId === a.id),
    ),
    tasks,
    prs: example.prs.filter(
      (p) =>
        repositoryOf(p.url) === project.repository &&
        (source.tracker === "github" ||
          tasks.some((t) => taskPRs(t.id, example).includes(p))),
    ),
    issues: [],
    errors: {},
  };
}

export const demoUpdate: UpdateStatus = {
  live: { commit: demoCommit("1a2b3c4"), date: ago(3 * 1440) },
  previous: { commit: demoCommit("9f8e7d6"), date: ago(6 * 1440) },
  offer: {
    commit: demoCommit("5d6e7f8"),
    date: ago(90),
    changes: [
      { title: "feat: show if a task is ready", url: pullUrl(8501) },
      { title: "fix: keep the filter after a refresh", url: pullUrl(8502) },
    ],
    gateway: false,
  },
  sending: 0,
};

const demoSteps = ["download", "install", "check", "restart"] as const;

export function simulateUpdate(
  before: UpdateStatus,
  { type, commit }: UpdateRequest,
  show: (next: UpdateStatus) => void,
) {
  const { live, previous, offer } = before;
  const run = (step: Progress["step"], active: boolean) => ({
    commit,
    step,
    at: new Date().toISOString(),
    active,
  });
  // A rollback has nothing to download or build.
  const steps = type === "update" ? demoSteps : demoSteps.slice(-1);
  for (const [i, step] of steps.entries())
    setTimeout(() => show({ live, run: run(step, true), sending: 0 }), i * 900);
  setTimeout(
    () =>
      show({
        live: { commit, date: (type === "update" ? offer : previous)?.date },
        previous: live,
        offer: type === "update" ? undefined : offer,
        run: run("done", false),
        sending: 0,
      }),
    steps.length * 900,
  );
}

const days = (count: number) => ago(count * 1440);

// Its files change between the check and the removal.
const busyWorktree = "/work/worktrees/android-tab-colors";

export const demoWorktrees: Worktree[] = (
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
      id: "/work/android",
      branch: "develop",
      group: "kept",
      note: "This is the main checkout.",
      activeAt: days(11),
      files: 0,
      commits: 0,
    },
  ] satisfies Partial<Worktree>[]
).map((worktree, i) => ({
  project: "Android",
  head: String(i % 10).repeat(40),
  removable: false,
  agents: [],
  ...worktree,
}));

export async function simulateRemoval(
  id: string,
  update: (change: (old: Worktree[]) => Worktree[]) => void,
) {
  await new Promise((resolve) => setTimeout(resolve, 900));
  if (id !== busyWorktree)
    return update((old) => old.filter((w) => w.id !== id));
  update((old) =>
    old.map((w) =>
      w.id === id
        ? {
            ...w,
            group: "active",
            removable: false,
            files: 1,
            activeAt: ago(0),
          }
        : w,
    ),
  );
  throw new Error("It has a new file that is not committed.", { cause: 409 });
}
