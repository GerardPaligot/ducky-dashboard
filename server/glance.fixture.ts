import { glanceState, type Glance } from "./orchestrators/glance.ts";
import { type InventoryAgent } from "./orchestrators/inventory.ts";

// The short list of a pretend tool, from the agents of its world.
export async function shortList(
  state: {
    agents: (InventoryAgent & { tool: string })[];
    down: string[];
    hiding: string[];
    calls: { glance: number };
  },
  tool: string,
): Promise<Glance[]> {
  state.calls.glance++;
  if (state.down.includes(tool)) throw Error("private");
  if (state.hiding.includes(tool)) return [];
  return state.agents
    .filter((a) => a.tool === tool)
    .map(({ id, status, updatedAt }) => ({
      ...{ id, updatedAt },
      state: glanceState(status),
    }));
}
