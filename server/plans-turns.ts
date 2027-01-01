// The check of one plan. One runs at a time for each plan, the one of each minute and the one
// of a signal alike.
import { type Catalog } from "./orchestrators/index.ts";
import { newState } from "./plans-hold.ts";
import { type Verdict } from "./plans-steps.ts";
import { type createStarts, type Start } from "./starts.ts";
import { alone } from "./worktrees.ts";

export function createTurns(
  starts: ReturnType<typeof createStarts>,
  // Says if the plan is over, without a list.
  settle: (plan: Start) => unknown,
  advance: (plan: Start, catalog: Catalog) => Promise<Verdict | undefined>,
) {
  // When the list was asked for that the last check of each plan used.
  const used = new Map<string, number>();
  const turn = <T>(id: string, work: () => Promise<T>) =>
    alone("plan " + id, work);

  async function checkOne(id: string, catalog: Catalog) {
    // An older list says nothing that the last check did not see.
    if ((used.get(id) ?? 0) > catalog.at) return;
    used.set(id, catalog.at);
    const plan = starts.get(id);
    if (!plan || settle(plan) || plan.state.kind !== "waiting") return;
    const next = newState(plan, await advance(plan, catalog));
    if (next) starts.setState(id, next);
  }

  return { turn, checkOne };
}
