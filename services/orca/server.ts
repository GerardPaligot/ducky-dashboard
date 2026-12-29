import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import { type Quota } from "../../shared/schema/quotas.ts";
import {
  provider as knownProvider,
  providerNames,
  type Provider,
} from "../../shared/schema/tools.ts";
import { removeTimeout } from "../../server/git.ts";
import { Refusal } from "../../server/refusal.ts";
import { type Adapter } from "../../server/sources/roles.ts";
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

export async function orca(args: string[]): Promise<unknown> {
  // Orca's variables identify the calling chat. Ducky must never act as it.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("ORCA_") ||
        key === "ORCA_CLI_COMMAND" ||
        key === "ORCA_USER_DATA_PATH",
    ),
  );
  const creates =
    (args[0] === "worktree" && args[1] === "create") ||
    (args[0] === "agent" && args[1] === "launch");
  const removes = args[0] === "worktree" && args[1] === "rm";
  const { stdout } = await execute(
    process.env.ORCA_CLI_COMMAND || "orca",
    [
      ...args,
      // Orca refuses this option here, because accounts are always local.
      ...(args[0] === "account" ? [] : ["--environment", "local"]),
      "--json",
    ],
    {
      ...options,
      env,
      timeout: removes
        ? removeTimeout
        : creates
          ? createTimeout
          : options.timeout,
      // Every workspace row carries each agent's last message.
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return z
    .object({ ok: z.literal(true), result: z.unknown() })
    .parse(JSON.parse(stdout)).result;
}

const agentRow = z.object({
  paneKey: z.string().min(1),
  orcaSessionId: z.string().min(1).nullish(),
  state: z.string(),
  agentType: z.string(),
  conversationName: z.string().nullish(),
  displayName: z.string().nullish(),
  taskTitle: z.string().nullish(),
  updatedAt: z.number(),
  interrupted: z.boolean().nullish(),
  mainAgent: z.object({ outcome: z.string().nullish() }).nullish(),
  activity: z.object({ unread: z.boolean().optional() }).nullish(),
});

const worktreeList = z.object({
  truncated: z.literal(false),
  worktrees: z.array(
    z.object({
      hostId: z.string(),
      workspaceKind: z.string(),
      isArchived: z.boolean().optional(),
      isMainWorktree: z.boolean().optional(),
      repoId: z.string().min(1),
      repo: z.string(),
      path: z.string().min(1),
      branch: z.string().nullish(),
      displayName: z.string().nullish(),
      agents: z.array(agentRow).optional(),
    }),
  ),
});

const sessionList = z.object({
  truncated: z.literal(false),
  agents: z.array(
    z.object({ orcaSessionId: z.string().nullish(), kind: z.string() }),
  ),
});

const conversation = z.object({
  kind: z.string(),
  // Something is missing: older entries, or a part of one.
  limited: z.boolean(),
  entries: z.array(
    z.object({
      kind: z.string(),
      role: z.string().optional(),
      text: z.string().optional(),
      shortened: z.boolean().optional(),
    }),
  ),
});

// Orca answered that it cannot give this conversation. Its command then fails, with
// the reason in its output.
const unreadable = z.object({
  error: z.object({
    code: z.enum(["agent_unknown", "agent_no_transcript", "agent_invalid_id"]),
  }),
});

function cannotRead(error: unknown) {
  try {
    const { stdout } = z.object({ stdout: z.string() }).parse(error);
    return unreadable.safeParse(JSON.parse(stdout)).success;
  } catch {
    return false;
  }
}

const created = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  displayName: z.string().nullish(),
});

const accountState = z.object({
  accounts: z.array(
    z.object({
      id: z.string().min(1),
      email: z.string(),
      displayName: z.string().nullish(),
      organizationName: z.string().nullish(),
      workspaceLabel: z.string().nullish(),
      needsSignIn: z.boolean().optional(),
    }),
  ),
  activeAccountId: z.string().nullable(),
  // Claude Code.
  systemDefaultEmail: z.string().nullish(),
  systemDefaultNeedsSignIn: z.string().optional(),
  // Codex.
  systemDefault: z
    .object({ authKind: z.string(), email: z.string().nullish() })
    .optional(),
});

// Times are in milliseconds.
const limitWindow = z
  .object({ usedPercent: z.number(), resetsAt: z.number().nullish() })
  .nullish();

const limitReading = z
  .object({
    ...{ session: limitWindow, weekly: limitWindow, monthly: limitWindow },
    updatedAt: z.number(),
    usageMetadata: z
      .object({
        // The account that the numbers are about. Its ID is null for the own sign-in of the
        // provider.
        readingAccount: z
          .object({ accountId: z.string().min(1).nullable() })
          .nullish(),
      })
      .nullish(),
  })
  .nullish();

const otherReadings = z.array(z.object({ rateLimits: limitReading })).nullish();

const rateLimits = z.object({
  rateLimits: z.object({
    ...{ claude: limitReading, codex: limitReading },
    // The accounts that Orca does not use now. Their numbers are often older.
    ...{ inactiveClaudeAccounts: otherReadings },
    ...{ inactiveCodexAccounts: otherReadings },
  }),
});

function quotaOf(
  provider: Provider,
  reading: z.infer<typeof limitReading>,
): Omit<Quota, "orchestrator">[] {
  const account = reading?.usageMetadata?.readingAccount;
  if (!reading || !account) return [];
  const { session, weekly, monthly, updatedAt } = reading;
  const windows = (
    [
      ["session", session],
      ["week", weekly],
      ["month", monthly],
    ] as const
  ).flatMap(([kind, window]) =>
    window
      ? {
          kind,
          used: Math.max(0, window.usedPercent),
          resetsAt: window.resetsAt
            ? new Date(window.resetsAt).toISOString()
            : undefined,
        }
      : [],
  );
  if (!windows.length) return [];
  return [
    {
      ...{ provider, account: account.accountId ?? system },
      at: new Date(updatedAt).toISOString(),
      windows,
    },
  ];
}

// The provider's own sign-in, outside the accounts that Orca manages.
const system = "system";

const named = (name: string | null | undefined, email: string) =>
  name && name !== email ? `${name} (${email})` : email;

function describeAccounts(state: z.infer<typeof accountState>) {
  const active = state.activeAccountId ?? system;
  const managed = state.accounts.map((a) => ({
    id: a.id,
    name: named(a.displayName, a.email),
    usable: !a.needsSignIn,
    owner: a.organizationName || a.workspaceLabel || a.id.slice(0, 8),
  }));
  // One email can hold several subscriptions.
  const accounts = managed.map(({ owner, ...a }) => ({
    ...a,
    name:
      managed.filter((b) => b.name === a.name).length > 1
        ? `${a.name} · ${owner}`
        : a.name,
  }));
  const codex = state.systemDefault;
  const email = codex ? codex.email : state.systemDefaultEmail;
  const signedIn = codex
    ? codex.authKind !== "none"
    : active === system
      ? !state.systemDefaultNeedsSignIn
      : !!email;
  // Nobody can choose a sign-in that does not exist, unless Orca uses it now.
  if (signedIn || active === system)
    accounts.unshift({
      id: system,
      name: email ? `System default (${email})` : "System default",
      usable: signedIn,
    });
  return { active, accounts };
}

const launched = z.object({
  worktreeId: z.string(),
  outcome: z.object({
    kind: z.literal("structured"),
    sessionId: z.string().min(1),
  }),
});

const agentOptions = (request: LaunchInput) => [
  "--surface",
  "chat",
  ...(request.model ? ["--model", request.model] : []),
  ...(request.reasoning ? ["--effort", request.reasoning] : []),
  "--prompt",
  request.prompt,
];

function statusOf(agent: z.infer<typeof agentRow>): Agent["status"] {
  if (agent.state === "blocked" || agent.state === "waiting") return "waiting";
  if (agent.state === "done")
    // The owner stopped it, which can also look like a failure.
    return agent.mainAgent?.outcome === "failure" && !agent.interrupted
      ? "failed"
      : "done";
  // An unknown state must never look safe to reuse.
  return "running";
}

// How long an unanswered launch may still read the active account.
const settleTime = 5 * 60_000;

// Orca has no labels, so the branch Ducky named carries the launch id.
// Launches made before the rename use "factory".
const launchBranch =
  /^(?:refs\/heads\/)?(?:ducky|factory)\/(?:global-)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:-\d+)?$/;

const recordRow = z.object({
  agentId: z.string(),
  provider: knownProvider,
  home: z.string().min(1).nullable(),
  sessions: z
    .string()
    .transform((json): unknown => JSON.parse(json))
    .pipe(z.array(z.string().nullable())),
});

// Orca's own list of its conversations, which has no public format. It is only read, and
// only these parts of it, because others have what the owner wrote.
function readRecords(folder: string, agentIds: string[]): FoundRecord[] {
  const path = join(folder, "agent-session-domain.db");
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT session_id AS agentId, record_json ->> '$.provider' AS provider,
          record_json ->> '$.accountHome.path' AS home,
          (SELECT json_group_array(coalesce(
              link.value ->> '$.handle.sessionId', link.value ->> '$.handle.nativeId',
              link.value ->> '$.handle.threadId'))
            FROM json_each(record_json, '$.providerHandleChain') AS link) AS sessions
        FROM agent_session_records
        WHERE session_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(agentIds))
      .map((row) => {
        const { data } = recordRow.safeParse(row);
        const sessions = [
          ...new Set(data?.sessions.filter((id) => id !== null)),
        ];
        return data && sessions.length
          ? { ...data, home: data.home ?? undefined, sessions }
          : { agentId: String(row.agentId), unread: true };
      });
  } finally {
    db.close();
  }
}

export function createOrca(
  run: typeof orca = orca,
  // Where Orca keeps its data.
  folder = process.env.ORCA_USER_DATA_PATH ||
    join(homedir(), "Library/Application Support/orca"),
): Orchestrator {
  const readAccounts = async (provider: Provider) =>
    describeAccounts(
      accountState.parse(await run(["account", "list", "--agent", provider])),
    );

  // Orca has one active account per provider and no option for a single launch.
  // Each launch has to finish before the next one may change it.
  const turns = new Map<Provider, Promise<unknown>>();
  // Orca can go on with a launch after its command failed or timed out.
  const unsettled = new Map<Provider, number>();
  function withAccount<T extends object>(
    provider: Provider,
    account: string,
    start: () => Promise<T>,
  ): Promise<T & { account?: string }> {
    const name = providerNames[provider];
    const turn = (turns.get(provider) ?? Promise.resolve()).then(async () => {
      const before = await readAccounts(provider).catch(() => {
        throw new NotStarted(
          `Ducky could not read the ${name} accounts in Orca, so it started nothing.`,
          true,
        );
      });
      if (!before.accounts.some((a) => a.id === account && a.usable))
        throw new NotStarted(
          `This ${name} account was removed or signed out in Orca. Ducky started nothing.`,
        );
      if (before.active !== account) {
        if (Date.now() < (unsettled.get(provider) ?? 0))
          throw new NotStarted(
            `An earlier ${name} agent may still be starting on another account in Orca, so Ducky started nothing. Try again in a few minutes.`,
            true,
          );
        const active = await run([
          "account",
          "select",
          "--agent",
          provider,
          "--account",
          account,
        ])
          .then(() => readAccounts(provider))
          .then((now) => now.active)
          .catch(() => undefined);
        if (active !== account)
          throw new NotStarted(
            `Orca did not confirm the ${name} account, so Ducky started nothing.`,
            true,
          );
      }
      const result = await start().catch((error) => {
        if (!(error instanceof NotStarted))
          unsettled.set(provider, Date.now() + settleTime);
        throw error;
      });
      const after = await readAccounts(provider).catch(() => undefined);
      return {
        ...result,
        account: after?.active === account ? account : undefined,
      };
    });
    turns.set(
      provider,
      turn.catch(() => {}),
    );
    return turn;
  }

  const listWorktrees = async () =>
    worktreeList.parse(await run(["worktree", "ps", "--limit", "10000"]));
  const usable = (w: z.infer<typeof worktreeList>["worktrees"][number]) =>
    w.hostId === "local" && !w.isArchived && w.workspaceKind === "git";

  async function inventory(): Promise<Inventory> {
    const [worktrees, sessions] = await Promise.all([
      listWorktrees(),
      run(["agent", "list"]).then((v) => sessionList.parse(v)),
    ]);
    const chats = new Set(
      sessions.agents.flatMap((a) =>
        a.kind === "chat" && a.orcaSessionId ? [a.orcaSessionId] : [],
      ),
    );
    const rows = worktrees.worktrees.filter(
      (w) => usable(w) && existsSync(w.path),
    );
    const roots = new Map(
      rows.filter((w) => w.isMainWorktree).map((w) => [w.repoId, w]),
    );
    const owned = rows.flatMap((w) => {
      const main = roots.get(w.repoId);
      return main ? [{ ...w, root: main.path }] : [];
    });
    const unplaced = worktrees.worktrees.filter(
      (w) => w.hostId === "local" && !(rows.includes(w) && roots.has(w.repoId)),
    );
    return {
      projects: [...roots.values()].map((w) => ({
        root: w.path,
        name: w.repo,
        handle: w.repoId,
        git: true,
      })),
      workspaces: owned.map((w) => ({
        path: w.path,
        root: w.root,
        name: w.displayName || basename(w.path),
        handle: w.path,
      })),
      agents: owned.flatMap((w) =>
        (w.agents ?? []).map((agent) => {
          const id = agent.orcaSessionId ?? agent.paneKey;
          const title =
            agent.conversationName ||
            agent.displayName ||
            agent.taskTitle ||
            "Untitled agent";
          const status = statusOf(agent);
          return {
            id,
            title,
            parsableTitle: title.endsWith("…")
              ? title.slice(0, -1).replace(/\d+$/, "")
              : title,
            provider: agent.agentType,
            updatedAt: new Date(agent.updatedAt).toISOString(),
            cwd: w.path,
            path: w.path,
            status,
            unread:
              status === "done" || status === "failed"
                ? agent.activity?.unread
                : false,
            launchId: w.branch?.match(launchBranch)?.[1],
            reusable:
              !!agent.orcaSessionId &&
              chats.has(agent.orcaSessionId) &&
              agent.state === "done",
          };
        }),
      ),
      busy: unplaced.flatMap((w) =>
        w.agents?.some((a) => ["running", "waiting"].includes(statusOf(a)))
          ? [{ path: w.path }]
          : [],
      ),
    };
  }

  // Orca returns 100 entries at most.
  const read = async (agentId: string) =>
    conversation.parse(
      await run([
        ...["agent", "read", "orca_session_id:" + agentId],
        ...["--limit", "100"],
      ]).catch((error) => {
        if (!cannotRead(error)) throw error;
        throw new Refusal(
          409,
          "Orca cannot give the messages of this agent. Open it in Orca.",
        );
      }),
    );

  const create = (
    source: SourceRef,
    base: string,
    branch: string,
    title: string,
  ) => [
    "worktree",
    "create",
    "--repo",
    "id:" + source.handle,
    "--name",
    title,
    "--branch",
    branch,
    "--base-branch",
    base,
    "--no-parent",
  ];

  return {
    id: "orca",
    inventory: () =>
      inventory().catch((error) => {
        if (notInstalled(error)) return null;
        throw error;
      }),
    accounts: async (provider) => (await readAccounts(provider)).accounts,
    async models(provider) {
      const { models } = z
        .object({
          models: z.array(
            z.object({
              id: z.string(),
              label: z.string(),
              efforts: z.array(z.object({ value: z.string() })).optional(),
            }),
          ),
        })
        .parse(await run(["agent", "models", "--agent", provider]));
      return launchModels.parse(
        models.map((m) => ({
          id: m.id,
          model: m.label,
          thinkingOptionIds: m.efforts?.map((e) => e.value) ?? [],
        })),
      );
    },
    records: async (agentIds) => readRecords(folder, agentIds),
    async quotas() {
      const answer = await run(["account", "list"]).catch((error) => {
        if (notInstalled(error)) return;
        throw error;
      });
      if (!answer) return [];
      const { claude, codex, inactiveClaudeAccounts, inactiveCodexAccounts } =
        rateLimits.parse(answer).rateLimits;
      const of = (
        provider: Provider,
        active: typeof claude,
        others: typeof inactiveClaudeAccounts,
      ) =>
        [active, ...(others ?? []).map((o) => o.rateLimits)].flatMap(
          (reading) => quotaOf(provider, reading),
        );
      return [
        ...of("claude", claude, inactiveClaudeAccounts),
        ...of("codex", codex, inactiveCodexAccounts),
      ];
    },
    async addProject(root) {
      z.object({ repo: z.object({ id: z.string().min(1) }) }).parse(
        await run(["repo", "add", "--path", root]),
      );
    },
    async createWorkspace(source, base, branch, title) {
      const { worktree } = z
        .object({ worktree: created })
        .parse(await run(create(source, base, branch, title)));
      return {
        id: await real(worktree.path),
        name: worktree.displayName || basename(worktree.path),
      };
    },
    launch: (source, base, branch, request, ready) =>
      withAccount(request.provider, request.account, async () => {
        // Another launch can take minutes before this turn.
        await ready?.();
        // Orca can omit the worktree here, but the launch always names it as repo::path.
        const { launch } = z
          .object({
            launch: launched.extend({
              worktreeId: z.string().startsWith(source.handle + "::"),
            }),
          })
          .parse(
            await run([
              ...create(
                source,
                base,
                branch,
                request.workspaceTitle ?? basename(branch),
              ),
              "--agent",
              request.provider,
              ...agentOptions(request),
            ]),
          );
        return {
          agentId: launch.outcome.sessionId,
          workspaceId: await real(
            launch.worktreeId.slice(source.handle.length + 2),
          ),
        };
      }),
    launchIn: (workspace, request, ready) =>
      withAccount(request.provider, request.account, async () => {
        // Another launch can take minutes before this turn.
        await ready();
        // Unlike `worktree create`, this command returns the launch itself.
        const { outcome } = launched.parse(
          await run([
            "agent",
            "launch",
            "--agent",
            request.provider,
            "--worktree",
            "path:" + workspace,
            ...agentOptions(request),
          ]),
        );
        return { agentId: outcome.sessionId };
      }),
    async send(agent, prompt, ready) {
      const deliver = async () => {
        z.object({ status: z.literal("accepted") }).parse(
          await run(["agent", "send", "orca_session_id:" + agent.id, prompt]),
        );
        return {};
      };
      const provider = knownProvider.safeParse(agent.provider).data;
      // Orca may restart an idle chat, and a restart can use the active account.
      return provider && agent.account
        ? withAccount(provider, agent.account, async () => {
            // Another launch can take minutes before this turn.
            await ready();
            return deliver();
          })
        : deliver();
    },
    async rename(agentId, name) {
      z.object({ applied: z.literal(true) }).parse(
        // After a space, Orca would read a name with a dash as an option.
        await run(["chat", "rename", "--session=" + agentId, "--name=" + name]),
      );
    },
    async completed(agentId) {
      const { worktrees } = worktreeList.parse(
        await run(["worktree", "ps", "--limit", "10000"]),
      );
      const agent = worktrees
        .flatMap((w) => w.agents ?? [])
        .find((a) => (a.orcaSessionId ?? a.paneKey) === agentId);
      if (!agent) throw Error("Orca no longer lists this agent");
      return (
        agent.state === "done" &&
        agent.mainAgent?.outcome === "success" &&
        !agent.interrupted
      );
    },
    async asker(agentId) {
      const { entries } = await read(agentId);
      // Orca shows what a harness writes, such as the end of a command, as "system". Nobody
      // can tell if it began a turn, so the owner has to write again.
      const last = entries.findLast(
        (e) =>
          e.kind === "message" && ["user", "system"].includes(e.role ?? ""),
      );
      return last?.role === "user" ? { text: last.text } : {};
    },
    async answer(agentId) {
      const { kind, entries, limited } = await read(agentId);
      const last = entries.findLast(
        (e) =>
          e.kind === "message" &&
          ((e.role === "assistant" && e.text?.trim()) ||
            // Orca puts a note of its own in place of a message that is too large.
            (e.role === "system" && e.shortened)),
      );
      return last?.role === "assistant"
        ? {
            text: last.text,
            // Orca cuts the messages of a terminal without marking which ones.
            whole: !last.shortened && !(limited && kind === "terminal"),
          }
        : { whole: !last && !limited };
    },
    async worktrees(root) {
      const listed = await listWorktrees().catch((error) => {
        if (notInstalled(error)) return { worktrees: [] };
        throw error;
      });
      const rows = await Promise.all(
        listed.worktrees
          .filter(usable)
          .map(async (w) => ({ ...w, isRoot: (await real(w.path)) === root })),
      );
      const main = rows.find((w) => w.isMainWorktree && w.isRoot);
      return rows
        .filter((w) => !w.isMainWorktree && w.repoId === main?.repoId)
        .map((w) => w.path);
    },
    async removeWorktree(path) {
      await run(["worktree", "rm", "--worktree", "path:" + path]);
    },
    async open(agent) {
      await run([
        "worktree",
        "activate",
        "--worktree",
        "path:" + agent.workspace!.id,
      ]);
    },
    async openFile(workspace, file) {
      await run([
        ...["file", "open", file],
        ...["--worktree", "path:" + workspace, "--focus"],
      ]);
    },
  };
}

export default { agents: () => createOrca() } satisfies Adapter;
