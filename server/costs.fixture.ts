import { type TestContext } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import {
  projectCosts,
  type ProjectCosts,
  taskCosts,
  type TaskCosts,
} from "../shared/schema/costs.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { type FoundRecord } from "./orchestrators/index.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { openRecords } from "./records.ts";
import { taskId, world, type World } from "./workflows.fixture.ts";

export const million = 1_000_000;

// A project whose tool says where the records of its agents are. A million tokens of the
// output cost $5.
export async function counting(
  w: Pick<World, "get" | "project" | "restart" | "services" | "tool">,
) {
  const f = recordHome();
  const state = {
    // By the ID of the agent. Its conversation has the same ID.
    known: new Map<
      string,
      {
        parentId?: string;
        provider?: string;
        sessions?: string[];
        also?: string;
      }
    >(),
    broken: false,
    // Those that the tool knows, and not where their conversation is.
    unread: new Set<string>(),
  };
  const tool = w.services.orchestrators.find((o) => o.id === w.tool)!;
  tool.records = async (ids) => {
    if (state.broken) throw Error("private");
    const wanted = new Set(ids);
    for (const id of wanted)
      for (const [child, { parentId }] of state.known)
        if (parentId === id) wanted.add(child);
    return [...wanted].flatMap((agentId): FoundRecord[] => {
      const found = state.known.get(agentId);
      if (found && state.unread.has(agentId))
        return [{ agentId, unread: true }];
      if (!found) return [];
      const { also, ...more } = found;
      return [
        { agentId, provider: "claude", sessions: [agentId], ...more },
        // The tool that it changed to, whose conversations have no name.
        ...(also ? [{ agentId, provider: also, sessions: [] }] : []),
      ];
    });
  };
  w.services.records = openRecords(diskHere, f.home);
  await w.restart();
  const read = async (path: string) => {
    const { status, body } = await w.get("costs/" + path);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  return {
    f,
    state,
    // The agent writes a message that costs this many dollars.
    spend(
      agentId: string,
      dollars: number,
      {
        inside,
        ...more
      }: Parameters<typeof claudeLine>[0] & {
        inside?: string;
      } = {},
    ) {
      if (!state.known.has(agentId)) state.known.set(agentId, {});
      f.add(
        f.claude(agentId, inside),
        claudeLine({ output: (dollars / 5) * million, ...more }),
      );
    },
    task: async (id = taskId): Promise<TaskCosts> =>
      taskCosts.parse(
        await read(
          `task?project=${w.project.id}&task=${encodeURIComponent(id)}`,
        ),
      ),
    project: async (id = w.project.id): Promise<ProjectCosts> =>
      projectCosts.parse(await read("project?project=" + id)),
  };
}

export async function start(t: TestContext, settings?: Partial<Workflow>) {
  const w = await world(t, settings);
  return { w, c: await counting(w) };
}

// Without a workflow, so an agent works alone.
export const alone = (w: World, more: Parameters<World["approved"]>[0] = {}) =>
  w.launch({ ...w.approved(more), workflow: undefined });
