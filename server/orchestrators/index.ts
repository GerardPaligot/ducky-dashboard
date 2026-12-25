import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, sep } from "node:path";
import { promisify } from "node:util";
import { type Account } from "../../shared/schema/accounts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type AgentAnswer } from "../../shared/schema/answers.ts";
import { type ComparisonStart } from "../../shared/schema/comparisons.ts";
import { type LaunchModel } from "../../shared/schema/launch.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { taskReferences } from "../../shared/tasks.ts";
import { expandHome, repository } from "../config.ts";
import { Refusal } from "../refusal.ts";
import { type Late } from "../sources/cache.ts";
import { explain, type FailureLog } from "../sources/problems.ts";

export const execute = promisify(execFile);

export const options = {
  cwd: repository,
  timeout: 15000,
  maxBuffer: 8 * 1024 * 1024,
};

export const createTimeout = 120_000;

// A deletion that is stopped halfway leaves a part of the folder.
export const removeTimeout = 600_000;

export interface Inventory {
  // `handle` is the tool's own id and never reaches the browser.
  projects: { root: string; name: string; handle: string; git: boolean }[];
  workspaces: { path: string; root: string; name: string; handle: string }[];
  agents: InventoryAgent[];
  // The tool did not answer now, so this is what it said before.
  older?: boolean;
  // Every folder an agent works in that `agents` may not show.
  busy: string[];
}

export type InventoryAgent = Pick<
  Agent,
  | "id"
  | "title"
  | "provider"
  | "updatedAt"
  | "status"
  | "unread"
  | "url"
  | "launchId"
  | "taskId"
  | "account"
> & {
  path: string;
  cwd: string;
  reusable: boolean;
  // The title without a number that the tool may have cut in half.
  parsableTitle: string;
};

export interface SourceRef {
  root: string;
  name: string;
  handle: string;
}

export interface LaunchInput {
  requestId: string;
  provider: Provider;
  account: string;
  model?: string;
  reasoning?: string;
  taskId?: string;
  title?: string;
  prompt: string;
}

// Thrown while no agent has received anything, so the request may be sent again.
// `temporary` when the same request can work later without a change.
export class NotStarted extends Refusal {
  readonly temporary: boolean;
  constructor(message = "", temporary = false) {
    super(409, message);
    this.temporary = temporary;
  }
}

export interface Orchestrator {
  id: OrchestratorId;
  // null when the CLI is not installed; throws when installed but not answering.
  // With `late`, a page can get the last answer when the tool fails.
  inventory(late?: Late): Promise<Inventory | null>;
  accounts(provider: Provider): Promise<Account[]>;
  models(provider: Provider, account?: string): Promise<LaunchModel[]>;
  createWorkspace(
    source: SourceRef,
    base: string,
    branch: string,
    title: string,
  ): Promise<{ id: string; name: string }>;
  // `account` is absent from the answers when the tool may have used another one.
  // A tool that makes launches wait calls `ready` when the turn comes. It throws
  // when the launch must not start any more.
  launch(
    source: SourceRef,
    base: string,
    branch: string,
    request: LaunchInput,
    ready?: () => Promise<void>,
  ): Promise<{ agentId: string; workspaceId: string; account?: string }>;
  // Starts an agent in the workspace with this handle. `ready` throws when the
  // workspace or the agent became busy. A tool that waits calls it again.
  launchIn(
    workspace: string,
    request: LaunchInput,
    ready: () => Promise<void>,
  ): Promise<{ agentId: string; account?: string }>;
  send(
    agent: Agent,
    prompt: string,
    ready: () => Promise<void>,
  ): Promise<{ account?: string }>;
  // Whether the last turn of an agent at rest ended by itself, not by a stop.
  // Rejects when the tool cannot tell.
  completed(agentId: string): Promise<boolean>;
  // The last message that the agent wrote to the owner. It leaves the agent as it
  // is, and rejects when only a start of the agent could give the message.
  answer(agentId: string): Promise<Omit<AgentAnswer, "working">>;
  // The worktrees of this checkout that the tool removes itself, without the main
  // one. Empty when the CLI is not installed.
  worktrees(root: string): Promise<string[]>;
  // Never forces. The tool can answer that it did it and still leave the folder.
  removeWorktree(path: string): Promise<void>;
  stop?(agent: Agent): Promise<void>;
  open?(agent: Agent): Promise<void>;
}

// Node reports the same code when the folder the command runs in is missing.
export const notInstalled = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT" && existsSync(options.cwd);

// Remote paths carry a host prefix, so they are not absolute and stay unchanged.
export const real = async (path: string) =>
  isAbsolute(path) ? realpath(path).catch(() => path) : path;

export async function git(cwd: string, ...args: string[]) {
  return (await execute("git", args, { ...options, cwd })).stdout.trim();
}

type Handles = Partial<
  Record<OrchestratorId, { handle: string; name: string }>
>;

// The same tools for a page. One that fails keeps its last agents on the screen, and
// is a problem only when it fails again.
export function keepInventories(
  tools: Orchestrator[],
  failures?: FailureLog,
): Orchestrator[] {
  return tools.map((tool) => {
    const name = orchestratorNames[tool.id];
    let good: { value: Inventory; start: number; readAt: number } | undefined;
    // Orders the starts and the failures. The overview and a project can read at the
    // same time, which is one try.
    let step = 0;
    let failed: number | undefined;
    return {
      ...tool,
      // Agents change at any time, so a page waits for the current ones.
      async inventory(late) {
        const start = ++step;
        const readAt = Date.now();
        try {
          const inventory = await tool.inventory();
          // An update of the app can remove the command for a moment.
          if (!inventory && good)
            throw Object.assign(Error("Not found"), { code: "ENOENT" });
          failures?.worked(name, "inventory");
          failed = undefined;
          if (inventory && start > (good?.start ?? 0))
            good = { value: inventory, start, readAt };
          return inventory;
        } catch (error) {
          failures?.failed(name, "inventory", error, Date.now() - readAt);
          const again = failed !== undefined && start > failed;
          failed ??= ++step;
          if (!good) throw error;
          if (again) late?.(error, good.readAt);
          return { ...good.value, older: true };
        }
      },
    };
  });
}

export async function discover(
  orchestrators: Orchestrator[],
  enabled: () => Set<string>,
  adopt?: (
    projects: Map<string, string>,
    workspaces: Map<string, string>,
  ) => void,
) {
  const errors: OrchestratorId[] = [];
  const reasons: Partial<Record<OrchestratorId, string>> = {};
  const fail = (id: OrchestratorId, error: unknown, readAt?: number) => {
    if (!errors.includes(id)) errors.push(id);
    reasons[id] = explain(orchestratorNames[id], error, { readAt });
  };
  // These gave an older answer. It is shown, but nothing may be decided from it.
  const older: OrchestratorId[] = [];
  // The command was not found. An app that is being updated can cause it too.
  const absent: OrchestratorId[] = [];
  const ordered = [...orchestrators].sort(
    (a, b) =>
      orchestratorId.options.indexOf(a.id) -
      orchestratorId.options.indexOf(b.id),
  );
  const answers = await Promise.all(
    ordered.map(async (tool) => {
      try {
        const inventory = await tool.inventory((error, readAt) =>
          fail(tool.id, error, readAt),
        );
        if (!inventory) {
          absent.push(tool.id);
          return [];
        }
        if (inventory.older) older.push(tool.id);
        const [projects, workspaces, agents, busy] = await Promise.all([
          Promise.all(
            inventory.projects.map(async (p) => ({
              ...p,
              root: await real(p.root),
            })),
          ),
          Promise.all(
            inventory.workspaces.map(async (w) => ({
              ...w,
              path: await real(w.path),
              root: await real(w.root),
            })),
          ),
          Promise.all(
            inventory.agents.map(async (a) => ({
              ...a,
              path: await real(a.path),
            })),
          ),
          Promise.all(inventory.busy.map(real)),
        ]);
        return [{ tool, projects, workspaces, agents, busy }];
      } catch (error) {
        fail(tool.id, error);
        return [];
      }
    }),
  ).then((v) => v.flat());
  // Older databases hold Paseo ids. Rewrite them before reading the selection.
  for (const answer of answers)
    if (answer.tool.id === "paseo")
      adopt?.(
        new Map(answer.projects.map((p) => [p.handle, p.root])),
        new Map(answer.workspaces.map((w) => [w.handle, w.path])),
      );
  const active = enabled();
  const projects = new Map<
    string,
    { name: string; git: boolean; handles: Handles }
  >();
  const workspaces = new Map<
    string,
    {
      root: string;
      name: string;
      handles: Partial<Record<OrchestratorId, string>>;
    }
  >();
  for (const answer of answers) {
    for (const { root, name, handle, git } of answer.projects) {
      const project = projects.get(root) ?? { name, git, handles: {} };
      project.handles[answer.tool.id] ??= { handle, name };
      projects.set(root, project);
    }
    for (const { path, root, name, handle } of answer.workspaces) {
      const workspace = workspaces.get(path) ?? { root, name, handles: {} };
      workspace.handles[answer.tool.id] ??= handle;
      workspaces.set(path, workspace);
    }
  }
  const common = await git(
    repository,
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ).catch(() => "");
  const sources = await Promise.all(
    [...projects].map(async ([id, { name, git: isGit, handles }]) => {
      const enabled = active.has(id);
      const local = enabled && isGit && isAbsolute(id);
      const [remote, dir] = local
        ? await Promise.all([
            git(id, "remote", "get-url", "origin").catch(() => ""),
            git(
              id,
              "rev-parse",
              "--path-format=absolute",
              "--git-common-dir",
            ).catch(() => ""),
          ])
        : ["", ""];
      const matches = [...workspaces].filter(([, w]) => w.root === id);
      const project: SourceProject = {
        id,
        name,
        enabled,
        orchestrators: answers
          .map((a) => a.tool.id)
          .filter((tool) => handles[tool]),
        repository: remote.match(
          /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
        )?.[1],
        workspaceCount: matches.length,
        workspaces: enabled
          ? matches.map(([id, { name }]) => ({ id, name }))
          : [],
        canStart: !!common && dir === common,
      };
      return { project, handles, git: isGit };
    }),
  );
  const agents = answers.flatMap(({ tool, agents }) =>
    agents.flatMap(({ path, ...agent }) => {
      const workspace = workspaces.get(path);
      if (!workspace || !active.has(workspace.root)) return [];
      return [
        {
          ...agent,
          sourceId: workspace.root,
          workspace: { id: path, name: workspace.name },
          orchestrator: tool.id,
          canStop: !!tool.stop,
          canOpen: !!tool.open,
        },
      ];
    }),
  );
  // Any tool's agent can keep a checkout busy for the others.
  const unplaced = new Set(answers.flatMap((a) => a.busy));
  const busy = (agent: (typeof agents)[number]) =>
    unplaced.has(agent.workspace.id) ||
    agents.some(
      (other) =>
        other !== agent &&
        other.workspace.id === agent.workspace.id &&
        ["running", "waiting"].includes(other.status),
    );
  // Agents of hidden projects count too, and a Paseo agent can work outside its
  // workspace.
  const working = await Promise.all(
    answers.flatMap(({ agents, busy }) => [
      ...busy,
      ...agents
        .filter((a) => ["running", "waiting"].includes(a.status))
        .flatMap((a) =>
          isAbsolute(a.path) ? [a.path, real(expandHome(a.cwd))] : [a.path],
        ),
    ]),
  );
  return {
    sources,
    workspaces,
    working,
    agents: agents.map((a) => ({ ...a, reusable: a.reusable && !busy(a) })),
    errors,
    // Why each of them did not answer.
    reasons,
    older,
    absent,
  };
}

export type Catalog = Awaited<ReturnType<typeof discover>>;

export type Source = Catalog["sources"][number];

export const sourceRef = (
  source: Source,
  tool: OrchestratorId,
): SourceRef | undefined => {
  const known = source.handles[tool];
  return known && { root: source.project.id, ...known };
};

// Changes when Git fetches or pushes a branch of origin.
export const originState = async (cwd: string) =>
  createHash("sha1")
    .update(
      await git(
        cwd,
        "for-each-ref",
        "--format=%(objectname) %(refname)",
        "refs/remotes/origin",
      ),
    )
    .digest("base64");

type Worktrees = Map<
  string,
  { branch: string; head: string; main: boolean; locked: boolean }
>;

// The first worktree that Git lists is the main checkout.
export async function worktrees(cwd: string) {
  const { stdout } = await execute(
    "git",
    ["worktree", "list", "--porcelain", "-z"],
    { ...options, cwd },
  );
  const found: Worktrees = new Map();
  const entry = (main: boolean) => ({
    branch: "",
    head: "",
    main,
    locked: false,
  });
  let current = entry(true);
  let path = "";
  for (const field of stdout.split("\0")) {
    if (field.startsWith("worktree ")) {
      current = entry(!path);
      path = field.slice("worktree ".length);
      found.set(path, current);
    }
    // A bare repository has no files of its own.
    if (field === "bare") found.delete(path);
    if (/^locked\b/.test(field)) current.locked = true;
    if (field.startsWith("HEAD ")) current.head = field.slice("HEAD ".length);
    if (field.startsWith("branch refs/heads/"))
      current.branch = field.slice("branch refs/heads/".length);
  }
  return found;
}

export async function describeAgents(
  catalog: Catalog,
  projectId?: string,
): Promise<Agent[]> {
  const sources = catalog.sources.filter(
    (d) =>
      d.project.workspaces.length && (!projectId || d.project.id === projectId),
  );
  if (!sources.length) return [];
  const rows = catalog.agents.filter((a) =>
    sources.some((s) => s.project.id === a.sourceId),
  );
  const [refs, checkouts] = await Promise.all([
    worktrees(projectId ?? repository).catch((): Worktrees => new Map()),
    Promise.all(
      sources.map(async ({ project }) => {
        const [refs, base] = await Promise.all([
          worktrees(project.id).catch((): Worktrees => new Map()),
          defaultBranch(project.id),
        ]);
        return { refs, base, repository: project.repository };
      }),
    ),
  ]);
  const known = checkouts.flatMap(({ refs }) => [...refs.keys()]);
  const paths = await Promise.all(rows.map((a) => real(expandHome(a.cwd))));
  return rows.map(({ sourceId: _, parsableTitle, reusable, ...agent }, i) => {
    const path = paths[i];
    const local = refs.has(path);
    // A Paseo agent can work outside its workspace, so only its folder counts.
    const checkout = checkouts.find((c) => c.refs.has(path));
    const branch =
      (refs.get(path) ?? checkout?.refs.get(path))?.branch || undefined;
    // Worktrees can be inside the main checkout, so the longest path wins.
    const place = known
      .filter((root) => path === root || path.startsWith(root + sep))
      .sort((a, b) => b.length - a.length)[0];
    const pr = local && parsableTitle.match(/\bPR\s*#(\d+)\b/i);
    const ids = local ? taskReferences(parsableTitle) : [];
    return {
      ...agent,
      checkout: place,
      reusable: reusable && !!checkout,
      branch,
      branchRepository:
        branch && checkout?.base !== "origin/" + branch
          ? checkout?.repository
          : undefined,
      taskId: agent.taskId ?? (ids.length === 1 ? ids[0] : undefined),
      prNumber: pr ? Number(pr[1]) : undefined,
      prVia: pr ? "title" : undefined,
    };
  });
}

export async function defaultBranch(cwd: string) {
  const base = await git(
    cwd,
    "symbolic-ref",
    "--short",
    "refs/remotes/origin/HEAD",
  ).catch(() => "");
  return base.startsWith("origin/") ? base : null;
}

// Brings the default branch up to date with GitHub, so that a new worktree has
// the latest merge. Rejects when GitHub does not answer.
export async function fetchDefault(
  cwd: string,
): Promise<{ base: string } | { reason: string }> {
  const base = await defaultBranch(cwd);
  if (!base) return { reason: "Set origin/HEAD before launching a worktree." };
  const remote = {
    ...options,
    cwd,
    timeout: 30_000,
    // Nobody is there to type a password.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  };
  const { stdout } = await execute(
    "git",
    ["ls-remote", "--symref", "origin", "HEAD"],
    remote,
  );
  const current = stdout.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1];
  if (!current) throw Error("GitHub named no default branch");
  if ("origin/" + current !== base)
    return {
      reason: `The default branch is ${current} on GitHub, but origin/HEAD is ${base} on this Mac. Run git remote set-head origin --auto in the project.`,
    };
  await execute(
    "git",
    [
      "fetch",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "origin",
      `+refs/heads/${current}:refs/remotes/${base}`,
    ],
    { ...remote, timeout: 120_000 },
  );
  return { base };
}

export const contains = (cwd: string, branch: string, commit: string) =>
  git(cwd, "merge-base", "--is-ancestor", commit, branch).then(
    () => true,
    () => false,
  );

export const hasBranch = async (cwd: string, branch: string) =>
  !!(await git(cwd, "for-each-ref", "refs/heads/" + branch));

// The latest commit of the default branch, or null without one. `latest` is false
// when Git could not ask origin for it.
export async function startCommit(
  cwd: string,
): Promise<ComparisonStart | null> {
  const base = await defaultBranch(cwd);
  if (!base) return null;
  const branch = base.slice("origin/".length);
  const ref = "refs/remotes/origin/" + branch;
  const latest = await execute(
    "git",
    [
      ...["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin"],
      `+refs/heads/${branch}:${ref}`,
    ],
    {
      ...options,
      cwd,
      timeout: 60_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    },
  ).then(
    () => true,
    () => false,
  );
  const commit = await git(
    cwd,
    "rev-parse",
    "--verify",
    ref + "^{commit}",
  ).catch(() => null);
  return commit ? { commit, latest } : null;
}

export const uncommitted = (cwd: string) =>
  git(
    expandHome(cwd),
    "--no-optional-locks",
    "status",
    "--porcelain",
    "--untracked-files=normal",
  );

export const cleanCheckout = async (cwd: string) =>
  (await uncommitted(cwd).catch(() => null)) === "";
