import { z } from "zod";

const text = z.string();

const ci = z.enum(["pending", "passed", "failed", "unknown"]);

export const orchestratorId = z.enum(["paseo", "orca"]);

export type OrchestratorId = z.infer<typeof orchestratorId>;

export const orchestratorNames: Record<OrchestratorId, string> = {
  paseo: "Paseo",
  orca: "Orca",
};

// The work of an agent that GitHub does not have.
const unsent = z.object({
  repository: text,
  branch: text,
  // The default branch.
  base: text,
  files: z.number(),
  // The open pull request of the branch, if there is one.
  prNumber: z.number().optional(),
  taskId: text.optional(),
  // The last choice in this project.
  draft: z.boolean(),
  // Why the agent cannot be asked to send it now.
  blocked: text.optional(),
});

export type Unsent = z.infer<typeof unsent>;

export const agent = z.object({
  orchestrator: orchestratorId,
  canStop: z.boolean(),
  canOpen: z.boolean(),
  launchId: text.optional(),
  // Absent when Ducky does not know it. The name comes from `accountChoices`.
  account: text.optional(),
  reusable: z.boolean().optional(),
  unread: z.boolean().optional(),
  id: text,
  title: text,
  provider: text,
  updatedAt: text,
  status: z.enum(["running", "waiting", "idle", "failed", "done"]),
  taskId: text.optional(),
  branch: text.optional(),
  // The GitHub repository of `branch`. Absent when Ducky does not know it, and
  // on the default branch, which links nothing.
  branchRepository: text.optional(),
  // The URLs of the open pull requests from `branch`.
  branchPRs: z.array(text).optional(),
  cwd: text.optional(),
  // The worktree that holds `cwd`, which can be outside the workspace. Absent when
  // Git does not know it.
  checkout: text.optional(),
  stage: text.optional(),
  url: text.optional(),
  prNumber: z.number().optional(),
  prRepository: text.optional(),
  prVia: z.enum(["title", "branch", "request"]).optional(),
  unsent: unsent.optional(),
  workspace: z.object({ id: text, name: text }).optional(),
  taskLinks: z
    .array(
      z.object({
        taskId: text,
        // "title" is a PR number in the title. "name" is only a matching name.
        via: z.enum(["agent", "title", "branch", "request", "name"]),
      }),
    )
    .optional(),
});

const relation = z.object({
  tasks: z.array(
    z.object({ id: text, title: text, url: text, completed: z.boolean() }),
  ),
  // How many more there are that Ducky could not read.
  unchecked: z.number(),
});

export type Relation = z.infer<typeof relation>;

export const task = z.object({
  // Absent when Ducky could not read which tasks block which.
  relations: z.object({ blockedBy: relation, blocking: relation }).optional(),
  parentId: text.optional(),
  id: text,
  title: text,
  url: text,
  project: text.optional(),
  projects: z
    .array(
      z.object({ id: text, name: text, inherited: z.boolean().optional() }),
    )
    .optional(),
  prUrls: z.array(text).optional(),
  linkedOnly: z.boolean().optional(),
  // The GitHub login of whoever wrote the issue, unless it is the owner.
  author: text.optional(),
  due: text.optional(),
  completed: z.boolean().optional(),
  // An issue that was closed for another reason, such as "not planned".
  abandoned: z.boolean().optional(),
});

export const pr = z.object({
  headRefOid: text.optional(),
  baseRefName: text.optional(),
  number: z.number(),
  title: text,
  url: text,
  branch: text,
  taskId: text.optional(),
  taskIds: z.array(text).optional(),
  isCrossRepository: z.boolean().optional(),
  // Absent when no check counts: none exists, or all were skipped or neutral.
  ci: ci.optional(),
  checks: z.array(z.object({ name: text, status: ci })).optional(),
  review: z.enum(["approved", "requested", "changes", "pending", "unknown"]),
  reviewRequestedFromMe: z.boolean().optional(),
  draft: z.boolean().optional(),
  updatedAt: text.optional(),
  // The owner wrote it. Absent when Ducky could not read who the owner is.
  mine: z.boolean().optional(),
  // Absent when GitHub has never said.
  conflicts: z.boolean().optional(),
  // GitHub has not decided, so `conflicts` is its last known answer.
  conflictsUnsure: z.boolean().optional(),
  // The owner hid "No activity", and nothing has changed since.
  quietHidden: z.boolean().optional(),
  // Review threads from anyone. Absent when Ducky could not read them.
  unresolved: z.number().optional(),
});

export const quietRequest = z.strictObject({
  url: text
    .max(2048)
    .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/),
  updatedAt: z.iso.datetime(),
});

export const taskContext = z.object({
  task,
  prs: z.array(pr),
  partial: z.boolean().optional(),
});

const issue = z.object({
  id: text,
  title: text,
  url: text.optional(),
  kind: z.enum(["crash", "anr"]),
  users: z.union([z.number(), text]).optional(),
  events: z.union([z.number(), text]).optional(),
  version: text.optional(),
  details: text.optional(),
  lastSeen: text.optional(),
});

const resourceId = text
  .min(1)
  .max(2048)
  .regex(/^[^\x00-\x1f]+$/u);

export const workspace = z.object({ id: resourceId, name: text });

// Projects and workspaces are identified by their checkout path.
export const sourceProject = z.object({
  id: resourceId,
  orchestrators: z.array(orchestratorId),
  name: text,
  enabled: z.boolean(),
  repository: text.optional(),
  workspaceCount: z.number(),
  workspaces: z.array(workspace),
  canStart: z.boolean(),
});

export type SourceProject = z.infer<typeof sourceProject>;

export const asanaKind = z.enum(["project", "task"]);

export type AsanaKind = z.infer<typeof asanaKind>;

export const asanaSource = z.object({ id: text, name: text, asanaKind });

export type AsanaSource = z.infer<typeof asanaSource>;

// Where a project's tasks come from. GitHub means the issues of its repository.
export const taskSource = z.discriminatedUnion("tracker", [
  z.strictObject({
    tracker: z.literal("asana"),
    kind: asanaKind,
    id: text.regex(/^\d{1,32}$/),
  }),
  z.strictObject({ tracker: z.literal("github") }),
]);

export type TaskSource = z.infer<typeof taskSource>;

// An Asana number, or "owner/repo#12" in lowercase for a GitHub issue.
export const taskId = text.regex(
  /^(?:\d{1,32}|[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}#)[a-z0-9._-]{1,100}#[1-9]\d{0,9})$/,
);

export const duckyProject = z.object({
  id: text,
  name: text,
  repository: text,
  sourceId: resourceId,
  workspaceId: resourceId,
  workspaceName: text,
  tasks: taskSource,
});

export type DuckyProject = z.infer<typeof duckyProject>;

export const selection = z.strictObject({
  ids: z.array(resourceId).max(500),
  // What the page showed. A project that was missing then keeps its selection.
  listed: z.array(resourceId).max(500),
});

const binding = { sourceId: resourceId, tasks: taskSource };

export const projectRequest = z.union([
  z.strictObject({ ...binding, workspaceId: resourceId }),
  z.strictObject({
    ...binding,
    orchestrator: orchestratorId,
    workspaceName: text
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^-\x00-\x1f][^\x00-\x1f]*$/u),
  }),
]);

export type ProjectRequest = z.infer<typeof projectRequest>;

// `edits` is false when the profile only reads the checkout.
export const profiles = [
  {
    id: "auto",
    label: "dstack:auto",
    description: "Implement the task and verify the result.",
    requiresPR: false,
    edits: true,
  },
  {
    id: "architect",
    label: "dstack:architect",
    description: "Compare designs and recommend an approach. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    // Saved defaults and past launches use this ID.
    id: "challenger",
    label: "dstack:interrogate",
    description:
      "Challenge the assumptions and identify risks. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    id: "reviewer",
    label: "PR reviewer",
    description:
      "Review the diff for regressions and missing tests. Report findings locally.",
    requiresPR: true,
    edits: false,
  },
  {
    id: "investigator",
    label: "Investigator",
    description: "Investigate the cause and report evidence. Do not edit code.",
    requiresPR: false,
    edits: false,
  },
  {
    id: "ci-fixer",
    label: "CI fixer",
    description:
      "Diagnose failing checks, fix the cause locally and rerun affected tests.",
    requiresPR: true,
    edits: true,
  },
  {
    id: "review-fixer",
    label: "Review fixer",
    description:
      "Evaluate PR feedback, fix valid issues, verify and push to the PR branch.",
    requiresPR: true,
    edits: true,
  },
  {
    // Only "Fix conflicts" offers it.
    id: "conflict-fixer",
    label: "Conflict fixer",
    description:
      "Merge the base branch into the PR branch, solve the conflicts, verify and push.",
    requiresPR: true,
    edits: true,
  },
  {
    id: "custom",
    label: "Custom",
    description: "Follow the supplied instructions.",
    requiresPR: false,
    edits: true,
  },
] as const;

export const provider = z.enum(["claude", "codex"]);

export type Provider = z.infer<typeof provider>;

export const providerNames: Record<Provider, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

// A provider ID in Paseo. In Orca, an account ID or "system" for its default.
export const accountId = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);

const account = z.object({
  id: accountId,
  // Can be an email address, so it stays out of prompts, titles and logs.
  name: text,
  // False when the tool reports it signed out or unavailable.
  usable: z.boolean(),
  // True when Ducky could not check it. It may belong to another provider.
  unread: z.boolean().optional(),
});

export type Account = z.infer<typeof account>;

export const accountChoices = z.object({
  accounts: z.array(account),
  // The checkout that `preferred` belongs to.
  sourceId: resourceId.optional(),
  preferred: accountId.optional(),
});

export type AccountChoices = z.infer<typeof accountChoices>;

export const accountDefault = z.strictObject({
  sourceId: resourceId,
  orchestrator: orchestratorId,
  provider,
  // null removes the default.
  account: accountId.nullable(),
});

export type AccountDefault = z.infer<typeof accountDefault>;

const optionId = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._\[\]-]{0,127}$/);

export const launchModels = z.array(
  z.object({
    id: optionId,
    model: text.min(1).max(256),
    thinkingOptionIds: z.array(optionId),
    defaultThinkingOptionId: optionId.nullish(),
  }),
);

export type LaunchModel = z.infer<typeof launchModels>[number];

export const launchSettings = z
  .strictObject({
    provider,
    model: optionId.optional(),
    reasoning: optionId.optional(),
  })
  .refine(({ model, reasoning }) => !reasoning || !!model);

export const id = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,120}$/);

const commitId = text.regex(/^[a-f0-9]{40}$/);

// Two launches of one task with the same `id` start from the same commit.
export const comparison = z.strictObject({ id: z.uuid(), commit: commitId });

// Where both agents of a comparison start.
export const comparisonStart = z.object({
  commit: commitId,
  // False when Git could not fetch, so a newer commit may exist.
  latest: z.boolean(),
});

export type ComparisonStart = z.infer<typeof comparisonStart>;

const launchFields = {
  requestId: z.uuid(),
  orchestrator: orchestratorId,
  projectId: z.uuid(),
  taskId: taskId.optional(),
  existingAgentId: id.optional(),
  // The checkout path of a worktree to share, instead of a new one.
  worktreeId: resourceId.optional(),
  profile: z.enum(profiles.map((p) => p.id)),
  ...launchSettings.shape,
  prNumber: z.int().positive().optional(),
  revision: commitId.optional(),
  comparison: comparison.optional(),
};

export const instructionLimit = { project: 4096, global: 8192 };

export const instructions = text.regex(/^[^\0]*$/u);

// The GitHub account that posts comments, and who can read them.
export const commenter = z.strictObject({
  account: text.regex(/^[a-zA-Z0-9_-]{1,64}$/),
  audience: z.enum(["public", "internal", "private"]),
});

export type Commenter = z.infer<typeof commenter>;

export const launchRequest = z.strictObject({
  ...launchFields,
  // What the form showed. Its presence lets the reviewer post comments.
  comments: commenter.optional(),
  account: accountId.optional(),
  includeRelated: z.boolean().optional(),
  instructions: instructions.max(instructionLimit.project),
});

export type LaunchRequest = z.infer<typeof launchRequest>;

// A launch with the exact prompt that the owner saw.
export const approvedLaunch = launchRequest.extend({
  prompt: text.min(1).max(8192),
});

export type ApprovedLaunch = z.infer<typeof approvedLaunch>;

export type ProfileId = LaunchRequest["profile"];

export const assignment = z.object({
  ...launchFields,
  // Records saved before this field existed were all launched in Paseo.
  orchestrator: orchestratorId.default("paseo"),
  status: z.enum(["pending", "started", "uncertain", "failed"]),
  createdAt: text,
  previousUpdate: text.optional(),
  agentId: resourceId.optional(),
  workspaceId: resourceId.optional(),
  // For a shared worktree: the agents there before the start, and whether a tool
  // has listed the new one since.
  agentsBefore: z.array(resourceId).optional(),
  listed: z.boolean().optional(),
  // GitHub showed no conflict after this fix, so a later conflict is a new one.
  done: z.boolean().optional(),
  // Set when Ducky started it from a plan, without a click.
  planned: z.boolean().optional(),
  // For a planned one or a fix of conflicts: whether it was seen at rest since.
  ended: z.boolean().optional(),
  // Only for a comparison, whose missing agent must get the same ones.
  instructions: text.optional(),
  includeRelated: z.boolean().optional(),
});

export type Assignment = z.infer<typeof assignment>;

// What a planned agent waits for. The pull request is in the project's repository.
export const condition = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("agent"), id: resourceId }),
  z.strictObject({ type: z.literal("pr"), number: z.int().positive() }),
  z.strictObject({ type: z.literal("task"), id: taskId }),
]);

export type Condition = z.infer<typeof condition>;

export const planState = z.discriminatedUnion("kind", [
  // The note says what else holds it back, such as a source that does not answer.
  z.object({ kind: z.literal("waiting"), note: text.optional() }),
  // It needs the owner. Nothing was started.
  z.object({ kind: z.literal("stopped"), reason: text }),
  // An agent may have started, so it must never start again.
  z.object({ kind: z.literal("unconfirmed"), reason: text }),
]);

export type PlanState = z.infer<typeof planState>;

export const plan = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  // The title of its task or pull request.
  title: text,
  // The title of what it waits for.
  awaited: text,
  condition,
  // The tool of the agent that it waits for.
  awaitedIn: orchestratorId.optional(),
  request: approvedLaunch,
  createdAt: z.iso.datetime(),
  state: planState,
});

export type Plan = z.infer<typeof plan>;

export const planRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    request: approvedLaunch,
    condition,
    // The plan that this one takes the place of.
    replaces: z.uuid().optional(),
  }),
  z.strictObject({ type: z.literal("start"), id: z.uuid() }),
  z.strictObject({ type: z.literal("cancel"), id: z.uuid() }),
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
]);

export type PlanRequest = z.infer<typeof planRequest>;

// The result that the owner chose for a task. null removes the choice.
export const keptRequest = z.strictObject({
  taskId,
  agentId: resourceId.nullable(),
});

export type KeptRequest = z.infer<typeof keptRequest>;

// A request to an agent to send its work to GitHub.
export const publishRequest = z.strictObject({
  requestId: z.uuid(),
  agentId: id,
  updatedAt: text.min(1).max(64),
  draft: z.boolean(),
  prompt: text.min(1).max(8192),
});

export type PublishRequest = z.infer<typeof publishRequest>;

export const publication = z.object({
  requestId: z.uuid(),
  agentId: id,
  sourceId: resourceId,
  prNumber: z.number().optional(),
  // Only for a new pull request.
  draft: z.boolean().optional(),
  status: z.enum(["started", "uncertain"]),
  createdAt: text,
  // The `updatedAt` of the agent when the request was sent.
  previousUpdate: text,
  // Set once GitHub had the work after this request.
  done: z.boolean().optional(),
});

export type Publication = z.infer<typeof publication>;

// The worktree that already has the branch of a pull request, or why it cannot be shared.
export const worktreeOffer = z.union([
  z.object({ id: resourceId }),
  z.object({ reason: text }),
]);

export type WorktreeOffer = z.infer<typeof worktreeOffer>;

// The agent that wrote a pull request, or why it cannot fix the conflicts.
export const authorOffer = z.union([
  z.object({ id }),
  z.object({ reason: text }),
]);

export type AuthorOffer = z.infer<typeof authorOffer>;

// The latest fix of a pull request that has conflicts.
export const fix = z.object({
  url: text,
  // "remain" when the agent finished and the conflicts are still there.
  state: z.enum(["fixing", "remain"]),
  agentId: resourceId.optional(),
});

export type Fix = z.infer<typeof fix>;

// Where a worktree stands, in the order the page shows them.
export const worktreeGroup = z.enum([
  "risk",
  "unknown",
  "missing",
  "safe",
  "waiting",
  "active",
  // Nothing is at risk, but Ducky never removes it. `note` says why.
  "kept",
]);

export type WorktreeGroup = z.infer<typeof worktreeGroup>;

const head = text.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const worktree = z.object({
  // The checkout path.
  id: resourceId,
  project: text,
  // Absent when no branch is checked out.
  branch: text.optional(),
  head,
  group: worktreeGroup,
  // Why it is unknown, or why it cannot be selected.
  note: text.optional(),
  // False when Ducky refuses to remove it. Only "safe" and "missing" can be true.
  removable: z.boolean(),
  // Absent when Ducky could not read it.
  activeAt: z.iso.datetime().optional(),
  files: z.number().optional(),
  // Commits that are not on GitHub.
  commits: z.number().optional(),
  agents: z.array(agent.pick({ id: true, title: true, status: true })),
  pr: pr.pick({ number: true, title: true, url: true }).optional(),
  // The tool that removes it. Git removes the others.
  manager: orchestratorId.optional(),
});

export type Worktree = z.infer<typeof worktree>;

export const worktreeList = z.object({
  worktrees: z.array(worktree),
  // The projects whose worktrees could not be listed.
  errors: z.array(z.object({ project: text, reason: text })),
});

export type WorktreeList = z.infer<typeof worktreeList>;

// What the page showed when the owner confirmed. A difference stops the removal.
export const worktreeRemoval = z.strictObject({
  id: resourceId,
  head,
  missing: z.boolean(),
});

export type WorktreeRemoval = z.infer<typeof worktreeRemoval>;

export const activityKind = z.enum([
  "agent-failed",
  "agent-waiting",
  "agent-finished",
  "pr-failed",
  "pr-conflicts",
  "pr-changes",
  "pr-requested",
  "pr-approved",
  "pr-merged",
  "pr-closed",
  "task-added",
  "plan-started",
  "plan-attention",
]);

export type ActivityKind = z.infer<typeof activityKind>;

// Something that changed between two refreshes. `item` is the key of its card.
export const activity = z.object({
  id: z.number(),
  at: z.iso.datetime(),
  kind: activityKind,
  item: text,
  title: text,
  url: text.optional(),
});

export type Activity = z.infer<typeof activity>;

export const snapshot = z.object({
  activity: z.array(activity).optional(),
  assignments: z.array(assignment).optional(),
  plans: z.object({ paused: z.boolean(), list: z.array(plan) }).optional(),
  // The ID of the kept agent for each task ID.
  kept: z.record(text, text).optional(),
  // The latest request of each agent that is not done.
  publications: z.array(publication).optional(),
  // One at most for each pull request.
  fixes: z.array(fix).optional(),
  sources: z.array(sourceProject).optional(),
  projects: z.array(duckyProject).optional(),
  agents: z.array(agent),
  tasks: z.array(task),
  prs: z.array(pr),
  issues: z.array(issue),
  // The repositories whose issues this refresh read. A failed one is missing.
  taskRepositories: z.array(text).optional(),
  errors: z.object({
    paseo: text.optional(),
    orca: text.optional(),
    asana: text.optional(),
    // GitHub Issues. "github" is for pull requests.
    githubTasks: text.optional(),
    github: text.optional(),
    // The lists were read, but not whose pull requests they hold.
    githubAccount: text.optional(),
    vitals: text.optional(),
    backup: text.optional(),
  }),
  csrf: text.optional(),
});

export type Snapshot = z.infer<typeof snapshot>;

export type Agent = z.infer<typeof agent>;

export type Task = z.infer<typeof task>;

export type PR = z.infer<typeof pr>;

export type CI = z.infer<typeof ci>;

export type Issue = z.infer<typeof issue>;

const globalRequest = launchRequest
  .omit({
    projectId: true,
    existingAgentId: true,
    worktreeId: true,
    prNumber: true,
    revision: true,
    comparison: true,
    comments: true,
    includeRelated: true,
  })
  .extend({ instructions: instructions.max(instructionLimit.global) });

export type GlobalRequest = z.infer<typeof globalRequest>;

export const action = z.discriminatedUnion("type", [
  globalRequest.extend({
    type: z.literal("start"),
    // The checkout whose default account the form showed.
    sourceId: resourceId.optional(),
    prompt: text.min(1).max(instructionLimit.global + 1024),
  }),
  z.strictObject({ type: z.literal("stop"), id }),
  z.strictObject({ type: z.literal("open"), id: resourceId }),
]);

export type Action = z.infer<typeof action>;

export const devices = z.array(
  z.object({ id: z.uuid(), name: z.string(), pairedAt: z.iso.datetime() }),
);

export type Device = z.infer<typeof devices>[number];

export const deviceSettings = z.object({
  // Absent when remote access is off.
  origin: z.string().optional(),
  devices,
});

export const notificationChoices = z.strictObject({
  agents: z.boolean(),
  prs: z.boolean(),
  // Titles pass through Apple's or Google's servers, encrypted.
  titles: z.boolean(),
});

export type NotificationChoices = z.infer<typeof notificationChoices>;

export const notificationSettings = z.object({
  key: z.string(),
  // Absent when this device receives nothing.
  choices: notificationChoices.optional(),
});

export const pairingKey = z.object({
  key: z.string(),
  expiresAt: z.iso.datetime(),
});

export const changedFile = z.object({
  path: z.string(),
  status: z.enum(["added", "changed", "deleted"]),
  // Absent for binary files.
  added: z.number().optional(),
  removed: z.number().optional(),
});

export const agentChanges = z.object({
  base: z.string(),
  files: z.array(changedFile),
  // How many files the list leaves out.
  hidden: z.number(),
});

export type AgentChanges = z.infer<typeof agentChanges>;

export const filePatch = z.object({ patch: z.string(), cut: z.boolean() });

export type FilePatch = z.infer<typeof filePatch>;

const version = z.object({ commit: commitId, date: text.optional() });

export const progress = z.object({
  commit: commitId,
  step: z.enum([
    "start",
    "download",
    "install",
    "check",
    "restart",
    "done",
    "failed",
  ]),
  at: z.iso.datetime(),
  // Why it failed, or what to know about a release that worked.
  message: text.optional(),
});

export type Progress = z.infer<typeof progress>;

export const updateStatus = z.object({
  live: version,
  previous: version
    .extend({
      // The date of the database copy that a rollback may have to use.
      restores: text.optional(),
      // Set when another version set up the macOS services.
      services: z.boolean().optional(),
    })
    .optional(),
  offer: version
    .extend({
      changes: z.array(z.object({ title: text, url: text.optional() })),
      // Set when the VPS needs its own release.
      gateway: z.boolean(),
      // Set when the page cannot install this update.
      commands: z.array(text).optional(),
    })
    .optional(),
  // The latest commit of main, when it is newer and cannot be offered.
  held: z
    .object({ commit: commitId, ci: z.enum(["pending", "failed", "none"]) })
    .optional(),
  problem: text.optional(),
  run: progress.extend({ active: z.boolean() }).optional(),
  // Requests that the restart waits for.
  sending: z.number(),
});

export type UpdateStatus = z.infer<typeof updateStatus>;

export const updateRequest = z.strictObject({
  type: z.enum(["update", "rollback"]),
  commit: commitId,
});

export type UpdateRequest = z.infer<typeof updateRequest>;
