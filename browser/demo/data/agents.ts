import { type Agent } from "../../../shared/schema/agents.ts";
import { ago, notes, pullUrl, repository } from "./basics.ts";
import { nameOf } from "./launches.ts";
import { prs } from "./pulls.ts";
import { asanaTasks, githubTasks } from "./tasks.ts";

const sessions: [number, string, Agent["status"], string, number][] = [
  [2, "Codex", "running", "Running tests", 1],
  [0, "Claude", "running", "Fixing lint", 4],
  [4, "Codex", "running", "Verifying", 6],
  [5, "Claude", "waiting", "Needs input", 10],
  [6, "Codex", "running", "Implementing", 18],
  [1, "Claude", "idle", "Idle", 21],
  [3, "Codex", "done", "Done", 23],
];

export const agents: Agent[] = [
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
      nameOf("demo-4"),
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
    // Orca did not take the name, and kept the one that it made from the prompt.
    id: "demo-downloads-b",
    orchestrator: "orca",
    canStop: false,
    canOpen: true,
    unnamed: true,
    workspace: { id: "downloads-b", name: "Downloads B" },
    branch: "feat/latest-downloads",
    provider: "Claude",
    account: "system",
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
    title: nameOf("demo-sync"),
    taskId: githubTasks[0].id,
    taskLinks: [{ taskId: githubTasks[0].id, via: "agent" }],
    status: "done",
    updatedAt: ago(36),
    unsent: {
      repository: notes,
      branch: "sync-notes",
      base: "main",
      files: 3,
      taskId: githubTasks[0].id,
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
    title: nameOf("demo-offline"),
    taskId: githubTasks[1].id,
    taskLinks: [{ taskId: githubTasks[1].id, via: "agent" }],
    status: "done",
    updatedAt: ago(95),
  },
  {
    id: "demo-find",
    orchestrator: "paseo",
    canStop: true,
    canOpen: false,
    workspace: { id: "find", name: "Find in a note" },
    branch: "search-note",
    prNumber: 17,
    prRepository: notes,
    prVia: "branch",
    branchPRs: ["https://github.com/" + notes + "/pull/17"],
    provider: "claude",
    account: "claude",
    title: nameOf("demo-find"),
    taskId: githubTasks[4].id,
    taskLinks: [{ taskId: githubTasks[4].id, via: "agent" }],
    status: "idle",
    updatedAt: ago(120),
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
    title: nameOf("demo-review"),
    taskId: asanaTasks[0].id,
    taskLinks: [{ taskId: asanaTasks[0].id, via: "agent" }],
    status: "done",
    unread: true,
    updatedAt: ago(32),
  },
  {
    // It found a problem that its pull request did not add.
    id: "demo-guardian",
    orchestrator: "paseo",
    canStop: true,
    canOpen: false,
    workspace: { id: "downloads-security", name: "Downloads security" },
    prNumber: 8427,
    prVia: "request",
    provider: "claude",
    account: "claude",
    title: nameOf("demo-guardian"),
    taskId: asanaTasks[4].id,
    taskLinks: [{ taskId: asanaTasks[4].id, via: "agent" }],
    status: "done",
    unread: true,
    updatedAt: ago(27),
  },
  {
    id: "demo-designer",
    orchestrator: "paseo",
    canStop: true,
    canOpen: false,
    workspace: { id: "downloads-interface", name: "Downloads interface" },
    prNumber: 8427,
    prVia: "request",
    provider: "claude",
    account: "claude",
    title: nameOf("demo-designer"),
    taskId: asanaTasks[4].id,
    taskLinks: [{ taskId: asanaTasks[4].id, via: "agent" }],
    status: "done",
    updatedAt: ago(24),
  },
  // One for each label, on the same task. They started before Ducky named its agents,
  // so each has another title.
  ...(
    [
      ["highlight", "Highlight the words found", "idle", 74],
      ["ranking", "Show the best notes first", "done", 58],
      ["words", "Choose which words to skip", "waiting", 47],
      ["index", "Keep the index up to date", "done", 41],
      ["accents", "Ignore accents in a search", "done", 65],
      ["query", "Search while typing", "running", 3],
      ["archive", "Search in the archive", "idle", 88],
    ] as const
  ).map<Agent>(([name, title, status, minutes]) => ({
    id: "demo-search-" + name,
    orchestrator: "paseo",
    canStop: true,
    canOpen: false,
    workspace: { id: "search-" + name, name: title },
    branch: "search-" + name,
    provider: "codex",
    account: "codex",
    title,
    taskId: githubTasks[5].id,
    taskLinks: [{ taskId: githubTasks[5].id, via: "agent" }],
    ...(name === "highlight" && {
      prNumber: 18,
      prRepository: notes,
      prVia: "branch",
      branchPRs: ["https://github.com/" + notes + "/pull/18"],
    }),
    status,
    unread: name === "ranking" || name === "accents",
    updatedAt: ago(minutes),
    unsent:
      name === "index"
        ? {
            repository: notes,
            branch: "search-index",
            base: "main",
            files: 2,
            taskId: githubTasks[5].id,
            draft: false,
          }
        : undefined,
  })),
];

// The agents whose pull request was merged.
export const merged = ["demo-search-accents"];

// The agents whose worktree cannot be read.
export const unreadable = ["demo-search-archive"];
