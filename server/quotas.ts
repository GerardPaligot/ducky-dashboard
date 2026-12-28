import { type Quotas } from "../shared/schema/quotas.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type QuotaStore } from "./storage/quotas.ts";

// A little less than a minute, so that the check of each minute never finds itself too
// early.
const freshFor = 55_000;

// After such a time without an answer, as when the Mac slept, a start waits for a new one.
const tooOld = 5 * 60_000;

// Asks the tools what the accounts used of their subscriptions.
export function createQuotas(
  { failures, orchestrators }: Pick<Services, "failures" | "orchestrators">,
  store: QuotaStore,
  isUsed: (tool: OrchestratorId) => boolean = () => true,
) {
  const errors: NonNullable<Quotas["errors"]> = {};
  async function read() {
    await Promise.all(
      orchestrators.map(async (tool) => {
        if (!isUsed(tool.id)) delete errors[tool.id];
        if (!tool.quotas || !isUsed(tool.id)) return;
        const name = orchestratorNames[tool.id];
        const start = Date.now();
        try {
          const found = await tool.quotas();
          store.remember(found.map((q) => ({ ...q, orchestrator: tool.id })));
          failures?.worked(name, "quotas");
          delete errors[tool.id];
        } catch (error) {
          // The last numbers stay, with their age.
          failures?.failed(name, "quotas", error, Date.now() - start);
          errors[tool.id] = explain(name, error);
        }
      }),
    );
  }
  let last: { at: number; done: Promise<void> } | undefined;
  let endedAt = -Infinity;
  // Never rejects. Callers at the same time share one read.
  function refresh() {
    const now = Date.now();
    if (!last || Math.abs(now - last.at) >= freshFor)
      last = {
        at: now,
        done: read().then(() => {
          endedAt = Date.now();
        }),
      };
    return last.done;
  }
  return {
    refresh,
    // The last numbers, and the tools that gave no new one.
    show: (): Quotas => ({ ...store.get(), errors }),
    // Before the starts of a check. The numbers of the check before it are enough, so that
    // a slow tool does not delay the starts in another one.
    async ready() {
      const isRecent = Math.abs(Date.now() - endedAt) < tooOld;
      const done = refresh();
      if (!isRecent) await done;
    },
  };
}
