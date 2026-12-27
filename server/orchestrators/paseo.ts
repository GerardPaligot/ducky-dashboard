import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { expandHome } from "../config.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import {
  provider as knownProvider,
  type Provider,
} from "../../shared/schema/tools.ts";
import { trackerOf } from "../../shared/tasks.ts";
import { removeTimeout } from "../git.ts";
import { byKey } from "../sources/cache.ts";
import { Refusal } from "../refusal.ts";
import { canReadAtRest, openTimeline, turnCompleted } from "./timeline.ts";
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
} from "./index.ts";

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
    .object({
      asana: z.string().optional(),
      ducky: z.string().optional(),
      factory: z.string().optional(),
    })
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

const working = (agent: z.infer<typeof row>) =>
  !!agent.waitingOn ||
  !!agent.backgroundWork?.count ||
  !["idle", "done", "completed", "closed", "error", "failed"].includes(
    agent.status,
  );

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

// The first line of a diagnostic names the tool that a provider is based on.
const baseNames = new Map<string, Provider>([
  ["Claude Code", "claude"],
  ["Codex", "codex"],
]);

export function createPaseo(run: typeof paseo = paseo): Orchestrator {
  // Null for a provider based on another tool.
  const bases = new Map<string, Provider | null>();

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
      // The ducky label already links the launch to a GitHub issue.
      ...(request.taskId && trackerOf(request.taskId) === "asana"
        ? ["--label", "asana=" + request.taskId]
        : []),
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
          const label = agent.labels?.asana;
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
            taskId: label && /^\d+$/.test(label) ? label : undefined,
            reusable:
              !agent.background &&
              ["idle", "done", "completed", "closed"].includes(agent.status) &&
              !live.some(
                (other) =>
                  other.cwd === cwd && other.id !== id && working(other),
              ),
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
    uniqueNames: true,
    ...(!process.env.PASEO_HOST && {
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
