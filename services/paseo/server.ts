import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { expandHome } from "../../server/config.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import { type QuotaWindow } from "../../shared/schema/quotas.ts";
import {
  provider as knownProvider,
  type Provider,
} from "../../shared/schema/tools.ts";
import { taskServices, tasksOf } from "../index.ts";
import { removeTimeout } from "../../server/git.ts";
import { byKey } from "../../server/sources/cache.ts";
import { Refusal } from "../../server/refusal.ts";
import { type Adapter } from "../../server/sources/roles.ts";
import {
  askedLast,
  canReadAtRest,
  firstRequests,
  openTimeline,
  turnCompleted,
} from "./timeline.ts";
import {
  NotStarted,
  createTimeout,
  execute,
  notInstalled,
  options,
  real,
  type Inventory,
  type LaunchInput,
  type Orchestrator,
  type SourceRef,
  type FoundRecord,
} from "../../server/orchestrators/index.ts";

export async function paseo(args: string[]): Promise<unknown> {
  // Paseo treats an inherited caller as the parent even with an explicit workspace.
  const env = { ...process.env };
  delete env.PASEO_AGENT_ID;
  delete env.PASEO_AGENT_CWD;
  delete env.PASEO_WORKSPACE_ID;
  const creates =
    args[0] === "run" || (args[0] === "workspace" && args[1] === "create");
  const removes = args[0] === "worktree" && args[1] === "archive";
  const { stdout } = await execute("paseo", args, {
    ...options,
    env,
    timeout: removes
      ? removeTimeout
      : creates
        ? createTimeout
        : options.timeout,
  });
  const response: unknown = stdout.trim() ? JSON.parse(stdout) : {};
  if (
    response &&
    typeof response === "object" &&
    "error" in response &&
    response.error
  )
    throw Error();
  return response;
}

const row = z.object({
  id: z.string(),
  name: z.string().nullable(),
  provider: z.string(),
  status: z.string(),
  updatedAt: z.string(),
  cwd: z.string(),
  workspaceId: z.string().nullish(),
  waitingOn: z.number().optional(),
  archivedAt: z.string().nullish(),
  background: z.boolean().optional(),
  backgroundWork: z.object({ count: z.number() }).nullish(),
  labels: z
    .object({ ducky: z.string().optional(), factory: z.string().optional() })
    // Those of the task services.
    .catchall(z.unknown())
    .nullish(),
});

const daemon = z.object({
  serverId: z.string().min(1),
  home: z.string().optional(),
});

const attention = z.object({
  id: z.string(),
  requiresAttention: z.boolean(),
  attentionReason: z.enum(["finished", "permission", "error"]).nullish(),
  archivedAt: z.nullish(z.string()),
});

// The CLI list omits the daemon's read state. Never consult another host's records.
async function localAttention(
  home: string | undefined,
  id: string,
  cwd: string,
) {
  if (process.env.PASEO_HOST || !home || !/^[\w-]+$/.test(id)) return;
  const folder = cwd.replace(/^\/+/, "").replaceAll("/", "-");
  if (!folder || folder === "." || folder === "..") return;
  try {
    const data = await readFile(
      join(home, "agents", folder, id + ".json"),
      "utf8",
    );
    const state = attention.parse(JSON.parse(data));
    if (state.id === id && !state.archivedAt)
      return state.requiresAttention ? state.attentionReason : "read";
  } catch {
    // Older daemons may not store a local attention record.
  }
}

function statusOf(
  agent: z.infer<typeof row>,
  reason: Awaited<ReturnType<typeof localAttention>>,
): Agent["status"] {
  if (agent.status === "waiting" || reason === "permission") return "waiting";
  // Paseo counts background work and awaited agents here, not questions for the user.
  if (agent.waitingOn || agent.backgroundWork?.count) return "running";
  switch (agent.status) {
    case "running":
    case "initializing":
      return "running";
    case "failed":
    case "error":
      return "failed";
    default:
      if (reason === "error") return "failed";
      if (reason === "finished") return "done";
      return ["done", "closed", "completed"].includes(agent.status)
        ? "done"
        : "idle";
  }
}

const permission = z.object({
  id: z.string().min(1),
  agentId: z.string(),
  name: z.string(),
});

// The tool of Claude Code that asks the user, with what Paseo keeps of its call.
const asksUser = "AskUserQuestion";

const askedCall = z.object({
  type: z.literal("tool_call"),
  name: z.literal(asksUser),
  status: z.literal("running"),
  detail: z.object({
    input: z.object({
      questions: z
        .array(
          z.object({
            question: z.string().min(1),
            options: z
              .array(
                z.object({
                  label: z.string(),
                  description: z.string().optional(),
                }),
              )
              .optional(),
          }),
        )
        .min(1),
    }),
  }),
});

// Codex asks with these, and Paseo does not say what each answer is for.
const otherAsks = ["request_user_input", "request_user_input_async"];

const resting = ["idle", "done", "completed", "closed", "error", "failed"];

const working = (agent: z.infer<typeof row>) =>
  !!agent.waitingOn ||
  !!agent.backgroundWork?.count ||
  !resting.includes(agent.status);

const projectList = z.array(
  z.object({
    projectId: z.string().min(1),
    name: z.string(),
    path: z.string(),
    kind: z.string(),
  }),
);

const workspaceList = z.array(
  z.object({
    workspaceId: z.string(),
    name: z.string(),
    project: z.string().nullish(),
    cwd: z.string().min(1),
  }),
);

const providerList = z.array(
  z.object({
    provider: z.string(),
    label: z.string(),
    status: z.string(),
    enabled: z.string(),
  }),
);

const conversation = z.object({
  items: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
      messageId: z.string().optional(),
    }),
  ),
});

// The reports of the other providers can have any shape.
const usageList = z.array(z.looseObject({ sourceId: z.string() }));

const usageReport = z.object({
  id: z.string().min(1),
  sourceId: knownProvider,
  fetchedAt: z.string(),
  // When Paseo last got the numbers that it shows.
  successfulAt: z.string().nullish(),
  report: z.object({
    windows: z
      .array(
        z.object({
          id: z.string(),
          usedPct: z.number().nullish(),
          resetsAt: z.string().nullish(),
        }),
      )
      .nullish(),
  }),
});

// By their ID. The other ones are about one model, or something that Ducky does not know.
const windowKinds = new Map<string, QuotaWindow["kind"]>([
  ["five_hour", "session"],
  ["weekly", "week"],
  ["extra_usage_monthly", "month"],
  ["individual_limit", "month"],
]);

// The first line of a diagnostic names the tool that a provider is based on.
const baseNames = new Map<string, Provider>([
  ["Claude Code", "claude"],
  ["Codex", "codex"],
]);

// Paseo gives it to an agent that another one started.
const parentLabel = "paseo.parent-agent-id";

const conversationAt = z.object({
  provider: z.string(),
  sessionId: z.string().min(1),
});

// What Paseo saves about an agent. Nothing else of it is read.
const savedAgent = z.object({
  id: z.string(),
  labels: z.object({ [parentLabel]: z.string().optional() }).nullish(),
  persistence: conversationAt.nullish(),
  // Before the owner changed its provider.
  previousSessions: z.array(conversationAt).nullish(),
});

type SavedAgent = z.infer<typeof savedAgent>;

// What each file says, until it changes.
type SavedFiles = Map<
  string,
  { stamp: string; agent: Promise<SavedAgent | undefined> }
>;

// The agents of this Mac, also those that were archived. `unread` has the IDs of those
// whose file does not say what it should.
async function savedAgents(home: string, known: SavedFiles) {
  const root = join(home, "agents");
  const files = await readdir(root, { recursive: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const paths = files
    .filter((file) => basename(file).endsWith(".json"))
    .map((file) => join(root, file));
  const unread: string[] = [];
  async function read(path: string) {
    const text = await readFile(path, "utf8");
    try {
      return savedAgent.parse(JSON.parse(text));
    } catch {
      // One of another version says nothing about the others.
    }
  }
  const agents = await Promise.all(
    paths.map(async (path) => {
      try {
        const found = await stat(path);
        const stamp = `${found.mtimeMs} ${found.size} ${found.ino}`;
        if (known.get(path)?.stamp !== stamp)
          known.set(path, { stamp, agent: read(path) });
        const agent = await known.get(path)!.agent;
        if (agent) return agent;
      } catch (error) {
        // It can work the next time.
        known.delete(path);
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      }
      // Paseo names each file by its agent.
      unread.push(basename(path, ".json"));
    }),
  );
  const listed = new Set(paths);
  for (const path of known.keys()) if (!listed.has(path)) known.delete(path);
  return { agents: agents.filter((agent) => !!agent), unread };
}

export function createPaseo(
  run: typeof paseo = paseo,
  // Where Paseo keeps its data.
  home = process.env.PASEO_HOME || join(homedir(), ".paseo"),
): Orchestrator {
  // Null for a provider based on another tool.
  const bases = new Map<string, Provider | null>();
  // The folder of the settings of each provider. Only Claude Code says it.
  const homes = new Map<string, string | undefined>();

  // The organization of the account of each provider. Only Claude Code says it.
  const organizations = new Map<string, string | undefined>();

  async function diagnose(id: string, label?: string) {
    const { diagnostic } = z
      .object({ provider: z.literal(id), diagnostic: z.string().min(1) })
      .parse(await run(["provider", "diagnostic", id, "--json"]));
    const [name, detail = ""] = diagnostic.split("\n");
    const base = baseNames.get(name) ?? null;
    // Paseo puts the label there when it could not run the diagnostic.
    if (!base && name === (label ?? name) && /^ *Error:/.test(detail))
      throw Error();
    bases.set(id, base);
    homes.set(id, /"configDirectory":\s*"([^"\\]+)"/.exec(diagnostic)?.[1]);
    organizations.set(id, /"orgId":\s*"([^"]+)"/.exec(diagnostic)?.[1]);
    return {
      base,
      signedOut: /"loggedIn":\s*false/.test(diagnostic),
      unread: undefined,
    };
  }

  // An old agent can name a provider that is gone. Do not ask at every refresh.
  const lookUp = byKey(
    (id) =>
      diagnose(id).then(
        ({ base }) => base,
        () => null,
      ),
    60,
  );
  async function baseOf(id: string) {
    const known = knownProvider.safeParse(id).data ?? bases.get(id);
    return known === undefined ? lookUp(id) : known;
  }

  // The providers that Ducky can use, once it knows who is signed in there. A diagnostic
  // opens a login shell, which can leave a process behind. So this asks again only when
  // Paseo reports about other accounts, or after a day. Each launch asks too.
  const signedIn = byKey(
    async (_reports) => {
      const rows = providerList
        .parse(await run(["provider", "ls", "--json"]))
        .filter(
          ({ enabled, provider, status }) =>
            enabled === "Enabled" &&
            !["unavailable", "error"].includes(status) &&
            bases.get(provider) !== null,
        );
      const answers = await Promise.all(
        rows.map(
          ({ provider, label }) =>
            // Codex says nothing about its account.
            provider === "codex" ||
            diagnose(provider, label).then(
              () => true,
              () => false,
            ),
        ),
      );
      return {
        ids: rows.map((row) => row.provider),
        // One that did not answer can have the account of any report.
        unread: answers.includes(false),
      };
    },
    ({ unread }) => (unread ? 3600 : 86_400),
  );

  async function quotas() {
    const reports = usageList
      .parse(await run(["usage", "--json"]))
      .filter((r) => knownProvider.safeParse(r.sourceId).success)
      .map((r) => usageReport.parse(r));
    if (!reports.length) return [];
    const { ids, unread } = await signedIn(
      reports
        .map((r) => r.id)
        .sort()
        .join(" "),
    );
    const about = (provider: Provider) =>
      reports.filter((r) => r.sourceId === provider);
    const found = ids.map((id) => ({
      ...{ id, organization: organizations.get(id) },
      base: knownProvider.safeParse(id).data ?? bases.get(id),
    }));
    return found.flatMap(({ base, id, organization }) => {
      if (!base) return [];
      const [report, ...others] =
        base === "claude"
          ? // Its ID is `claude:<account>.<organization>`.
            about(base).filter(
              (r) => organization && r.id.endsWith("." + organization),
            )
          : // Codex does not say its account, so this is only sure when there is one login.
            !unread && found.every((f) => f.base !== base || f.id === base)
            ? about(base)
            : [];
      if (!report || others.length) return [];
      const windows = (report.report.windows ?? []).flatMap((w) => {
        const kind = windowKinds.get(w.id);
        return kind && typeof w.usedPct === "number"
          ? {
              ...{ kind, used: Math.max(0, w.usedPct) },
              resetsAt: w.resetsAt
                ? new Date(w.resetsAt).toISOString()
                : undefined,
            }
          : [];
      });
      const at = new Date(report.successfulAt ?? report.fetchedAt);
      return windows.length
        ? [{ provider: base, account: id, at: at.toISOString(), windows }]
        : [];
    });
  }

  // Each diagnostic can leave a process behind, so one that answered is never asked
  // again, and one that failed only after an hour.
  const asked = byKey(
    (id) =>
      diagnose(id).then(
        () => true,
        () => false,
      ),
    (answered) => (answered ? Infinity : 3600),
  );
  // Where a provider keeps its conversations. Undefined when nobody knows it.
  async function placeOf(id: string) {
    // It says nothing about its folder.
    if (id === "codex") return { provider: id, home: undefined } as const;
    // Something else can have asked it.
    if (!homes.has(id)) await asked(id);
    const provider = bases.get(id);
    return provider ? { provider, home: homes.get(id) } : undefined;
  }

  const savedFiles: SavedFiles = new Map();
  async function records(agentIds: string[]): Promise<FoundRecord[]> {
    // Another host keeps its records.
    if (process.env.PASEO_HOST) return [];
    const { agents, unread } = await savedAgents(home, savedFiles);
    const wanted = new Set(agentIds);
    // A set also gives what is added to it meanwhile.
    for (const id of wanted)
      for (const agent of agents)
        if (agent.labels?.[parentLabel] === id) wanted.add(agent.id);
    // An agent has several conversations when its provider changed.
    const found = agents
      .filter((agent) => wanted.has(agent.id))
      .flatMap(({ id, labels, persistence, previousSessions }) =>
        [
          ...(previousSessions ?? []),
          ...(persistence ? [persistence] : []),
        ].map(({ provider, sessionId }) => ({
          ...{ agentId: id, parentId: labels?.[parentLabel] },
          ...{ account: provider, sessions: [sessionId] },
        })),
      );
    const places = new Map(
      await Promise.all(
        [...new Set(found.map((f) => f.account))].map(
          async (id) => [id, await placeOf(id)] as const,
        ),
      ),
    );
    return [
      ...found.map(({ account, agentId, parentId, sessions }): FoundRecord => {
        const place = places.get(account);
        return place
          ? { ...{ agentId, parentId, sessions }, ...place }
          : { agentId, parentId, unread: true };
      }),
      // Nobody knows which agent started one of these.
      ...unread.map((agentId) => ({ agentId, unread: true as const })),
    ];
  }

  // Another daemon's paths must never merge with local checkouts.
  const onHost = (path: string) =>
    process.env.PASEO_HOST
      ? process.env.PASEO_HOST + ":" + expandHome(path)
      : expandHome(path);
  const workspaces = async () =>
    workspaceList.parse(
      await run(["workspace", "ls", "--background", "--json"]),
    );

  async function createWorktree(
    source: SourceRef,
    base: string,
    branch: string,
    title?: string,
  ) {
    const output = await run([
      "workspace",
      "create",
      "--json",
      "--isolation",
      "worktree",
      "--mode",
      "branch-off",
      "--base",
      base,
      "--new-branch",
      branch,
      "--project",
      source.handle,
      "--path",
      source.root,
      ...(title ? ["--title", title] : []),
      "--no-background",
    ]).catch((error: { killed?: boolean }) => {
      // Without an answer in time, Paseo may still create it.
      if (error.killed) throw error;
      // The agent needs a second command, so it cannot have started.
      throw new NotStarted(
        "Paseo could not create the worktree, so Ducky started nothing. Check Paseo before retrying.",
      );
    });
    const result = z
      .object({
        workspaceId: z.string().min(1),
        project: z.literal(source.name),
        isolation: z.literal("worktree"),
        background: z.literal(false),
        name: z.string(),
        cwd: z.string().min(1).optional(),
      })
      .parse(output);
    const cwd =
      result.cwd ??
      (await workspaces()).find((w) => w.workspaceId === result.workspaceId)
        ?.cwd;
    if (!cwd) throw Error();
    return {
      handle: result.workspaceId,
      id: await real(onHost(cwd)),
      name: result.name,
    };
  }

  async function launchIn(workspace: string, request: LaunchInput) {
    const { taskId } = request;
    const label = taskId && tasksOf(taskId).agentLabel;
    const result = await run([
      "run",
      "--json",
      "--no-wait",
      "--provider",
      request.account,
      ...(request.model ? ["--model", request.model] : []),
      ...(request.reasoning ? ["--thinking", request.reasoning] : []),
      "--workspace",
      workspace,
      "--label",
      "ducky=" + request.requestId,
      // For the others, the ducky label already links the launch to its task.
      ...(label ? ["--label", label + "=" + taskId] : []),
      "--title",
      request.name,
      "--",
      request.prompt,
    ]);
    const parsed = z
      .object({
        agentId: z.string().optional(),
        id: z.string().optional(),
        workspaceId: z.literal(workspace).nullish(),
      })
      .parse(result);
    return {
      agentId: z
        .string()
        .min(1)
        .parse(parsed.agentId ?? parsed.id),
      account: request.account,
    };
  }

  async function inventory(): Promise<Inventory> {
    const [projects, listed, info, list] = await Promise.all([
      run(["project", "ls", "--json"]).then((v) => projectList.parse(v)),
      workspaces(),
      run(["daemon", "status", "--json"])
        .then((v) => daemon.parse(v))
        .catch(() => undefined),
      run(["ls", "--global", "--background", "--json"]),
    ]);
    // The CLI reports a project name on workspace rows. Duplicate names cannot identify an owner.
    const owned = listed.flatMap((w) => {
      const owners = projects.filter((p) => p.name === w.project);
      return owners.length === 1
        ? [{ ...w, root: onHost(owners[0].path) }]
        : [];
    });
    const ambiguous = listed.filter(
      (w) => projects.filter((p) => p.name === w.project).length > 1,
    );
    const live = z
      .array(row)
      .parse(list)
      .filter((a) => !a.archivedAt);
    const rows = live.filter((a) =>
      owned.some((w) => w.workspaceId === a.workspaceId),
    );
    const accounts = new Map(
      await Promise.all(
        [...new Set(rows.map((a) => a.provider.split("/")[0]))].map(
          async (id) => [id, await baseOf(id)] as const,
        ),
      ),
    );
    return {
      projects: projects.map((p) => ({
        root: onHost(p.path),
        name: p.name,
        handle: p.projectId,
        git: p.kind === "git",
      })),
      workspaces: owned.map((w) => ({
        path: onHost(w.cwd),
        root: w.root,
        name: w.name,
        handle: w.workspaceId,
      })),
      agents: await Promise.all(
        rows.map(async (agent) => {
          const { id, updatedAt, cwd } = agent;
          // "claude-personal/opus" is Claude Code with that account.
          const [account, ...model] = agent.provider.split("/");
          const base = accounts.get(account);
          const title = agent.name || "Untitled agent";
          const reason = await localAttention(info?.home, id, expandHome(cwd));
          const status = statusOf(agent, reason);
          const taskId = taskServices()
            .map(({ agentLabel, isId }) => {
              const id = agentLabel && agent.labels?.[agentLabel];
              return typeof id === "string" && isId(id) ? id : undefined;
            })
            .find((id) => id);
          // One that failed takes a message too. Its status keeps it from a new task.
          const atRest = !agent.background && resting.includes(agent.status);
          const crowded = live.some(
            (other) => other.cwd === cwd && other.id !== id && working(other),
          );
          return {
            id,
            title,
            parsableTitle:
              title.length === 60 ? title.replace(/\d+$/, "") : title,
            provider: [base ?? account, ...model].join("/"),
            account: base ? account : undefined,
            updatedAt,
            cwd,
            path: onHost(
              owned.find((w) => w.workspaceId === agent.workspaceId)!.cwd,
            ),
            status,
            unread:
              status === "failed"
                ? reason === "read"
                  ? false
                  : undefined
                : status === "done" && reason === "finished",
            url: info
              ? `paseo://h/${encodeURIComponent(info.serverId)}/agent/${encodeURIComponent(id)}`
              : undefined,
            launchId: agent.labels?.ducky ?? agent.labels?.factory,
            taskId,
            reusable: atRest && !crowded,
            ...(atRest && crowded && { crowded }),
          };
        }),
      ),
      ambiguous: ambiguous.map((w) => onHost(w.cwd)),
      busy: live
        .filter(working)
        .flatMap((a) =>
          [
            onHost(a.cwd),
            ...listed
              .filter((w) => w.workspaceId === a.workspaceId)
              .map((w) => onHost(w.cwd)),
          ].map((path) => ({ path, agentId: a.id })),
        ),
    };
  }

  return {
    id: "paseo",
    inventory: () =>
      inventory().catch((error) => {
        if (notInstalled(error)) return null;
        throw error;
      }),
    async accounts(provider) {
      const rows = providerList
        .parse(await run(["provider", "ls", "--json"]))
        .filter(
          (row) =>
            row.enabled === "Enabled" &&
            (row.provider === provider ||
              !knownProvider.safeParse(row.provider).success),
        );
      const found = await Promise.all(
        rows.map(async (row) => ({
          row,
          ...(await diagnose(row.provider, row.label).catch(() => ({
            // It may be an account of this provider, unless Ducky knows better.
            base: bases.has(row.provider) ? bases.get(row.provider) : provider,
            signedOut: false,
            unread: true,
          }))),
        })),
      );
      const accounts = found
        .filter(({ base }) => base === provider)
        .map(({ row, signedOut, unread }) => ({
          id: row.provider,
          name: row.label,
          usable:
            !unread &&
            !signedOut &&
            !["unavailable", "error"].includes(row.status),
          unread,
        }));
      if (accounts.length && accounts.every((a) => a.unread)) throw Error();
      return accounts;
    },
    async models(provider, account = provider) {
      return launchModels.parse(
        await run(["provider", "models", account, "--json"]),
      );
    },
    records: (agentIds) => records(agentIds),
    quotas: () =>
      quotas().catch((error) => {
        if (notInstalled(error)) return [];
        throw error;
      }),
    ...(!process.env.PASEO_HOST && {
      // Older daemons may have no local record of the conversations.
      firstRequests(agentIds: string[]) {
        const db = openTimeline();
        try {
          return firstRequests(db, agentIds);
        } finally {
          db.close();
        }
      },
      async addProject(root: string) {
        z.object({ projectId: z.string().min(1) }).parse(
          await run(["project", "create", root, "--json"]),
        );
      },
    }),
    async openCheckout(source) {
      const result = z
        .object({ isolation: z.literal("local"), name: z.string() })
        .parse(
          await run([
            ...["workspace", "create", "--json", "--isolation", "local"],
            ...["--project", source.handle, "--path", source.root],
            ...["--title", source.name, "--no-background"],
          ]),
        );
      return { id: source.root, name: result.name };
    },
    async createWorkspace(source, base, branch, title) {
      const { id, name } = await createWorktree(source, base, branch, title);
      return { id, name };
    },
    async launch(source, base, branch, request) {
      const workspace = await createWorktree(source, base, branch);
      return {
        ...(await launchIn(workspace.handle, request)),
        workspaceId: workspace.id,
      };
    },
    launchIn,
    namesAtStart: true,
    async rename(agentId, name) {
      z.object({ agentId: z.literal(agentId), name: z.literal(name) }).parse(
        await run([
          ...["agent", "update", "--json", "--name=" + name],
          ...["--", agentId],
        ]),
      );
    },
    async send(agent, prompt) {
      const result = await run([
        "send",
        "--json",
        "--no-wait",
        "--behavior",
        "queue",
        "--",
        agent.id,
        prompt,
      ]);
      z.object({
        agentId: z.literal(agent.id),
        status: z.enum(["sent", "queued", "delivered"]),
      }).parse(result);
      return { account: agent.account };
    },
    async completed(agentId) {
      if (process.env.PASEO_HOST)
        throw Error("Another host keeps this conversation");
      const db = openTimeline();
      try {
        return turnCompleted(db, agentId);
      } finally {
        db.close();
      }
    },
    async asker(agentId) {
      if (process.env.PASEO_HOST)
        throw Error("Another host keeps this conversation");
      const db = openTimeline();
      try {
        return { text: askedLast(db, agentId), sure: true };
      } finally {
        db.close();
      }
    },
    async asking(agentId) {
      const waiting = z
        .array(permission)
        .parse(await run(["permit", "ls", "--json"]))
        .filter((p) => p.agentId === agentId);
      if (!waiting.length) throw Error("Nothing waits any more");
      const isQuestion = ({ name }: (typeof waiting)[number]) =>
        name === asksUser || otherAsks.includes(name);
      // The owner looks at a permission, and then at all of it.
      if (!waiting.every(isQuestion)) return;
      const [{ id, name }] = waiting;
      if (waiting.length > 1 || name !== asksUser) return "unreadable";
      const { items } = z
        .object({ items: z.array(z.unknown()) })
        .parse(await run(["logs", agentId, "--filter", "tools", "--json"]));
      const calls = items.flatMap(
        (item) => askedCall.safeParse(item).data ?? [],
      );
      if (calls.length !== 1) return "unreadable";
      const { questions } = calls[0].detail.input;
      const texts = questions.map((q) => q.question);
      // Each answer goes back under its question.
      if (new Set(texts).size !== texts.length) return "unreadable";
      return {
        ...{ id, questions: texts },
        text: questions
          .map(({ question, options = [] }, i) =>
            [
              `${i + 1}. ${question}`,
              ...options.map(
                ({ description, label }) =>
                  `- ${label}${description ? ": " + description : ""}`,
              ),
            ].join("\n"),
          )
          .join("\n\n"),
      };
    },
    async reply(agentId, id, answers) {
      const input = JSON.stringify({ answers });
      const done = await run([
        ...["permit", "allow", agentId, id, "--json", "--input", input],
      ]);
      z.array(
        z.object({ requestId: z.literal(id), result: z.literal("allowed") }),
      )
        .min(1)
        .parse(done);
    },
    async answer(agentId) {
      if (process.env.PASEO_HOST)
        throw new Refusal(
          409,
          "This agent is on another host, so Ducky cannot read its answer. Open it in Paseo.",
        );
      const db = openTimeline();
      try {
        if (!canReadAtRest(db, agentId))
          throw new Refusal(
            409,
            "Paseo would have to start this agent to read its answer, so Ducky did not ask. Open it in Paseo.",
          );
      } finally {
        db.close();
      }
      const { items } = conversation.parse(
        await run(["logs", agentId, "--filter", "text", "--json"]),
      );
      const written = items.filter((i) => i.type === "assistant_message");
      const last = written.findLast((i) => i.text?.trim());
      if (!last?.messageId) return { text: last?.text, whole: true };
      // Paseo can cut one message anywhere, even in a word, into several items.
      const parts = written.filter((i) => i.messageId === last.messageId);
      return { text: parts.map((i) => i.text ?? "").join(""), whole: true };
    },
    async worktrees(root) {
      // Another host's paths say nothing about this Mac.
      if (process.env.PASEO_HOST) return [];
      const rows = await run(["worktree", "ls", "--cwd", root, "--json"]).catch(
        (error) => {
          if (notInstalled(error)) return [];
          throw error;
        },
      );
      return z
        .array(z.object({ cwd: z.string().min(1) }))
        .parse(rows)
        .map((w) => expandHome(w.cwd));
    },
    async removeWorktree(path) {
      await run(["worktree", "archive", path, "--json"]);
    },
    async stop(agent) {
      await run(["stop", "--json", agent.id]);
    },
  };
}

export default { agents: () => createPaseo() } satisfies Adapter;
