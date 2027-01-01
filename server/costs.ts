import { setImmediate as breathe } from "node:timers/promises";
import { chatJob, chatJobs } from "../shared/chat.ts";
import {
  addCosts,
  byCost,
  contextOf,
  costDays,
  costOf,
  isUsed,
  noCost,
  periodOf,
  totalOf,
} from "../shared/costs.ts";
import { prAgents, pullTaskIds, repositoryOf } from "../shared/links.ts";
import {
  type AgentCost,
  type Cost,
  type CostStep,
  type ProjectCosts,
  type TaskCosts,
} from "../shared/schema/costs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Found } from "./activity.ts";
import { mergesOf } from "./merge-days.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { agentOn, computerOf, type ComputerId } from "../shared/places.ts";
import { type ReadState, type RecordFile } from "./records.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { type ReadPart, type SavedMessage } from "./storage/costs.ts";
import { type Stores } from "./storage/index.ts";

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
  // Its request ID. A message that asks for a pull request belongs to the launch before.
  launch?: string;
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
  // The largest context of these messages, and how many compactions came with them.
  largest?: number;
  compactions?: number;
}

// How much of the records of an agent was read.
type Reading = "whole" | "partial" | "nothing";

const pullKey = (projectId: string, number: number | "" = "") =>
  projectId + "#" + number;

// What one agent used in an hour with one model. Nothing that Ducky sent is between its
// messages.
type Part = Pick<Spent, "at" | "compactions" | "largest" | "model"> & {
  cost: Cost;
  inside?: string;
};

// What one request sends to the model, and what it leaves in the cache.
const sizeOf = (usage: SavedMessage) =>
  usage.input + usage.cacheRead + usage.cacheWrite + usage.cacheWriteLong;

// How long the work of a page can hold back the rest of the server, in milliseconds.
const pause = 10;

// Tells what each task and project costs, from the records of the agents.
export function createCosts(
  {
    failures,
    orchestrators,
    records,
  }: Pick<Services, "failures" | "orchestrators" | "records">,
  stores: Pick<
    Stores,
    | ("aftermath" | "chats" | "costs" | "designs" | "projects")
    | ("results" | "workflows" | "written")
  >,
  // Whether an agent of Ducky can be in this tool.
  wasUsed: (tool: OrchestratorId) => boolean,
) {
  const { chats, costs, designs, projects, workflows } = stores;
  let closed = false;
  let reading: Promise<void> | undefined;
  // The tools that did not answer the last time.
  const silent = new Set<string>();
  const silentKey = (tool: OrchestratorId, computer?: ComputerId) =>
    agentOn(computer, tool);
  // What was read and is not saved yet, of every read that goes on.
  let parts: ReadPart[] = [];
  let waiting = 0;
  // The last read of each file, while it goes on.
  const busy = new Map<string, Promise<void>>();
  // By agent, until it uses more, gets something from Ducky or its compactions change.
  const sums = new Map<string, { cuts: string; parts: Part[] }>();

  function save() {
    if (closed || !parts.length) return;
    const changed = costs.save(parts);
    // Only now. A part that is lost is never read again, because the next one of its file
    // says where to go on.
    parts = [];
    waiting = 0;
    for (const agentId of changed) sums.delete(agentId);
  }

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
          launch: a.requestId,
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
        ...{ agentId, botId: botId ?? undefined },
        projectId: projectId ?? undefined,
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
    const byAgent = Map.groupBy(turns, (t) => t.agentId);
    for (const turns of byAgent.values()) {
      turns.sort((a, b) => (a.from < b.from ? -1 : Number(a.from > b.from)));
      let before: Turn | undefined;
      for (const turn of turns) {
        if (before?.projectId && turn.owners?.includes(before.projectId))
          turn.projectId = before.projectId;
        // It is about the same work, and still the same teammate, unless it says another.
        if (!turn.chat) turn.botId ??= before?.botId;
        if (turn.step === "publish") turn.launch = before?.launch;
        if (!turn.chat && turn.projectId) {
          const [ofPull] =
            tasksOf.get(pullKey(turn.projectId, turn.pull ?? 0)) ?? [];
          const sameProject = before?.projectId === turn.projectId;
          turn.taskId ??= ofPull ?? (sameProject ? before?.taskId : undefined);
        }
        before = turn;
      }
    }
    const known = new Map(costs.agents().map((a) => [a.agentId, a]));
    return {
      ...{ byAgent: byAgent as Map<string, Turn[]>, projects: all, tasksOf },
      known,
      children: Map.groupBy(known.values(), (a) => a.parentId),
    };
  }

  type History = ReturnType<typeof readHistory>;

  // When Ducky sent something to this agent, or to one that is above it.
  const cutsOf = (agentId: string, history: History): string[] => {
    const parentId = history.known.get(agentId)?.parentId;
    return [
      ...(history.byAgent.get(agentId) ?? []).map((t) => t.from),
      ...(parentId ? cutsOf(parentId, history) : []),
    ];
  };

  // What this agent used. An agent can write thousands of messages, so a page never adds
  // them up again.
  function partsOf(agentId: string, history: History): Part[] {
    const cuts = [...new Set(cutsOf(agentId, history))].sort();
    const same = sums.get(agentId);
    if (same?.cuts === cuts.join()) return same.parts;
    const groups = Map.groupBy(
      costs.messages(agentId),
      ({ at, inside, model }) =>
        // An ISO date until its hour.
        [
          cuts.filter((c) => c <= at).length,
          at.slice(0, 13),
          inside,
          model,
        ].join(),
    );
    const compactions = costs.compactions(agentId);
    const parts = [...groups.values()].map((messages): Part => {
      const { at, inside, model } = messages.at(-1)!;
      return {
        ...{ at, inside, model, cost: addCosts(messages.map(costOf)) },
        largest: messages.reduce((most, m) => Math.max(most, sizeOf(m)), 0),
        ...(compactions && { compactions: 0 }),
      };
    });
    for (const at of compactions ?? [])
      parts.push({ at, cost: noCost, compactions: 1 });
    sums.set(agentId, { cuts: cuts.join(), parts });
    return parts;
  }

  // Adds up what is new for these turns, and lets the rest of the server work meanwhile.
  async function prepare(isWanted: (turn: Turn) => boolean, history: History) {
    const ids = new Set(
      [...history.byAgent].flatMap(([id, turns]) =>
        turns.some(isWanted) ? [id] : [],
      ),
    );
    let since = Date.now();
    // A set also gives what is added to it meanwhile.
    for (const id of ids) {
      for (const child of history.children.get(id) ?? [])
        ids.add(child.agentId);
      if (Date.now() - since >= pause) {
        await breathe();
        if (closed) return;
        since = Date.now();
      }
      partsOf(id, history);
    }
  }

  // What was used for these turns, as far as it was read.
  function spentOn(isWanted: (turn: Turn) => boolean, history: History) {
    const { byAgent, children, known } = history;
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
      const parts = partsOf(agentId, history);
      for (const { at, cost, inside, model, ...context } of parts) {
        const turn = turnAt(agentId, at);
        if (!turn || !isWanted(turn)) continue;
        const by = inside ?? (agentId === turn.agentId ? undefined : agentId);
        spent.push({ turn, at, by, model, cost, ...context });
      }
      const inside = (children.get(agentId) ?? []).map((c) => add(c.agentId));
      const { partial, tool } = known.get(agentId) ?? {};
      const whole =
        !partial &&
        // It can have used more since.
        !(tool && silent.has(silentKey(tool, computerOf(agentId)))) &&
        inside.every((i) => i === "whole");
      const found: Reading = !parts.some((part) => part.model)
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

  // Of one computer, because one that is away must not hide the costs of the others.
  async function recordsOf(
    tool: ToolReads,
    computer: ComputerId | undefined,
    agentIds: string[],
  ) {
    const name = orchestratorNames[tool.id];
    const start = Date.now();
    try {
      const found = (await tool.records?.(agentIds)) ?? [];
      if (!computer) failures?.worked(name, "records");
      silent.delete(silentKey(tool.id, computer));
      if (!closed) forget(tool.id, agentIds, found);
      return found.map((record) => ({ ...record, tool: tool.id }));
    } catch (error) {
      // What was read before stays, and the page says that it is not complete.
      // The state of another computer says it, and it can be off for a whole night.
      if (!computer)
        failures?.failed(name, "records", error, Date.now() - start);
      silent.add(silentKey(tool.id, computer));
      return [];
    }
  }

  // Those of these agents that their tool does not list any more use nothing more.
  function forget(
    tool: OrchestratorId,
    agentIds: string[],
    found: { agentId: string }[],
  ) {
    const asked = new Set(agentIds);
    const listed = new Set(found.map((f) => f.agentId));
    const known = new Map(costs.agents().map((a) => [a.agentId, a]));
    const isAsked = (id: string | null): boolean =>
      !!id && (asked.has(id) || isAsked(known.get(id)?.parentId ?? null));
    for (const agent of known.values())
      if (
        agent.tool === tool &&
        !listed.has(agent.agentId) &&
        isAsked(agent.agentId)
      )
        costs.saveAgent({ ...agent, tool: null });
  }

  // Reads what is new in a file. Reads of the same file follow each other, so that each
  // one goes on from where the one before it ended.
  async function readFile(agentId: string, file: RecordFile) {
    const { key } = file;
    const work = Promise.resolve(busy.get(key))
      .catch(() => {})
      .then(async () => {
        if (parts.some((part) => part.file === key)) save();
        if (closed) return;
        await records!.read(file, costs.file(key), (found, state) => {
          parts.push({ file: key, agentId, ...found, state });
          waiting += found.messages.length;
          if (waiting >= saveAfter) save();
        });
      });
    busy.set(key, work);
    try {
      await work;
    } finally {
      if (busy.get(key) === work) busy.delete(key);
    }
  }

  // Reads what is new in the records of these agents, and of those that they started.
  // Gives those without a whole answer.
  async function read(agentIds: string[]): Promise<string[]> {
    if (!records || !agentIds.length) return [];
    const found = (
      await Promise.all(
        orchestrators
          .filter((tool) => wasUsed(tool.id))
          .flatMap((tool) =>
            [...Map.groupBy(agentIds, computerOf)].map(([computer, ids]) =>
              recordsOf(tool, computer, ids),
            ),
          ),
      )
    ).flat();
    const located = await records.locate(
      found.flatMap((r) => ("unread" in r ? [] : r)),
    );
    const unread = new Set<string>();
    await inBatches(
      [...located].flatMap(([{ agentId }, { files }]) =>
        files.map((file) => ({ agentId, file })),
      ),
      ({ agentId, file }) =>
        readFile(agentId, file).catch(() => void unread.add(agentId)),
    );
    save();
    if (closed) return [];
    const partly: string[] = [];
    const known = new Map(costs.agents().map((a) => [a.agentId, a]));
    const counted = costs.contexts();
    const states = new Map<string, ReadState | undefined>();
    const stateOf = (key: string) => {
      if (!states.has(key)) states.set(key, costs.file(key));
      return states.get(key);
    };
    // An agent has several when it changed its provider.
    for (const [agentId, rows] of Map.groupBy(found, (r) => r.agentId)) {
      const lost = rows.some((row) => "unread" in row);
      const places = rows.flatMap((row) =>
        "unread" in row ? [] : located.get(row)!,
      );
      const [{ parentId, tool }] = rows;
      // One that cannot be read does not always say who started it.
      const before = lost ? known.get(agentId)?.parentId : undefined;
      costs.saveAgent({
        ...{ agentId, parentId: parentId ?? before ?? null, tool },
        partial:
          lost ||
          unread.has(agentId) ||
          places.some(
            ({ files, missing, unknown, unlisted }) =>
              unlisted ||
              unknown ||
              // One that was read before it was removed is complete.
              missing.some((id) => !stateOf(id)) ||
              files.some(({ key }) => stateOf(key)?.failed),
          ),
      });
      // Without a whole answer, what was known stays.
      if (lost || unread.has(agentId) || places.some((p) => p.unlisted)) {
        partly.push(agentId);
        continue;
      }
      const isKnown =
        !places.some((p) => p.unknown) &&
        places
          .flatMap(({ files, missing }) => [
            ...files.flatMap((file) => (file.inside ? [] : file.key)),
            ...missing,
          ])
          .every((key) => {
            const state = stateOf(key);
            return state?.compactions && !state.failed;
          });
      if (isKnown === counted.has(agentId)) continue;
      costs.setContext(agentId, isKnown);
      sums.delete(agentId);
    }
    return partly;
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
    for (const [taskId, all] of Map.groupBy(spent, (s) => s.turn.taskId!)) {
      const times = all.filter((s) => s.model).map((s) => s.at);
      if (times.length) costs.setMerged(taskId, times.sort().at(-1)!);
    }
  }

  // Notes which conversations the owner linked, changed or unlinked.
  function followChats() {
    const since = new Date().toISOString();
    const last = new Map(costs.chats().map((c) => [c.agentId, c]));
    const linked = new Set<string>();
    for (const { agentId, botId, id, projectId } of chats.list()) {
      // Ducky has the launch of the others.
      if (!agentId || projects.assignment(id)) continue;
      linked.add(agentId);
      const before = last.get(agentId);
      if (before?.projectId !== projectId || before.botId !== botId)
        costs.linkChat({ agentId, projectId, botId, since });
    }
    for (const { agentId, projectId } of last.values())
      if (projectId && !linked.has(agentId))
        costs.linkChat({ agentId, projectId: null, botId: null, since });
  }

  const agentsOf = (isWanted: (turn: Turn) => boolean) =>
    [...readHistory().byAgent].flatMap(([id, turns]) =>
      turns.some(isWanted) ? [id] : [],
    );

  // Saves the tasks of each open pull request, to know them after its merge.
  function linkPulls(data: Snapshot) {
    const agents = prAgents(data);
    for (const pr of data.prs) {
      const own = pullTaskIds(pr, [], data).concat(pr.taskIds ?? []);
      // Its agents can also have worked for other tasks, which this merge does not end.
      const theirs = pullTaskIds(pr, agents.get(pr.url) ?? [], data);
      costs.linkPull(pr.url, own.length || theirs.length > 1 ? own : theirs);
    }
  }
  return {
    async ofTask(projectId: string, taskId: string): Promise<TaskCosts> {
      const isWanted = (t: Turn) =>
        t.projectId === projectId && t.taskId === taskId;
      await read(agentsOf(isWanted));
      const history = readHistory();
      await prepare(isWanted, history);
      const byAgent = Map.groupBy(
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
              models: [...new Set(spent.flatMap((s) => s.model ?? []))].filter(
                (model) => model !== "unknown",
              ),
              started: new Set(spent.flatMap((s) => s.by ?? [])).size,
              cost: spent.some((s) => !s.cost) ? undefined : totalOf(spent),
              ...contextOf(spent),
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
      const history = readHistory();
      await prepare(isWanted, history);
      settle(tasks);
      const spent = spentOn(isWanted, history);
      const times = costs.merged();
      // The tasks whose code followed a design.
      const designed = new Set(
        designs
          .all()
          .filter(
            (d) =>
              d.end?.kind === "approved" &&
              projects.assignment(d.build.requestId),
          )
          .map((d) => d.taskId),
      );
      const noticed = [...Map.groupBy(spent, (s) => s.turn.taskId)].flatMap(
        ([taskId, spent]) => {
          const at = taskId && times.get(taskId);
          return at
            ? {
                ...{ taskId, at, cost: totalOf(spent) },
                designed: designed.has(taskId),
              }
            : [];
        },
      );
      const tasksOf = new Map(
        [...history.tasksOf].flatMap(([key, ids]) =>
          key.startsWith(pullKey(projectId))
            ? [[Number(key.slice(pullKey(projectId).length)), ids]]
            : [],
        ),
      );
      const project = history.projects.find((p) => p.id === projectId)!;
      const merges = mergesOf(stores, project, noticed, tasksOf);
      const merged = noticed.map((m) => ({ ...m, at: merges.timeOf(m) }));
      const now = Date.now();
      return {
        periods: costDays.map((days) => ({
          ...periodOf(days, spent, merged, now),
          // More days than these do not fit in a chart.
          ...((days === 7 || days === 30) && {
            mergeDays: merges.days(days, now),
          }),
        })),
        merged: merged.flatMap(({ taskId, cost }) =>
          isUsed(cost) ? { taskId, cost } : [],
        ),
      };
    },
    // The bot of each launch of these projects, by request ID, and what it used, as far as
    // it was read. Without a cost, it is unknown.
    async ofLaunches(
      projectIds: string[],
      withCosts = true,
    ): Promise<Map<string, { botId?: string; cost?: Cost }>> {
      const isWanted = (t: Turn) =>
        !t.chat && !!t.launch && projectIds.includes(t.projectId ?? "");
      const history = readHistory();
      if (withCosts) await prepare(isWanted, history);
      const spent = Map.groupBy(
        withCosts ? spentOn(isWanted, history) : [],
        (s) => s.turn.launch!,
      );
      return new Map(
        [...history.byAgent.values()].flat().flatMap((turn) => {
          if (!isWanted(turn) || turn.step === "publish") return [];
          const used = spent.get(turn.launch!);
          const isKnown = used?.every((s) => s.cost);
          return [
            [
              turn.launch!,
              { botId: turn.botId, cost: isKnown ? totalOf(used!) : undefined },
            ],
          ];
        }),
      );
    },
    // Reads now what the agents of these launches used, for one whose tool forgets it. The
    // answer says if everything was read.
    async readLaunches(ids: string[]): Promise<boolean> {
      const isWanted = (t: Turn) => ids.includes(t.launch ?? "");
      const partly = await read(agentsOf(isWanted));
      return (
        !closed &&
        !partly.length &&
        !ids.some((id) => {
          const launch = projects.assignment(id);
          return (
            launch &&
            silent.has(silentKey(launch.orchestrator, launch.computer))
          );
        })
      );
    },
    // Only an open project has the pull requests of a task that is not at work.
    link: linkPulls,
    // Notes the tasks whose pull request was merged, as `observe` found it.
    follow(found: Found[], data: Snapshot) {
      for (const { id, checks = [] } of workflows.checked())
        for (const event of checks.flatMap((c) => c.events)) {
          if (event.kind !== "merged") continue;
          const taskId = workflows.run(id)?.taskId;
          if (taskId) costs.setMerged(taskId, event.at);
        }
      linkPulls(data);
      const urls = found.flatMap(({ kind, url }) =>
        kind === "pr-merged" && url ? [url.toLowerCase()] : [],
      );
      if (!urls.length) return;
      const { projects, tasksOf } = readHistory();
      const now = new Date().toISOString();
      for (const url of urls) {
        const number = Number(url.split("/").at(-1));
        const ids = [
          ...projects
            .filter((p) => p.repository.toLowerCase() === repositoryOf(url))
            .flatMap((p) => [...(tasksOf.get(pullKey(p.id, number)) ?? [])]),
          ...data.tasks
            .filter((t) => t.prUrls?.some((u) => u.toLowerCase() === url))
            .map((t) => t.id),
          ...costs.tasksOfPull(url),
        ];
        for (const id of ids) costs.setMerged(id, now);
      }
    },
    // Reads the records of every agent in the background, one time after the other.
    refresh(tasks: Task[]) {
      followChats();
      if (!records) return;
      reading ??= read(agentsOf(() => true))
        .then(async () => {
          if (closed) return;
          await prepare(() => true, readHistory());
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
