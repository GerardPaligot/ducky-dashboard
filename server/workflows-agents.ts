import { justLaunched } from "../shared/launch.ts";
import { hasRested, openedTerminal } from "../shared/launches.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { awayFrom, hiddenIn } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { goneFrom } from "./workflows-states.ts";
import { type Turn } from "./workflows-types.ts";

// A tool can report an agent at rest just before it records how the turn ended.
export const settling = 60_000;

// What the agents of a workflow do now.
export function createTurns(services: Services, stores: Stores) {
  const { projects } = stores;

  async function turnOf(
    record: Assignment | undefined,
    catalog: Catalog,
    // Whether it was seen to end well.
    before?: boolean,
  ): Promise<Turn> {
    if (!record) return { kind: "none" };
    if (record.terminal)
      return { kind: "lost", reason: openedTerminal(record.orchestrator) };
    const { agentId, createdAt, existingAgentId, orchestrator } = record;
    const tool = orchestratorNames[orchestrator];
    const working = (note?: string): Turn => ({ kind: "working", note });
    const lost = (reason: string): Turn => ({ kind: "lost", reason });
    const gone: Turn = {
      ...{ kind: "lost", gone: true },
      reason: goneFrom(tool),
    };
    const unconfirmed = lost(
      `The start was not confirmed, so Ducky does not try again. Check ${tool}.`,
    );
    const away = awayFrom(catalog, record.computer, orchestrator);
    if (away)
      return {
        ...{ kind: "working", unread: true },
        ...(!away.slow && { away: away.computer }),
        note: away.reason,
      };
    if (silent(catalog, orchestrator))
      return {
        ...{ kind: "working", unread: true },
        note: `Ducky cannot check ${tool}.`,
      };
    const unclear = services.unclear?.of(record);
    if (unclear === "wait")
      return working(
        "The start was not confirmed, so Ducky looks for its agent.",
      );
    if (unclear === "nothing") return lost(services.unclear!.why(record));
    const id = agentId ?? existingAgentId;
    const agent = id && catalog.agents.find((a) => a.id === id);
    if (!agent) {
      if (id && before) return { kind: "done", rested: true };
      const hidden = hiddenIn(projects, catalog, record);
      if (hidden)
        return {
          ...{ kind: "lost", reason: hidden.reason, hidden },
          ...(record.ended && { gone: true }),
        };
      return justLaunched(record) ? working() : id ? gone : unconfirmed;
    }
    const { status, updatedAt } = agent;
    if (status === "running") return working();
    if (status === "waiting") return waitsWith(orchestrator, agent);
    if (existingAgentId && updatedAt === record.previousUpdate)
      return justLaunched(record) ? working() : unconfirmed;
    // It can be at rest for a moment before it reads a message, also after a failure.
    if (existingAgentId && Date.now() - Date.parse(createdAt) < settling)
      return working();
    if (status === "failed")
      return { kind: "lost", reason: "The agent failed.", failed: true };
    const end = Math.max(Date.parse(createdAt), Date.parse(updatedAt));
    const rested = hasRested(end, record.shown);
    const completed = await services.orchestrators
      .find((o) => o.id === orchestrator)!
      .completed(id)
      .catch(() => null);
    if (completed === null)
      return {
        kind: "unsure",
        // Nobody is sure that it ended, so what was seen of its work does not count.
        rested: hasRested(end),
        note: `${tool} cannot tell if the agent finished or was stopped.`,
      };
    if (completed) return { kind: "done", rested };
    return Date.now() - end < settling
      ? working()
      : lost(
          "The agent was stopped, or its tool has no record that it finished.",
        );
  }

  // Once for each list of agents, because each question to the tool starts its CLI.
  function waitsWith(
    id: OrchestratorId,
    agent: Catalog["agents"][number],
  ): Promise<Turn> {
    const known = waiting.get(agent) ?? readWaiting(id, agent.id);
    waiting.set(agent, known);
    return known;
  }

  const waiting = new WeakMap<Catalog["agents"][number], Promise<Turn>>();

  // What an agent waits for inside its turn, as its tool says it. Ducky never guesses: what the
  // tool cannot tell, or cannot answer, stays with the owner.
  async function readWaiting(
    id: OrchestratorId,
    agentId: string,
  ): Promise<Turn> {
    const tool = services.orchestrators.find((o) => o.id === id)!;
    const name = orchestratorNames[id];
    const working = (note: string) => ({ kind: "working" as const, note });
    if (!tool.asking)
      return working(
        `The agent waits for an answer or a permission, and ${name} does not say which. Answer it in ${name}.`,
      );
    try {
      const asks = await tool.asking(agentId);
      if (!asks)
        return working(
          `The agent waits for a permission. Answer it in ${name}.`,
        );
      const note = `The agent has a question. Answer it in ${name}.`;
      return asks === "unreadable" ? working(note) : { ...working(note), asks };
    } catch {
      return {
        ...working(
          `Ducky could not read what the agent waits for. Answer it in ${name}.`,
        ),
        unread: true,
      };
    }
  }
  return { turnOf };
}

export type Turns = ReturnType<typeof createTurns>;
