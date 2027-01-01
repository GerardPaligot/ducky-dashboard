import { basename, join } from "node:path";
import { z } from "zod";
import { isAway } from "../../server/computers/away.ts";
import {
  codeOf,
  type Disk,
  failure,
  isMissing,
} from "../../server/computers/disk.ts";
import { expandHome } from "../../server/config.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import { taskServices, tasksOf } from "../index.ts";
import { NotStarted, Refusal } from "../../server/refusal.ts";
import { skillsIn } from "../../server/computers/skills.ts";
import {
  type FoundSkill,
  type SkillsAsked,
} from "../../server/orchestrators/tools.ts";
import { parentOf } from "./parent.ts";
import { createProviders } from "./providers.ts";
import {
  askedLast,
  canReadAtRest,
  firstRequests,
  turnCompleted,
  type Ask,
} from "./timeline.ts";
import {
  notInstalled,
  real,
  type LaunchInput,
  type Orchestrator,
  type SourceRef,
  type FoundRecord,
} from "../../server/orchestrators/index.ts";
import { glanceState } from "../../server/orchestrators/glance.ts";
import { type Inventory } from "../../server/orchestrators/inventory.ts";

// Paseo on one computer, with the paths and the IDs as that computer has them.

export interface Place {
  run(args: string[]): Promise<unknown>;
  disk: Disk;
  // One question to the record of its conversations.
  ask: Ask;
  // Where Paseo keeps its data.
  data(): Promise<string>;
  // The home of the account, for a path that begins with "~". Absent for this Mac.
  home?(): string;
  // The same for the skills of its tools, also on this Mac.
  accountHome(): string;
  // `PASEO_HOST`, which is only for this Mac.
  host?(): string | undefined;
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

export const statusCommand = ["daemon", "status", "--json"];

// Where the daemon that answered keeps its data. Rejects when it does not say it.
export const dataFolder = (status: unknown, home: string) =>
  expandHome(daemon.required({ home: true }).parse(status).home, home);

const attention = z.object({
  id: z.string(),
  requiresAttention: z.boolean(),
  attentionReason: z.enum(["finished", "permission", "error"]).nullish(),
  archivedAt: z.nullish(z.string()),
});

// The CLI list omits the daemon's read state. Never consult another host's records.
async function localAttention(
  disk: Disk,
  home: string | undefined,
  id: string,
  cwd: string,
) {
  if (!home || !/^[\w-]+$/.test(id)) return;
  const folder = cwd.replace(/^\/+/, "").replaceAll("/", "-");
  if (!folder || folder === "." || folder === "..") return;
  try {
    const file = join(home, "agents", folder, id + ".json");
    const { bytes } = await disk.read(file);
    const state = attention.parse(JSON.parse(bytes.toString("utf8")));
    if (state.id === id && !state.archivedAt)
      return state.requiresAttention ? state.attentionReason : "read";
  } catch (error) {
    if (isAway(error)) throw error;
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

const conversation = z.object({
  items: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
      messageId: z.string().optional(),
    }),
  ),
});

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

// The agents of a computer, also those that were archived. `unread` has the IDs of those
// whose file does not say what it should. Rejects without the folder.
async function savedAgents(disk: Disk, home: string, known: SavedFiles) {
  const root = join(home, "agents");
  const files = await disk.list(root, { recursive: true });
  const paths = files
    .filter(({ name }) => basename(name).endsWith(".json"))
    .map(({ name }) => join(root, name));
  const unread: string[] = [];
  async function read(path: string) {
    const { bytes } = await disk.read(path);
    try {
      return savedAgent.parse(JSON.parse(bytes.toString("utf8")));
    } catch {
      // One of another version says nothing about the others.
    }
  }
  const infos = await disk.infos(paths, { follow: true });
  const agents = await Promise.all(
    paths.map(async (path, i) => {
      const found = infos[i];
      try {
        if ("code" in found) throw failure(found.code);
        const stamp = `${found.mtime} ${found.ctime} ${found.size}`;
        if (known.get(path)?.stamp !== stamp)
          known.set(path, { stamp, agent: read(path) });
        const agent = await known.get(path)!.agent;
        if (agent) return agent;
      } catch (error) {
        // It can work the next time.
        known.delete(path);
        if (isAway(error)) throw error;
        if (codeOf(error) === "ENOENT") return;
      }
      // Paseo names each file by its agent.
      unread.push(basename(path, ".json"));
    }),
  );
  const listed = new Set(paths);
  for (const path of known.keys()) if (!listed.has(path)) known.delete(path);
  return { agents: agents.filter((agent) => !!agent), unread };
}

export function createPaseoAt({
  run,
  disk,
  ask,
  data,
  home,
  accountHome,
  host = () => undefined,
}: Place): Orchestrator {
  const { accounts, baseOf, placeOf, quotas, tools } = createProviders(run);

  const savedFiles: SavedFiles = new Map();
  async function records(agentIds: string[]): Promise<FoundRecord[]> {
    // Another host keeps its records.
    if (host()) return [];
    const { agents, unread } = await savedAgents(
      disk,
      await data(),
      savedFiles,
    ).catch((error) => {
      // Paseo never started an agent on this Mac. Elsewhere, an empty list would say that
      // the agents are gone.
      if (!home && isMissing(error)) return { agents: [], unread: [] };
      throw error;
    });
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
  const expand = (path: string) => expandHome(path, home?.());
  const onHost = (path: string) => {
    const other = host();
    return other ? other + ":" + expand(path) : expand(path);
  };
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
      id: await real(disk, onHost(cwd)),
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
      run(statusCommand)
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
          const reason = host()
            ? undefined
            : await localAttention(
                ...([
                  disk,
                  info?.home && expand(info.home),
                  id,
                  expand(cwd),
                ] as const),
              );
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
            ...(!base && { unknownTool: true as const }),
            updatedAt,
            // Only this Mac knows what "~" is there.
            cwd: home ? expand(cwd) : cwd,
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
    // Without the attention files, a permission can look like rest. The check that follows
    // reads the full list, which corrects it.
    async glance() {
      return z
        .array(row)
        .parse(await run(["ls", "--global", "--background", "--json"]))
        .filter((a) => !a.archivedAt)
        .map((a) => ({
          id: a.id,
          state: glanceState(statusOf(a, undefined)),
          updatedAt: a.updatedAt,
        }));
    },
    inventory: () =>
      inventory().catch((error) => {
        if (notInstalled(error)) return null;
        throw error;
      }),
    accounts,
    tools,
    async skills({ names, provider, account = provider, root }: SkillsAsked) {
      const unknown = names.map((): FoundSkill => "unknown");
      // Another host keeps its files.
      if (host()) return unknown;
      const place = await placeOf(account);
      // Paseo did not answer, and the usual folder can be the one of another account.
      if (!place) throw Error("Paseo did not say where this account is");
      if (!place.home && account !== provider) return unknown;
      const settings = place.home && expand(place.home);
      return skillsIn(
        disk,
        { provider, root, home: accountHome(), ...(settings && { settings }) },
        names,
      );
    },
    async models(provider, account = provider) {
      return launchModels.parse(
        await run(["provider", "models", account, "--json"]),
      );
    },
    records: (agentIds) => records(agentIds),
    parentOf: (agentId) => parentOf(run, agentId),
    quotas: () =>
      quotas().catch((error) => {
        if (notInstalled(error)) return [];
        throw error;
      }),
    ...(!host() && {
      // Older daemons may have no local record of the conversations.
      firstRequests: (agentIds: string[]) => firstRequests(ask, agentIds),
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
      if (host()) throw Error("Another host keeps this conversation");
      return turnCompleted(ask, agentId);
    },
    async asker(agentId) {
      if (host()) throw Error("Another host keeps this conversation");
      return { text: await askedLast(ask, agentId), sure: true };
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
      if (host())
        throw new Refusal(
          409,
          "This agent is on another host, so Ducky cannot read its answer. Open it in Paseo.",
        );
      if (!(await canReadAtRest(ask, agentId)))
        throw new Refusal(
          409,
          "Paseo would have to start this agent to read its answer, so Ducky did not ask. Open it in Paseo.",
        );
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
      if (host()) return [];
      const rows = await run(["worktree", "ls", "--cwd", root, "--json"]).catch(
        (error) => {
          if (notInstalled(error)) return [];
          throw error;
        },
      );
      return z
        .array(z.object({ cwd: z.string().min(1) }))
        .parse(rows)
        .map((w) => expand(w.cwd));
    },
    async removeWorktree(path) {
      await run(["worktree", "archive", path, "--json"]);
    },
    async stop(agent) {
      await run(["stop", "--json", agent.id]);
    },
  };
}
