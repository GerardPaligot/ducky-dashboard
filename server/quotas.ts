import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Services } from "./services.ts";
import { type QuotaStore } from "./storage/quotas.ts";

// A little less than a minute, so that the check of each minute never finds itself too
// early.
const freshFor = 55_000;

// Asks the tools what the accounts used of their subscriptions.
export function createQuotas(
  { failures, orchestrators }: Pick<Services, "failures" | "orchestrators">,
  store: QuotaStore,
) {
  async function read() {
    await Promise.all(
      orchestrators.map(async (tool) => {
        if (!tool.quotas) return;
        const name = orchestratorNames[tool.id];
        const start = Date.now();
        try {
          const found = await tool.quotas();
          store.remember(found.map((q) => ({ ...q, orchestrator: tool.id })));
          failures?.worked(name, "quotas");
        } catch (error) {
          // The last numbers stay, with their age.
          failures?.failed(name, "quotas", error, Date.now() - start);
        }
      }),
    );
  }
  let last: { at: number; done: Promise<void> } | undefined;
  return {
    // Never rejects. Callers at the same time share one read.
    refresh() {
      const now = Date.now();
      if (!last || Math.abs(now - last.at) >= freshFor)
        last = { at: now, done: read() };
      return last.done;
    },
  };
}
