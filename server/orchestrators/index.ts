import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import {
  orchestratorId,
  type Account,
  type Agent,
  type LaunchModel,
  type OrchestratorId,
  type Provider,
  type SourceProject,
} from "../../shared/schema.ts";
import { taskReferences } from "../../shared/tasks.ts";
import { expandHome, repository } from "../config.ts";

export const execute = promisify(execFile);

export const options = {
  cwd: repository,
  timeout: 15000,
  maxBuffer: 8 * 1024 * 1024,
};

export const createTimeout = 120_000;

export interface Inventory {
  // `handle` is the tool's own id and never reaches the browser.
  projects: { root: string; name: string; handle: string; git: boolean }[];
  workspaces: { path: string; root: string; name: string; handle?: string }[];
  agents: InventoryAgent[];
  // Folders where an agent works that is not in `agents`, for lack of a workspace.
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
export class NotStarted extends Error {}

export interface Orchestrator {
  id: OrchestratorId;
  // null when the CLI is not installed; throws when installed but not answering.
  inventory(): Promise<Inventory | null>;
  accounts(provider: Provider): Promise<Account[]>;
  models(provider: Provider, account?: string): Promise<LaunchModel[]>;
  createWorkspace(
    source: SourceRef,
    base: string,
    branch: string,
    title: string,
  ): Promise<{ id: string; name: string }>;
  // `account` is absent from the answers when the tool may have used another one.
  launch(
    source: SourceRef,
    base: string,
    branch: string,
    request: LaunchInput,
  ): Promise<{ agentId: string; workspaceId: string; account?: string }>;
  // `ready` throws when the agent became busy. A tool that waits calls it again.
  send(
    agent: Agent,
    prompt: string,
    ready: () => Promise<void>,
  ): Promise<{ account?: string }>;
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

export async function discover(
  orchestrators: Orchestrator[],
  enabled: () => Set<string>,
  adopt?: (
    projects: Map<string, string>,
    workspaces: Map<string, string>,
  ) => void,
) {
  const errors: OrchestratorId[] = [];
  const ordered = [...orchestrators].sort(
    (a, b) =>
      orchestratorId.options.indexOf(a.id) -
      orchestratorId.options.indexOf(b.id),
  );
  const answers = await Promise.all(
    ordered.map(async (tool) => {
      try {
        const inventory = await tool.inventory();
        if (!inventory) return [];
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
      } catch {
        errors.push(tool.id);
        return [];
      }
    }),
  ).then((v) => v.flat());
  // Older databases hold Paseo ids. Rewrite them before reading the selection.
  for (const answer of answers)
    if (answer.tool.id === "paseo")
      adopt?.(
        new Map(answer.projects.map((p) => [p.handle, p.root])),
        new Map(
          answer.workspaces.flatMap((w) =>
            w.handle ? [[w.handle, w.path] as const] : [],
          ),
        ),
      );
  const active = enabled();
  const projects = new Map<
    string,
    { name: string; git: boolean; handles: Handles }
  >();
  const workspaces = new Map<string, { root: string; name: string }>();
  for (const answer of answers) {
    for (const { root, name, handle, git } of answer.projects) {
      const project = projects.get(root) ?? { name, git, handles: {} };
      project.handles[answer.tool.id] ??= { handle, name };
      projects.set(root, project);
    }
    for (const { path, root, name } of answer.workspaces)
      if (!workspaces.has(path)) workspaces.set(path, { root, name });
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
      return { project, handles };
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
  return {
    sources,
    agents: agents.map((a) => ({ ...a, reusable: a.reusable && !busy(a) })),
    errors,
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

async function branches(cwd: string) {
  const { stdout } = await execute(
    "git",
    ["worktree", "list", "--porcelain", "-z"],
    { ...options, cwd },
  );
  const refs = new Map<string, string>();
  let path = "";
  for (const field of stdout.split("\0")) {
    if (field.startsWith("worktree ")) {
      path = field.slice("worktree ".length);
      refs.set(path, "");
    }
    if (field.startsWith("branch refs/heads/"))
      refs.set(path, field.slice("branch refs/heads/".length));
  }
  return refs;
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
  const [refs, ...checkouts] = await Promise.all([
    branches(projectId ?? repository).catch(() => new Map<string, string>()),
    ...sources.map(({ project }) =>
      branches(project.id).catch(() => new Map<string, string>()),
    ),
  ]);
  const worktrees = new Set(checkouts.flatMap((refs) => [...refs.keys()]));
  const paths = await Promise.all(rows.map((a) => real(expandHome(a.cwd))));
  return rows.map(({ sourceId: _, parsableTitle, reusable, ...agent }, i) => {
    const path = paths[i];
    const local = refs.has(path);
    const pr = local && parsableTitle.match(/\bPR\s*#(\d+)\b/i);
    const ids = local ? taskReferences(parsableTitle) : [];
    return {
      ...agent,
      reusable: reusable && worktrees.has(path),
      branch: refs.get(path) || undefined,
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

export async function cleanCheckout(agent: Agent) {
  if (!agent.cwd) return false;
  return (
    (await git(
      expandHome(agent.cwd),
      "--no-optional-locks",
      "status",
      "--porcelain",
      "--untracked-files=normal",
    ).catch(() => null)) === ""
  );
}
