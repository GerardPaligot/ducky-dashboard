import { existsSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import { launchModels, type Agent } from "../../shared/schema.ts";
import {
  createTimeout,
  execute,
  notInstalled,
  options,
  real,
  type Inventory,
  type Orchestrator,
  type SourceRef,
} from "./index.ts";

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
  const creates = args[0] === "worktree" && args[1] === "create";
  const { stdout } = await execute(
    process.env.ORCA_CLI_COMMAND || "orca",
    [...args, "--environment", "local", "--json"],
    {
      ...options,
      env,
      timeout: creates ? createTimeout : options.timeout,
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

const created = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  displayName: z.string().nullish(),
});

function statusOf(agent: z.infer<typeof agentRow>): Agent["status"] {
  if (agent.state === "blocked" || agent.state === "waiting") return "waiting";
  if (agent.state === "done")
    return agent.mainAgent?.outcome === "failure" ? "failed" : "done";
  // An unknown state must never look safe to reuse.
  return "running";
}

// Orca has no labels, so the branch Ducky named carries the launch id.
// Launches made before the rename use "factory".
const launchBranch =
  /^(?:refs\/heads\/)?(?:ducky|factory)\/(?:global-)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:-\d+)?$/;

export function createOrca(run: typeof orca = orca): Orchestrator {
  async function inventory(): Promise<Inventory> {
    const [worktrees, sessions] = await Promise.all([
      run(["worktree", "ps", "--limit", "10000"]).then((v) =>
        worktreeList.parse(v),
      ),
      run(["agent", "list"]).then((v) => sessionList.parse(v)),
    ]);
    const chats = new Set(
      sessions.agents.flatMap((a) =>
        a.kind === "chat" && a.orcaSessionId ? [a.orcaSessionId] : [],
      ),
    );
    const rows = worktrees.worktrees.filter(
      (w) =>
        w.hostId === "local" &&
        !w.isArchived &&
        w.workspaceKind === "git" &&
        existsSync(w.path),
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
          ? [w.path]
          : [],
      ),
    };
  }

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
    async createWorkspace(source, base, branch, title) {
      const { worktree } = z
        .object({ worktree: created })
        .parse(await run(create(source, base, branch, title)));
      return {
        id: await real(worktree.path),
        name: worktree.displayName || basename(worktree.path),
      };
    },
    async launch(source, base, branch, request) {
      // Orca can omit the worktree here, but the launch always names it as repo::path.
      const { launch } = z
        .object({
          launch: z.object({
            worktreeId: z.string().startsWith(source.handle + "::"),
            outcome: z.object({
              kind: z.literal("structured"),
              sessionId: z.string().min(1),
            }),
          }),
        })
        .parse(
          await run([
            ...create(source, base, branch, request.title ?? basename(branch)),
            "--agent",
            request.provider,
            "--surface",
            "chat",
            ...(request.model ? ["--model", request.model] : []),
            ...(request.reasoning ? ["--effort", request.reasoning] : []),
            "--prompt",
            request.prompt,
          ]),
        );
      return {
        agentId: launch.outcome.sessionId,
        workspaceId: await real(
          launch.worktreeId.slice(source.handle.length + 2),
        ),
      };
    },
    async send(agent, prompt) {
      z.object({ status: z.literal("accepted") }).parse(
        await run(["agent", "send", "orca_session_id:" + agent.id, prompt]),
      );
    },
    async open(agent) {
      await run([
        "worktree",
        "activate",
        "--worktree",
        "path:" + agent.workspace!.id,
      ]);
    },
  };
}
