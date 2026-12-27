import { chatJob, chatJobs } from "../shared/chat.ts";
import { addCosts, costOf, noCost } from "../shared/costs.ts";
import { repositoryOf } from "../shared/links.ts";
import {
  type AgentCost,
  type Cost,
  type CostPeriod,
  type CostStep,
  type ProjectCosts,
  type TaskCosts,
} from "../shared/schema/costs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Found } from "./activity.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { grouped } from "./records.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { type ReadPart } from "./storage/costs.ts";
import { type Stores } from "./storage/index.ts";

const day = 86_400_000;

// How many messages are saved together. A transaction for each file takes much longer.
const saveAfter = 2000;

// A launch or a message that Ducky sent to an agent. What the agent uses belongs to the
// last one before it.
interface Turn {
  agentId: string;
  // Empty for the launch that made the agent, which has everything before the next turn.
  from: string;
  sentAt: string;
  step: CostStep;
  projectId?: string;
  taskId?: string;
  botId?: string;
  // The number of its pull request.
  pull?: number;
  // A conversation of the project, which is in no task.
  chat?: boolean;
}

// What one message used, and for what. Without a cost, something is unknown.
interface Spent {
  turn: Turn;
  at: string;
  cost?: Cost;
  model?: string;
  // The agent that wrote it, when the one of the turn started it.
  by?: string;
}

// How much of the records of an agent was read.
type Reading = "whole" | "partial" | "nothing";

const pullKey = (projectId: string, number: number) => projectId + "#" + number;

const isUsed = ({ tokens }: Cost) =>
  Object.values(tokens).some((count) => count > 0);

const total = (spent: Spent[]) => addCosts(spent.map((s) => s.cost));

// The most expensive first. Without a price, the number of tokens decides.
function byCost(a?: Cost, b?: Cost) {
  const size = (cost?: Cost) =>
    cost ? Object.values(cost.tokens).reduce((x, y) => x + y) : -1;
  return (b?.amount ?? -1) - (a?.amount ?? -1) || size(b) - size(a);
}

// The most expensive first, without those that are unknown. The total then says that it
// is not complete.
const shares = <K>(spent: Spent[], keyOf: (turn: Turn) => K) =>
  [...grouped(spent, (s) => keyOf(s.turn))]
    .map(([key, spent]) => ({ key, cost: total(spent) }))
    .filter(({ cost }) => isUsed(cost))
    .sort((a, b) => byCost(a.cost, b.cost));

// Tells what each task and project costs, from the records of the agents.
export function createCosts(
  {
    failures,
    orchestrators,
    records,
  }: Pick<Services, "failures" | "orchestrators" | "records">,
  {
    chats,
    costs,
    projects,
    workflows,
  }: Pick<Stores, "chats" | "costs" | "projects" | "workflows">,
) {
  let closed = false;
  let reading: Promise<void> | undefined;

  // What Ducky sent to each agent, in its order, and the tasks of each pull request.
  function readHistory() {
    // Those of removed projects too, because an agent can work for another one since.
    const all = projects.all();
    const assignments = all.flatMap((p) => projects.assignments(p.id));
    const runs = new Map(workflows.runs().map((run) => [run.id, run]));
    const taskOfRun = (id: string) =>
      (runs.get(id) ?? workflows.run(id))?.taskId;
    const tasksOf = new Map<string, Set<string>>();
    const learn = (projectId: string, number?: number, taskId?: string) => {
      if (!number || !taskId) return;
      const key = pullKey(projectId, number);
      tasksOf.set(key, (tasksOf.get(key) ?? new Set()).add(taskId));
    };
    for (const { projectId, pull, taskId } of runs.values())
      learn(projectId, pull?.number, taskId);
    // `owners` are the projects that it can be about.
    const turns: (Turn & { owners?: string[] })[] = [];
    for (const a of assignments) {
      const { botId, createdAt, profile, projectId, prNumber } = a;
      const agentId = a.agentId ?? a.existingAgentId;
      const taskId = a.taskId ?? (a.workflow && taskOfRun(a.workflow));
      learn(projectId, prNumber, taskId);
      if (agentId && a.status !== "failed")
        turns.push({
          ...{ agentId, botId, projectId, taskId, pull: prNumber },
          ...{ from: a.existingAgentId ? createdAt : "", sentAt: createdAt },
          ...{ step: profile, chat: chatJobs.includes(profile) },
        });
    }
    // One in a project also has a launch, with the same ID.
    const launched = new Set(assignments.map((a) => a.requestId));
    for (const { agentId, askedAt, profile, taskId } of projects
      .globalRuns()
      .filter((run) => !launched.has(run.requestId)))
      if (agentId)
        turns.push({
          ...{ agentId, taskId: taskId ?? undefined },
          ...{ from: "", sentAt: askedAt ?? "", step: profile ?? "custom" },
        });
    for (const { agentId, botId, projectId, since } of costs.chats())
      turns.push({
        ...{ agentId, projectId, botId: botId ?? undefined },
        ...{ from: since, sentAt: since, step: chatJob, chat: true },
      });
    for (const p of projects.allPublications()) {
      const { agentId, createdAt, prNumber, taskId } = p;
      const owners = all
        .filter(({ sourceId }) => sourceId === p.sourceId)
        .map(({ id }) => id);
      for (const id of owners) learn(id, prNumber, taskId);
      turns.push({
        ...{ agentId, owners, projectId: owners.at(0), pull: prNumber, taskId },
        ...{ from: createdAt, sentAt: createdAt, step: "publish" },
      });
    }
    const byAgent = grouped(turns, (t) => t.agentId);
    for (const turns of byAgent.values()) {
      turns.sort((a, b) => (a.from < b.from ? -1 : Number(a.from > b.from)));
      let before: Turn | undefined;
      for (const turn of turns) {
        if (before?.projectId && turn.owners?.includes(before.projectId))
          turn.projectId = before.projectId;
        // It is about the same work, and still the same teammate, unless it says another.
        turn.botId ??= before?.botId;
        if (!turn.chat && turn.projectId) {
          const [ofPull] =
            tasksOf.get(pullKey(turn.projectId, turn.pull ?? 0)) ?? [];
          const sameProject = before?.projectId === turn.projectId;
          turn.taskId ??= ofPull ?? (sameProject ? before?.taskId : undefined);
        }
        before = turn;
      }
    }
    return { byAgent: byAgent as Map<string, Turn[]>, projects: all, tasksOf };
  }

  type History = ReturnType<typeof readHistory>;

  // What was used for these turns, as far as it was read.
  function spentOn(isWanted: (turn: Turn) => boolean, { byAgent }: History) {
    const known = new Map(costs.agents().map((a) => [a.agentId, a]));
    const children = grouped(known.values(), (a) => a.parentId);
    // What an agent did before Ducky used it belongs to the agent that started it.
    function turnAt(agentId: string, at: string): Turn | undefined {
      const parentId = known.get(agentId)?.parentId;
      return (
        byAgent.get(agentId)?.findLast((t) => t.from <= at) ??
        (parentId ? turnAt(parentId, at) : undefined)
      );
    }
    const spent: Spent[] = [];
    const seen = new Map<string, Reading>();
    // Adds what this agent and those that it started used, once.
    function add(agentId: string): Reading {
      const before = seen.get(agentId);
      if (before) return before;
      const messages = costs.messages(agentId);
      for (const message of messages) {
        const { at, inside, model } = message;
        const turn = turnAt(agentId, at);
        if (!turn || !isWanted(turn)) continue;
        const by = inside ?? (agentId === turn.agentId ? undefined : agentId);
        spent.push({ turn, at, by, model, cost: costOf(message) });
      }
      const inside = (children.get(agentId) ?? []).map((c) => add(c.agentId));
      const whole =
        !known.get(agentId)?.partial && inside.every((i) => i === "whole");
      const found: Reading = !messages.length
        ? "nothing"
        : whole
          ? "whole"
          : "partial";
      seen.set(agentId, found);
      return found;
    }
    for (const [agentId, turns] of byAgent) {
      const wanted = turns.filter(isWanted);
      const found = wanted.length ? add(agentId) : "whole";
      if (found === "whole") continue;
      // Nobody knows in which of its turns something is missing.
      const { tokens } = noCost;
      const cost: Cost | undefined =
        found === "partial" ? { tokens, partial: true } : undefined;
      for (const turn of wanted) spent.push({ turn, at: turn.sentAt, cost });
    }
    return spent;
  }

  async function recordsOf(tool: Orchestrator, agentIds: string[]) {
    const name = orchestratorNames[tool.id];
    const start = Date.now();
    try {
      const found = (await tool.records?.(agentIds)) ?? [];
      failures?.worked(name, "records");
      return found;
    } catch (error) {
      // What was read before stays.
      failures?.failed(name, "records", error, Date.now() - start);
      return [];
    }
  }

  // Reads what is new in the records of these agents, and of those that they started.
  async function read(agentIds: string[]) {
    if (!records || !agentIds.length) return;
    const found = (
      await Promise.all(orchestrators.map((tool) => recordsOf(tool, agentIds)))
    ).flat();
    const located = await records.locate(found);
    let parts: ReadPart[] = [];
    let waiting = 0;
    const save = () => {
      if (!closed && parts.length) costs.save(parts);
      parts = [];
      waiting = 0;
    };
    const unread = new Set<string>();
    await inBatches(
      [...located].flatMap(([{ agentId }, { files }]) =>
        files.map((file) => ({ agentId, file })),
      ),
      async ({ agentId, file }) => {
        if (closed) return;
        await records
          .read(file, costs.file(file.key), (messages, state) => {
            parts.push({ file: file.key, agentId, messages, state });
            waiting += messages.length;
            if (waiting >= saveAfter) save();
          })
          .catch(() => unread.add(agentId));
      },
    );
    save();
    if (closed) return;
    // An agent has several when it changed its provider.
    for (const [agentId, rows] of grouped(found, (r) => r.agentId))
      costs.saveAgent({
        ...{ agentId, parentId: rows[0].parentId ?? null },
        partial:
          unread.has(agentId) ||
          rows
            .map((row) => located.get(row)!)
            .some(
              ({ files, missing }) =>
                // One that was read before it was removed is complete.
                missing.some((id) => !costs.file(id)) ||
                files.some(({ key }) => costs.file(key)?.failed),
            ),
      });
  }

  // The tasks that were completed before Ducky noted the merges.
  function settle(tasks: Task[]) {
    const merged = costs.merged();
    const done = tasks.filter(
      (t) => t.completed && !t.abandoned && !merged.has(t.id),
    );
    if (!done.length) return;
    const history = readHistory();
    const withPull = new Set(
      [...history.tasksOf.values()].flatMap((ids) => [...ids]),
    );
    const ids = new Set(done.map((t) => t.id).filter((id) => withPull.has(id)));
    if (!ids.size) return;
    const spent = spentOn(({ taskId }) => ids.has(taskId ?? ""), history);
    for (const [taskId, all] of grouped(spent, (s) => s.turn.taskId!)) {
      const times = all.filter((s) => s.model).map((s) => s.at);
      if (times.length) costs.setMerged(taskId, times.sort().at(-1)!);
    }
  }

  function periodOf(
    days: CostPeriod["days"],
    spent: Spent[],
    // The merged tasks, with all that each one cost.
    merged: { taskId: string; at: string; cost?: Cost }[],
  ): CostPeriod {
    const since = new Date(Date.now() - days * day).toISOString();
    const recent = spent.filter((s) => s.at >= since);
    const done = merged.filter((m) => m.at >= since);
    const amounts = done.flatMap((m) => m.cost?.amount ?? []);
    const talks = recent.filter((s) => s.turn.chat);
    return {
      days,
      total: total(recent),
      merged: {
        count: done.length,
        average: amounts.length
          ? amounts.reduce((a, b) => a + b) / amounts.length
          : undefined,
        ...(done.some((m) => m.cost?.partial) && { partial: true }),
      },
      tasks: shares(recent, (t) => t.taskId)
        .flatMap(({ key, cost }) => (key ? { taskId: key, cost } : []))
        .slice(0, 5),
      bots: shares(recent, (t) => t.botId).map(({ key, cost }) => ({
        ...(key && { botId: key }),
        cost,
      })),
      steps: shares(recent, (t) => t.step).map(({ key, cost }) => ({
        step: key,
        cost,
      })),
      chats: talks.length ? total(talks) : undefined,
    };
  }

  const agentsOf = (isWanted: (turn: Turn) => boolean) =>
    [...readHistory().byAgent].flatMap(([id, turns]) =>
      turns.some(isWanted) ? [id] : [],
    );

  return {
    async ofTask(projectId: string, taskId: string): Promise<TaskCosts> {
      const isWanted = (t: Turn) =>
        t.projectId === projectId && t.taskId === taskId;
      await read(agentsOf(isWanted));
      const history = readHistory();
      const byAgent = grouped(
        spentOn(isWanted, history),
        (s) => s.turn.agentId,
      );
      const agents = [...history.byAgent].flatMap(
        ([agentId, all]): AgentCost[] => {
          const turns = all.filter(isWanted);
          if (!turns.length) return [];
          const spent = byAgent.get(agentId) ?? [];
          return [
            {
              agentId,
              botId: turns[0].botId,
              steps: [...new Set(turns.map((t) => t.step))],
              models: [...new Set(spent.flatMap((s) => s.model ?? []))],
              started: new Set(spent.flatMap((s) => s.by ?? [])).size,
              cost: spent.some((s) => !s.cost) ? undefined : total(spent),
            },
          ];
        },
      );
      agents.sort((a, b) => byCost(a.cost, b.cost));
      return { total: addCosts(agents.map((a) => a.cost)), agents };
    },
    // `tasks` are those that the project shows.
    async ofProject(projectId: string, tasks: Task[]): Promise<ProjectCosts> {
      const isWanted = (t: Turn) => t.projectId === projectId;
      await read(agentsOf(isWanted));
      settle(tasks);
      const spent = spentOn(isWanted, readHistory());
      const times = costs.merged();
      const merged = [...grouped(spent, (s) => s.turn.taskId)].flatMap(
        ([taskId, spent]) => {
          const at = taskId && times.get(taskId);
          return at ? { taskId, at, cost: total(spent) } : [];
        },
      );
      return {
        periods: ([7, 30] as const).map((days) =>
          periodOf(days, spent, merged),
        ),
        merged: merged.flatMap(({ taskId, cost }) =>
          isUsed(cost) ? { taskId, cost } : [],
        ),
      };
    },
    // Notes the tasks whose pull request was merged, as `observe` found it.
    follow(found: Found[], { prs, tasks }: Pick<Snapshot, "prs" | "tasks">) {
      for (const { id, checks = [] } of workflows.checked())
        for (const event of checks.flatMap((c) => c.events)) {
          if (event.kind !== "merged") continue;
          const taskId = workflows.run(id)?.taskId;
          if (taskId) costs.setMerged(taskId, event.at);
        }
      const urls = found.flatMap(({ kind, url }) =>
        kind === "pr-merged" && url ? [url.toLowerCase()] : [],
      );
      if (!urls.length) return;
      const { projects, tasksOf } = readHistory();
      const now = new Date().toISOString();
      for (const url of urls) {
        const pr = prs.find((p) => p.url.toLowerCase() === url);
        const number = Number(url.split("/").at(-1));
        const ids = [
          ...projects
            .filter((p) => p.repository.toLowerCase() === repositoryOf(url))
            .flatMap((p) => [...(tasksOf.get(pullKey(p.id, number)) ?? [])]),
          ...tasks
            .filter((t) => t.prUrls?.some((u) => u.toLowerCase() === url))
            .map((t) => t.id),
          ...[pr?.taskId ?? [], pr?.taskIds ?? []].flat(),
        ];
        for (const id of ids) costs.setMerged(id, now);
      }
    },
    // Reads the records of every agent in the background, one time after the other.
    refresh(tasks: Task[]) {
      for (const { agentId, botId, id, projectId } of chats.list())
        // Ducky has the launch of the others.
        if (agentId && !projects.assignment(id))
          costs.linkChat({
            ...{ agentId, projectId, botId },
            since: new Date().toISOString(),
          });
      if (!records) return;
      reading ??= read(agentsOf(() => true))
        .then(() => {
          if (!closed) settle(tasks);
        })
        .catch(() => {
          if (!closed)
            process.stderr.write(
              "Ducky could not read what the agents used.\n",
            );
        })
        .finally(() => {
          reading = undefined;
        });
    },
    close() {
      closed = true;
    },
  };
}
