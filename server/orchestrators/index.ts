import { codeName, firstTool } from "../../services/index.ts";
import { repositoryAt } from "../../shared/links.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, isAbsolute, sep } from "node:path";
import { promisify } from "node:util";
import { type Account } from "../../shared/schema/accounts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type AgentAnswer } from "../../shared/schema/answers.ts";
import { type LaunchModel } from "../../shared/schema/launch.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { type Quota } from "../../shared/schema/quotas.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { taskReferences } from "../../shared/tasks.ts";
import { type Address } from "../../shared/unavailable.ts";
import { expandHome, repository } from "../config.ts";
import { type Git, type Worktrees } from "../git.ts";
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
  busy: Busy[];
}

// A folder where an agent works. Without an ID, the tool cannot tell which one.
type Busy = { path: string; agentId?: string };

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
  // No tool knows these. `server/chats.ts` and `server/talks.ts` add them.
  | "chat"
  | "talk"
> & {
  path: string;
  cwd: string;
  reusable: boolean;
  // Only the work of another agent in its folder keeps it from being reusable.
  crowded?: true;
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
  // The name of the agent.
  name: string;
  // The name of the workspace, for a tool that asks for one.
  workspaceTitle?: string;
  prompt: string;
}

// Where the provider of an agent keeps what it did. A tool has its own ID for an agent.
export interface AgentRecord {
  agentId: string;
  provider: Provider;
  // The IDs of its conversation at the provider. One that was resumed can have several.
  sessions: string[];
  // The folder of the settings of the provider, when it is not the usual one.
  home?: string;
}

// A tool can know an agent and not where one of its conversations is. It is then not gone,
// and what was read of it is not complete.
export type FoundRecord = (AgentRecord | { agentId: string; unread: true }) & {
  // The agent that started it in this tool.
  parentId?: string;
};

// Thrown while no agent has received anything, so the request may be sent again.
// `temporary` when the same request can work later without a change.
export class NotStarted extends Refusal {
  readonly temporary: boolean;
  constructor(message = "", temporary = false) {
    super(409, message);
    this.temporary = temporary;
  }
}

// A question that an agent asked inside its turn, where it waits for the answer.
export type Asking = {
  // The tool takes an answer for this one only, and only once.
  id: string;
  questions: string[];
  // What the agent wrote, with the choices.
  text: string;
};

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
  // Rejects unless the tool confirms the name.
  rename(agentId: string, name: string): Promise<void>;
  // The start already gives the agent its name.
  namesAtStart?: true;
  // The first `requestStart` characters of the request that began each of these agents.
  // Throws when nothing keeps them. Absent when the title says enough.
  firstRequests?(agentIds: string[]): Map<string, string>;
  // Whether the last turn of an agent at rest ended by itself, not by a stop.
  // Rejects when the tool cannot tell.
  completed(agentId: string): Promise<boolean>;
  // The last message that the agent wrote to the owner. It leaves the agent as it
  // is, and rejects when only a start of the agent could give the message.
  answer(agentId: string): Promise<Omit<AgentAnswer, "working">>;
  // The message that began the last turn of the agent. Without a text, no message did, or the
  // tool shows something that nobody can judge. Rejects when it cannot be read. `sure` when a message in the middle of a turn cannot be taken for it.
  asker?(agentId: string): Promise<{ text?: string; sure?: true }>;
  // What a waiting agent asks inside its turn. Undefined for a permission, and "unreadable"
  // for a question that Ducky cannot answer. Absent when the tool cannot tell them apart.
  asking?(agentId: string): Promise<Asking | "unreadable" | undefined>;
  // Answers that question, with one text for each part of it.
  reply?(
    agentId: string,
    id: string,
    answers: Record<string, string>,
  ): Promise<void>;
  // The worktrees of this checkout that the tool removes itself, without the main
  // one. Empty when the CLI is not installed.
  worktrees(root: string): Promise<string[]>;
  // Never forces. The tool can answer that it did it and still leave the folder.
  removeWorktree(path: string): Promise<void>;
  // Of these agents, and of those that they started in this tool. One that is missing in
  // the answer is gone. Rejects when the tool cannot tell.
  records?(agentIds: string[]): Promise<FoundRecord[]>;
  // What the accounts used of their subscriptions. An account is missing when the tool
  // does not know it. Rejects when the tool does not answer.
  quotas?(): Promise<Omit<Quota, "orchestrator">[]>;
  stop?(agent: Agent): Promise<void>;
  open?(agent: Agent): Promise<void>;
  // Shows a file of the workspace with this handle, on this Mac. Its path is relative.
  openFile?(workspace: string, file: string): Promise<void>;
}

// One character more than what is read, so that a request that was cut shows it.
export const requestStart = 1025;

// Node reports the same code when the folder the command runs in is missing.
export const notInstalled = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT" && existsSync(options.cwd);

// Remote paths carry a host prefix, so they are not absolute and stay unchanged.
export const real = async (path: string) =>
  isAbsolute(path) ? realpath(path).catch(() => path) : path;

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
    Promise.all(
      inventory.busy.map(async (b) => ({ ...b, path: await real(b.path) })),
    ),
  ]);
  return { ...inventory, projects, workspaces, agents, ambiguous, busy };
}

export async function readOrigin(git: Git, root: string): Promise<Origin> {
  const [{ remote, code }, folder] = await Promise.all([
    git.originUrl(root).then(
      (remote) => ({ remote, code: 0 }),
      (error) => {
        // Git has this code for a checkout without an origin, and also when it could not
        // read its settings for a moment.
        if (error.code === 2) return { remote: "", code: 2 };
        throw error;
      },
    ),
    git.sharedFolder(root),
  ]);
  const repository = repositoryAt(remote);
  return {
    address: repository
      ? { kind: "known", repository }
      : { kind: remote ? "other" : "none" },
    code,
    folder,
  };
}

export const repositoryIn = (origin?: Origin) =>
  origin?.address.kind === "known" ? origin.address.repository : undefined;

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
  git: Git,
  orchestrators: Orchestrator[],
  enabled: () => Set<string>,
  {
    adopt,
    memory = createMemory(),
    saved,
    tools,
    without = { code: new Set(), agents: new Set() },
  }: {
    adopt?: (
      projects: Map<string, string>,
      workspaces: Map<string, string>,
    ) => void;
    memory?: Memory;
    // The repository that a project was linked with.
    saved?: (root: string) => string | undefined;
    tools?: Pick<Tools, "use" | "used">;
    // The folders whose projects have no code service, and those that have a project
    // without an agent tool.
    without?: Record<"agents" | "code", Set<string>>;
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
  // Older databases hold the IDs of the first tool. Rewrite them before reading the
  // selection.
  for (const answer of answers)
    if (answer.tool.id === firstTool() && !answer.older)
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
  // No tool has to know the folder of a project that starts no agent.
  for (const root of without.agents) {
    if (!projects.has(root))
      projects.set(root, { name: basename(root), git: true, handles: {} });
    if (!workspaces.has(root))
      workspaces.set(root, { root, name: basename(root), handles: {} });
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
    worktrees: once((root) => git.worktrees(root)),
    defaultBranch: once((root) => defaultBranch(git, root)),
    originState: once((root) =>
      without.code.has(root) ? stateHere(git, root) : originState(git, root),
    ),
  };
  memory.followed ??= await git.sharedFolder(repository).catch(() => undefined);
  const sources = await Promise.all(
    [...projects].map(async ([id, { name, git: isGit, handles }]) => {
      const enabled = active.has(id);
      const local = enabled && isGit && isAbsolute(id);
      const { value: origin, failed: unread } = local
        ? await recall(memory.origins, id, () => readOrigin(git, id))
        : { value: undefined, failed: false };
      const matches = [...workspaces].filter(([, w]) => w.root === id);
      const project: SourceProject = {
        id,
        name,
        orchestrators: answers
          .map((a) => a.tool.id)
          .filter((tool) => handles[tool]),
        // Nothing may ask the code service that the origin names.
        repository: without.code.has(id)
          ? undefined
          : unread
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
        // Its work stays on this Mac.
        alone: without.code.has(id),
      };
    }),
  );
  const unread = new Set(
    sources.filter((s) => s.unread).map((s) => s.project.id),
  );
  const agents = answers.flatMap(({ tool, agents, old }) =>
    agents.flatMap(({ path, crowded, ...agent }) => {
      const workspace = workspaces.get(path);
      if (!workspace || !active.has(workspace.root)) return [];
      const isKnown = !old && !unread.has(workspace.root);
      return [
        {
          ...agent,
          reusable: agent.reusable && isKnown,
          ...(crowded && isKnown && { crowded }),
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
  const unplaced = new Set(answers.flatMap((a) => a.busy.map((b) => b.path)));
  const busy = (agent: (typeof agents)[number]) =>
    unplaced.has(agent.workspace.id) ||
    agents.some(
      (other) =>
        other !== agent &&
        other.workspace.id === agent.workspace.id &&
        ["running", "waiting"].includes(other.status),
    );
  // Agents of projects that are not in Ducky count too, and an agent can work
  // outside its workspace.
  const working: Busy[] = await Promise.all(
    answers.flatMap(({ agents, busy }) => [
      ...busy,
      ...agents
        .filter((a) => ["running", "waiting"].includes(a.status))
        .flatMap((a) =>
          [
            a.path,
            ...(isAbsolute(a.path) ? [real(expandHome(a.cwd))] : []),
          ].map(async (path) => ({ path: await path, agentId: a.id })),
        ),
    ]),
  );
  return {
    sources,
    workspaces,
    working,
    agents: agents.map((a) =>
      a.reusable && busy(a)
        ? { ...a, reusable: false, crowded: true as const }
        : a,
    ),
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

// What the tools of the projects answer now. An action that must see every agent, because
// it starts, sends, merges or removes something, also asks the tools that no project uses.
export type Directory = (tools?: "every") => Promise<Catalog>;

export type Source = Catalog["sources"][number];

export const sourceRef = (
  source: Source,
  tool: OrchestratorId,
): SourceRef | undefined => {
  const known = source.handles[tool];
  return known && { root: source.project.id, ...known };
};

// Changes when Git fetches or pushes a branch of origin.
const originState = async (git: Git, cwd: string) =>
  createHash("sha1")
    .update(await git.originBranches(cwd))
    .digest("base64");

// The same for a folder without a code service: the commits of its default branch.
const stateHere = async (git: Git, cwd: string) =>
  (await branchHere(git, cwd))?.commits.join(" ") ?? "";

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
  return rows.map((row, i) => {
    const { sourceId: _, crowded: __, parsableTitle, reusable, ...agent } = row;
    const path = paths[i];
    const local = refs.has(path);
    // An agent can work outside its workspace, so only its folder counts.
    const checkout = checkouts.find((c) => c.refs.has(path));
    // The conversation of a task only reads there, so it is on no branch.
    const branch =
      (!row.talk && (refs.get(path) ?? checkout?.refs.get(path))?.branch) ||
      undefined;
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
        (checkout.base === null || branchOf(checkout.base) !== branch)
          ? checkout.repository
          : undefined,
      taskId: agent.taskId ?? (ids.length === 1 ? ids[0] : undefined),
      prNumber: pr ? Number(pr[1]) : undefined,
      prVia: pr ? "title" : undefined,
    };
  });
}

const remote = "origin/";

// The name of a default branch, such as "main" for "origin/main".
export const branchOf = (base: string) =>
  base.startsWith(remote) ? base.slice(remote.length) : base;

// Where Git keeps a default branch. One without "origin/" is only on this Mac.
export const refOf = (base: string) =>
  (base.startsWith(remote) ? "refs/remotes/" : "refs/heads/") + base;

const originHead = "refs/remotes/origin/HEAD";

// The same branch on this Mac and on origin.
const bothOf = (branch: string) => [refOf(branch), refOf(remote + branch)];

// The default branch that Ducky saw in a folder, for the Git of `withLocalDefaults`.
type Seeing = Git & {
  seenDefault?: (cwd: string) => Promise<string | undefined>;
};

// The default branch of a folder without a code service, on this Mac and on its origin.
// Undefined when it has no commit. Rejects when Git does not answer. Most folders need one
// question, because each refresh of a page asks it.
export async function branchHere(git: Seeing, cwd: string) {
  const seen = await git.seenDefault?.(cwd);
  const names = [...new Set([...(seen ? [seen] : []), "main", "master"])];
  let found = await git.refs(cwd, [originHead, ...names.flatMap(bothOf)]);
  const { to } = found.get(originHead) ?? {};
  const branch = to
    ? to.slice(refOf(remote).length)
    : (names.find((name) => found.has(refOf(name))) ??
      (await git.localDefault(cwd)));
  if (!branch) return;
  if (!names.includes(branch)) found = await git.refs(cwd, bothOf(branch));
  const refs = bothOf(branch).filter((ref) => found.has(ref));
  const commits = refs.map((ref) => found.get(ref)!.commit);
  return refs.length ? { branch, refs, commits } : undefined;
}

// The last commit that two of them have in common. Undefined for an origin that began with
// another commit than the folder.
const commonOf = (git: Git, cwd: string, ref: string, commit: string) =>
  git.mergeBase(cwd, ref, commit).catch((error) => {
    if (error?.code === 1) return undefined;
    throw error;
  });

// The same as one name for a new worktree. The owner merges on this Mac, so its branch can
// have more than the one of origin.
async function baseHere(git: Git, cwd: string) {
  const { branch = "", refs = [] } = (await branchHere(git, cwd)) ?? {};
  const [here, there] = refs;
  if (!here) return null;
  const isLocal = there
    ? (await git.contains(cwd, here, there)) ||
      !(await commonOf(git, cwd, here, there))
    : here === refOf(branch);
  return isLocal ? branch : remote + branch;
}

// Git for Ducky, where a folder without a code service has the default branch above. Every
// other question is about the commits, and its answer is the same.
export function withLocalDefaults(
  given: Git,
  isLocal: (root: string) => boolean,
  // The default branch that Ducky saw in this folder, when its code became "none".
  knownIn: (root: string) => string | undefined = () => undefined,
): Git {
  // The branch of the main checkout can change for a moment, so what Ducky saw is first.
  async function seenDefault(cwd: string) {
    const seen = knownIn(cwd);
    if (seen || isLocal(cwd)) return seen;
    const all = [...(await given.worktrees(cwd))];
    return knownIn(all.find(([, tree]) => tree.main)?.[0] ?? "");
  }
  const git: Seeing = Object.assign(Object.create(given) as Git, {
    seenDefault,
    async localDefault(cwd: string) {
      const seen = await seenDefault(cwd);
      const isThere = seen && (await given.refs(cwd, [refOf(seen)])).size > 0;
      return isThere ? seen : given.localDefault(cwd);
    },
  });
  return Object.assign(Object.create(git) as Git, {
    async defaultBranch(cwd: string) {
      if (isLocal(cwd)) return baseHere(git, cwd);
      const set = await git.defaultBranch(cwd);
      if (set || !knownIn(cwd)) return set;
      // A first push to a new code service does not set origin/HEAD.
      const { branch = "", refs = [] } = (await branchHere(git, cwd)) ?? {};
      if (!branch) return null;
      return refs.includes(refOf(remote + branch)) ? remote + branch : branch;
    },
  });
}

// Where the work of a commit starts there. Each of the two branches can be behind the other,
// so the later start counts. `beyond` is false once one of them has the commit.
export async function forkHere(git: Git, cwd: string, commit: string) {
  const { branch, refs } = (await branchHere(git, cwd)) ?? { refs: [] };
  if (!branch) return;
  let start = "";
  let beyond = true;
  for (const ref of refs) {
    const found = await commonOf(git, cwd, ref, commit);
    if (!found) continue;
    if (!start || (await git.contains(cwd, found, start))) start = found;
    if (await git.contains(cwd, ref, commit)) beyond = false;
  }
  return start ? { start, base: branch, beyond } : undefined;
}

// How many commits are not in the default branch. The one of this Mac and the one of origin
// both count, and nothing else is a proof. Rejects when there is none.
export async function countHere(git: Git, cwd: string, commit: string) {
  const { commits = [] } = (await branchHere(git, cwd)) ?? {};
  return countBeyondAll(git, cwd, commit, commits);
}

// The same for the commits of these two, so its answer never changes.
export async function countBeyondAll(
  git: Git,
  cwd: string,
  commit: string,
  known: string[],
) {
  if (!known.length) throw Error("no default branch");
  const counts = known.map((one) => git.countBeyond(cwd, commit, one));
  return Math.min(...(await Promise.all(counts)));
}

// Brings the branch of origin up to date, if there is one and it answers.
async function refreshHere(git: Git, cwd: string) {
  const { branch } = (await branchHere(git, cwd)) ?? {};
  if (branch) await git.refreshBranch(cwd, branch).catch(() => {});
}

// Null when origin/HEAD is not set. Rejects when Git does not answer.
export const defaultBranch = (git: Git, cwd: string) =>
  git.defaultBranch(cwd).catch(() => {
    throw new NotStarted(
      "Git could not read the default branch of the project, so Ducky started nothing. Try again.",
      true,
    );
  });

export const noDefaultBranch = (linksCode = true) =>
  linksCode
    ? "Set origin/HEAD before launching a worktree."
    : "Make the first commit in this folder before you start an agent.";

// Brings the default branch up to date with the code service, so that a new worktree has
// the latest merge. Rejects when the code service does not answer.
export async function fetchDefault(
  git: Git,
  cwd: string,
  // Without a code service, nothing has to answer.
  linksCode = true,
): Promise<{ base: string } | { reason: string }> {
  if (!linksCode) await refreshHere(git, cwd);
  const base = await defaultBranch(git, cwd);
  if (!base) return { reason: noDefaultBranch(linksCode) };
  if (!linksCode) return { base };
  const current = await git.remoteDefault(cwd);
  if (!current) throw Error(codeName() + " named no default branch");
  if ("origin/" + current !== base)
    return {
      reason: `The default branch is ${current} on ${codeName()}, but origin/HEAD is ${base} on this Mac. Run git remote set-head origin --auto in the project.`,
    };
  await git.fetchBranch(cwd, current);
  return { base };
}

// The default branch, or null without one. Gets its latest commit first, if origin
// answers.
export async function startBranch(
  git: Git,
  cwd: string,
  linksCode = true,
): Promise<string | null> {
  if (!linksCode) {
    await refreshHere(git, cwd);
    const base = await defaultBranch(git, cwd);
    return base && branchOf(base);
  }
  const base = await defaultBranch(git, cwd);
  if (!base) return null;
  const branch = base.slice("origin/".length);
  await git.refreshBranch(cwd, branch).catch(() => {});
  return git.commitAt(cwd, "refs/remotes/" + base).then(
    () => branch,
    () => null,
  );
}

export const cleanCheckout = async (git: Git, cwd: string) =>
  (await git.uncommitted(expandHome(cwd)).catch(() => null)) === "";
