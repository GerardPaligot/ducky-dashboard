import { codeOf } from "../services/index.ts";
import { bugTestUses } from "./bug-tests.ts";
import { chatJobs, chatPrompt, chatRules } from "./chat.ts";
import { opinionMessage } from "./designs.ts";
import { globalPrompt, launchPrompt } from "./launch.ts";
import { applyMethod } from "./lessons.ts";
import { commitPrompt } from "./local.ts";
import { agentName } from "./names.ts";
import { placeOn } from "./places.ts";
import { publishPrompt } from "./publish.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { canPost, profileOf, profiles } from "./schema/profiles.ts";
import { type Unsent } from "./schema/publish.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type TaskSource } from "./schema/tasks.ts";
import { withServices } from "./services.ts";
import { taskLabel, taskName } from "./tasks.ts";

export const work: Unsent = {
  repository: "Example/App",
  branch: "topic",
  base: "develop",
  files: 2,
  draft: false,
};

// The projects whose prompts must stay the same, each with one of its tasks.
export const lists: { name: string; tasks: TaskSource; taskId: string }[] = [
  {
    ...{ name: "GitHub Issues", taskId: "example/app#12" },
    tasks: { tracker: "github" },
  },
  {
    ...{ name: "Asana project", taskId: "42" },
    tasks: { tracker: "asana", kind: "project", id: "7" },
  },
  {
    ...{ name: "Asana parent task", taskId: "42" },
    tasks: { tracker: "asana", kind: "task", id: "7" },
  },
];

// Every message that Ducky can send to an agent, by name. `remote` is the name of the branch
// on the code service, when it is not the one of this Mac.
export function messages(
  { taskId, tasks } = lists[0],
  provider: LaunchRequest["provider"] = "codex",
  remote?: string,
  {
    computer,
    repository = "example/app",
  }: { computer?: string; repository?: string } = {},
) {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const revision = "a".repeat(40);
  const url = "https://github.com/example/app/pull/13";
  const project = withServices({
    ...{ id: uuid, name: "App", repository },
    sourceId: placeOn(computer, "/app"),
    ...{ workspaceId: "/app", workspaceName: "Main" },
    tasks,
  });
  const data: Snapshot = {
    ...{ agents: [], errors: {}, tasks: [], projects: [project] },
    findings: [{ url, open: [5], requestId: uuid }],
    prs: [
      {
        ...{ number: 13, title: "Title", url, branch: "topic", remote },
        ...{ baseRefName: "main", headRefOid: revision, review: "unknown" },
        isCrossRepository: false,
      },
    ],
  };
  const all = new Map<string, string>([
    ["publish, new", publishPrompt({ ...work, remote }, false)],
    ["publish, draft", publishPrompt({ ...work, remote, taskId: "42" }, true)],
    ["publish, open", publishPrompt({ ...work, remote, prNumber: 13 }, false)],
    ["opinion", opinionMessage("design.md", "opinion.md")],
  ]);
  for (const { id: profile } of profiles) {
    // Their agents get the message of a normal review, or one of `bug-tests.ts`.
    if (bugTestUses.includes(profile)) continue;
    if (chatJobs.includes(profile)) {
      for (const issues of [true, false])
        all.set(
          `${profile}, ${issues ? "issues" : "no issues"}`,
          chatPrompt(
            project,
            { bot: { id: uuid, instructions: "" }, instructions: "" },
            issues,
            profile,
          ),
        );
      continue;
    }
    const base = { profile, provider, instructions: "" };
    const launch = (more: Partial<LaunchRequest>, undecided?: boolean) =>
      launchPrompt(
        {
          ...{ requestId: uuid, projectId: uuid, orchestrator: "paseo" },
          ...{ ...base, computer, ...more },
        },
        data,
        undecided,
      );
    const pull = { prNumber: 13, revision };
    for (const [place, more] of Object.entries({
      new: {},
      reused: { existingAgentId: "agent" },
      shared: { worktreeId: "/topic" },
    }))
      all.set(`${profile}, ${place}`, launch({ ...pull, ...more }));
    if (canPost(profile) && !codeOf(repository).none) {
      const comments = { account: "robot", audience: "public" } as const;
      all.set(`${profile}, posts`, launch({ ...pull, comments }));
    }
    if (profileOf(profile).shares)
      all.set(`${profile}, undecided`, launch(pull, true));
    if (profileOf(profile).requiresPR) continue;
    all.set(`${profile}, task`, launch({ taskId }));
    all.set(
      `${profile}, global`,
      globalPrompt(
        { ...base, requestId: uuid, orchestrator: "paseo" },
        computer,
        project.sourceId,
      ),
    );
    for (const design of [
      { kind: "write", format: "Short." },
      { kind: "follow" },
      { kind: "without" },
      { kind: "challenge", version: "a".repeat(64) },
    ] as const)
      all.set(`${profile}, ${design.kind}`, launch({ taskId, design }));
  }
  return all;
}

// The rest of what an agent reads: what its launch adds in a rare state, and the messages
// of the other features.
export function rareMessages({ taskId, tasks } = lists[0]) {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const revision = "a".repeat(40);
  const repository = "example/app";
  const at = "2026-01-02T03:04:05.000Z";
  const project = withServices({
    ...{ id: uuid, name: "App", repository, sourceId: "/app" },
    ...{ workspaceId: "/app", workspaceName: "Main", tasks },
  });
  const task = (id: string, parentId?: string) => ({
    ...{ id, parentId, title: "Task " + id, url: "https://example.com/" + id },
  });
  const childOf = (n: number) =>
    taskId.includes("#") ? `${repository}#${100 + n}` : String(100 + n);
  const rule = {
    ...{ id: "r1", type: "add" as const, how: "test" as const, text: "Rule." },
    ...{ file: "AGENTS.md", comments: [{ id: 1, pull: 9 }] },
  };
  const data: Snapshot = {
    ...{ agents: [], errors: {}, projects: [project], prs: [] },
    tasks: [
      task(taskId, childOf(0)),
      ...Array.from({ length: 13 }, (_, n) => task(childOf(n + 1), taskId)),
    ],
    health: [
      {
        ...{ repository, branch: "main", commit: revision, readAt: at },
        ...{ url: "https://github.com/example/app/commits/main" },
        state: {
          kind: "broken",
          since: {
            ...{ commit: revision, number: 9, title: "Merged", at },
            url: "https://github.com/example/app/pull/9",
          },
          checks: [{ name: "test" }],
        },
      },
    ],
  };
  const launch = (more: Partial<LaunchRequest>, local?: string) =>
    launchPrompt(
      {
        ...{ requestId: uuid, projectId: uuid, orchestrator: "paseo" },
        ...{ profile: "auto", provider: "claude", instructions: "", ...more },
      },
      data,
      false,
      local,
    );
  return new Map<string, string>([
    ["related tasks", launch({ taskId })],
    ["repair", launch({ profile: "custom", repair: revision })],
    [
      "review in Ducky",
      launch({ profile: "reviewer", taskId, revision }, "topic"),
    ],
    [
      "fixes in Ducky",
      launch({ profile: "findings-fixer", taskId, revision }, "topic"),
    ],
    ["conversation", launch({ profile: "task-lead", taskId })],
    ["commit", commitPrompt("topic", "main")],
    ["publish", publishPrompt({ ...work, taskId }, false)],
    [
      "publish, another repository",
      publishPrompt({ ...work, taskId, repository: "Example/Other" }, false),
    ],
    ["rules", applyMethod([rule], repository, "topic")],
    ["rules to copy", chatRules(project, true)],
    ["task", [taskLabel(taskId), taskName(taskId)].join("\n")],
    ["name", agentName({ taskId, title: "A title", profile: "auto" })],
    ["name without a title", agentName({ taskId, profile: "auto" })],
  ]);
}
