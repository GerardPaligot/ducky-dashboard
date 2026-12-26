import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, sep } from "node:path";
import { promisify } from "node:util";
import { type Account } from "../../shared/schema/accounts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type AgentAnswer } from "../../shared/schema/answers.ts";
import { type LaunchModel } from "../../shared/schema/launch.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { taskReferences } from "../../shared/tasks.ts";
import { type Address } from "../../shared/unavailable.ts";
import { expandHome, repository } from "../config.ts";
import { Refusal } from "../refusal.ts";
import { type Late } from "../sources/cache.ts";
import { explain, type FailureLog } from "../sources/problems.ts";
import { type Tools } from "../storage/tools.ts";
import { createMemory, remember, type Memory } from "./memory.ts";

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
  // The workspaces of projects that have the same name, so their owner is not known.
  ambiguous?: string[];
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
  // No tool knows it. `server/chats.ts` adds it.
  | "chat"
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
  // Registers a main checkout, given as a real path. The tool can do it and still
  // reject, so read its list after a failure. Absent when it runs on another host.
  addProject?(root: string): Promise<void>;
  // Two projects with the same name hide the workspaces of both.
  uniqueNames?: boolean;
  // Opens the main checkout as a workspace. Each call opens another one. Absent when
  // the tool always lists it.
  openCheckout?(source: SourceRef): Promise<{ id: string; name: string }>;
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
  // Shows a file of the workspace with this handle, on this Mac. Its path is relative.
  openFile?(workspace: string, file: string): Promise<void>;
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

export interface Origin {
  address: Address;
  // The exit code of Git, for the log.
  code: number;
  // Its Git folder, which its worktrees share.
  folder: string;
}

// The inventory with real paths.
async function withRealPaths(inventory: Inventory): Promise<Inventory> {
  const [projects, workspaces, agents, ambiguous, busy] = await Promise.all([
    Promise.all(
      inventory.projects.map(async (p) => ({ ...p, root: await real(p.root) })),
    ),
    Promise.all(
      inventory.workspaces.map(async (w) => ({
        ...w,
        path: await real(w.path),
        root: await real(w.root),
      })),
    ),
    Promise.all(
      inventory.agents.map(async (a) => ({ ...a, path: await real(a.path) })),
    ),
    Promise.all((inventory.ambiguous ?? []).map(real)),
    Promise.all(inventory.busy.map(real)),
  ]);
  return { ...inventory, projects, workspaces, agents, ambiguous, busy };
}

const gitFolder = (cwd: string) =>
  git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");

export async function readOrigin(root: string): Promise<Origin> {
  const [{ remote, code }, folder] = await Promise.all([
    git(root, "remote", "get-url", "origin").then(
      (remote) => ({ remote, code: 0 }),
      (error) => {
        // Git has this code for a checkout without an origin, and also when it could not
        // read its settings for a moment.
        if (error.code === 2) return { remote: "", code: 2 };
        throw error;
      },
    ),
    gitFolder(root),
  ]);
  const repository = remote.match(
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
  )?.[1];
  return {
    address: repository
      ? { kind: "github", repository }
      : { kind: remote ? "other" : "none" },
    code,
    folder,
  };
}

export const repositoryIn = (origin?: Origin) =>
  origin?.address.kind === "github" ? origin.address.repository : undefined;

const notFound = () => Object.assign(Error("Not found"), { code: "ENOENT" });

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
          if (!inventory && good) throw notFound();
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

// With `saved`, what Git did not answer is replaced with what it said last. That is
// only for reading: an action needs a fresh answer.
export async function discover(
  orchestrators: Orchestrator[],
  enabled: () => Set<string>,
  {
    adopt,
    memory = createMemory(),
    saved,
    tools,
  }: {
    adopt?: (
      projects: Map<string, string>,
      workspaces: Map<string, string>,
    ) => void;
    memory?: Memory;
    // The repository that a project was linked with.
    saved?: (root: string) => string | undefined;
    tools?: Pick<Tools, "use" | "used">;
  } = {},
) {
  // The tools that did not answer.
  const errors: OrchestratorId[] = [];
  const reasons: Partial<Record<OrchestratorId, string>> = {};
  // These gave an older answer. It is shown, but nothing may be decided from it.
  const older: OrchestratorId[] = [];
  // What the tools in `errors` knew, and when.
  const known = new Map<OrchestratorId, { roots: Set<string>; at: number }>();
  // The command was not found. An app that is being updated can cause it too, so one
  // that ever answered is also in `errors`. Any other is not installed.
  const absent: OrchestratorId[] = [];
  const ordered = [...orchestrators].sort(
    (a, b) =>
      orchestratorId.options.indexOf(a.id) -
      orchestratorId.options.indexOf(b.id),
  );
  const answers = await Promise.all(
    ordered.map(async (tool) => {
      let readAt: number | undefined;
      const fail = (error: unknown, at?: number) => {
        readAt = at;
        errors.push(tool.id);
        reasons[tool.id] = explain(orchestratorNames[tool.id], error, {
          readAt,
        });
        if (notInstalled(error)) absent.push(tool.id);
      };
      try {
        const found = await tool.inventory(fail);
        if (!found) {
          if (tools?.used(tool.id)) fail(notFound());
          else absent.push(tool.id);
          return [];
        }
        const inventory = await withRealPaths(found);
        if (inventory.older) older.push(tool.id);
        else tools?.use(tool.id);
        if (readAt !== undefined)
          known.set(tool.id, {
            roots: new Set(inventory.projects.map((p) => p.root)),
            at: readAt,
          });
        // After one failure, the page still trusts the last answer.
        return [{ tool, ...inventory, old: readAt !== undefined }];
      } catch (error) {
        fail(error);
        return [];
      }
    }),
  ).then((v) => v.flat());
  // Older databases hold Paseo ids. Rewrite them before reading the selection.
  for (const answer of answers)
    if (answer.tool.id === "paseo" && !answer.older)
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
  // Only a tool that answered gives a handle, because a handle is for an action.
  for (const answer of answers) {
    for (const { root, name, handle, git } of answer.projects) {
      const project = projects.get(root) ?? { name, git, handles: {} };
      if (!answer.old) project.handles[answer.tool.id] ??= { handle, name };
      projects.set(root, project);
    }
    for (const { path, root, name, handle } of answer.workspaces) {
      const workspace = workspaces.get(path) ?? { root, name, handles: {} };
      if (!answer.old) workspace.handles[answer.tool.id] ??= handle;
      workspaces.set(path, workspace);
    }
  }
  // The last answer when `read` fails, if the caller accepts it.
  const recall = async <K, T>(
    known: Parameters<typeof remember<K, T>>[0],
    key: K,
    read: () => Promise<T>,
  ) =>
    remember(known, key, read).then(
      (value) => ({ value, failed: false }),
      () => ({
        value: saved ? known.get(key)?.value : undefined,
        failed: true,
      }),
    );
  // A page shows one moment, so its refresh asks Git each question once. An action can
  // hold its catalog while it waits, so it always asks again.
  const once = <T>(read: (root: string) => Promise<T>) => {
    if (!saved) return read;
    const asked = new Map<string, Promise<T>>();
    return (root: string) => {
      const answer = asked.get(root) ?? read(root);
      asked.set(root, answer);
      return answer;
    };
  };
  const reads = {
    worktrees: once(worktrees),
    defaultBranch: once(defaultBranch),
    originState: once(originState),
  };
  memory.followed ??= await gitFolder(repository).catch(() => undefined);
  const sources = await Promise.all(
    [...projects].map(async ([id, { name, git: isGit, handles }]) => {
      const enabled = active.has(id);
      const local = enabled && isGit && isAbsolute(id);
      const { value: origin, failed: unread } = local
        ? await recall(memory.origins, id, () => readOrigin(id))
        : { value: undefined, failed: false };
      const matches = [...workspaces].filter(([, w]) => w.root === id);
      const project: SourceProject = {
        id,
        name,
        orchestrators: answers
          .map((a) => a.tool.id)
          .filter((tool) => handles[tool]),
        repository: unread
          ? (saved?.(id) ?? repositoryIn(origin))
          : repositoryIn(origin),
        workspaceCount: matches.length,
        workspaces: enabled
          ? matches.map(([id, { name }]) => ({ id, name }))
          : [],
        canStart: !!memory.followed && origin?.folder === memory.followed,
      };
      return {
        ...{ project, enabled, handles, git: isGit },
        // Git could not read its origin.
        unread,
        // What Git says now.
        origin: unread ? undefined : origin,
      };
    }),
  );
  const unread = new Set(
    sources.filter((s) => s.unread).map((s) => s.project.id),
  );
  const agents = answers.flatMap(({ tool, agents, old }) =>
    agents.flatMap(({ path, ...agent }) => {
      const workspace = workspaces.get(path);
      if (!workspace || !active.has(workspace.root)) return [];
      return [
        {
          ...agent,
          reusable: agent.reusable && !old && !unread.has(workspace.root),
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
  // Agents of projects that are not in Ducky count too, and a Paseo agent can work
  // outside its workspace.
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
    known,
    absent,
    ambiguous: new Set(answers.flatMap((a) => a.ambiguous ?? [])),
    // Git could not tell which checkout Ducky follows.
    unfollowed: !memory.followed,
    memory,
    // What Git answers now, or its failure.
    git: reads,
    // Its last answer replaces a missing one.
    worktrees: async (root: string) =>
      (await recall(memory.worktrees, root, () => reads.worktrees(root))).value,
    // Null without a default branch, and undefined when Git did not answer.
    defaultBranch: async (root: string) =>
      (await recall(memory.branches, root, () => reads.defaultBranch(root)))
        .value,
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

export type Worktrees = Map<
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
  const list = async (root: string): Promise<Worktrees> =>
    (await catalog.worktrees(root)) ?? new Map();
  const [followed, checkouts] = await Promise.all([
    projectId ? undefined : list(repository),
    Promise.all(
      sources.map(async ({ project }) => {
        const [refs, base] = await Promise.all([
          list(project.id),
          catalog.defaultBranch(project.id),
        ]);
        return { refs, base, repository: project.repository };
      }),
    ),
  ]);
  const refs = followed ?? checkouts[0].refs;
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
        branch &&
        checkout?.base !== undefined &&
        checkout.base !== "origin/" + branch
          ? checkout.repository
          : undefined,
      taskId: agent.taskId ?? (ids.length === 1 ? ids[0] : undefined),
      prNumber: pr ? Number(pr[1]) : undefined,
      prVia: pr ? "title" : undefined,
    };
  });
}

// Null when origin/HEAD is not set. Rejects when Git does not answer.
export async function defaultBranch(cwd: string) {
  const base = await git(
    cwd,
    ...["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
  ).catch((error) => {
    // Git has this code for a name that does not exist.
    if (error.code === 1) return "";
    throw new NotStarted(
      "Git could not read the default branch of the project, so Ducky started nothing. Try again.",
      true,
    );
  });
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

// The default branch, or null without one. Gets its latest commit first, if origin
// answers.
export async function startBranch(cwd: string): Promise<string | null> {
  const base = await defaultBranch(cwd);
  if (!base) return null;
  const branch = base.slice("origin/".length);
  const ref = "refs/remotes/origin/" + branch;
  await execute(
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
  ).catch(() => {});
  return git(cwd, "rev-parse", "--verify", ref + "^{commit}").then(
    () => branch,
    () => null,
  );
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
