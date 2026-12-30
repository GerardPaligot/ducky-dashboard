import { orchestratorNames } from "../../shared/schema/tools.ts";
import { inTime } from "../sources/cache.ts";
import { type FailureLog } from "../sources/problems.ts";
import { type ToolReads } from "./guarded.ts";
import { type Inventory } from "./index.ts";

export const notFound = () =>
  Object.assign(Error("Not found"), { code: "ENOENT" });

// The same tools for a page. One that fails keeps its last agents on the screen, and
// is a problem only when it fails again.
export function keepInventories(
  tools: ToolReads[],
  failures?: FailureLog,
): ToolReads[] {
  return tools.map((tool) => {
    const name = orchestratorNames[tool.id];
    let good: { value: Inventory; start: number; readAt: number } | undefined;
    // Orders the starts and the failures. The overview and a project can read at the
    // same time, which is one try.
    let step = 0;
    let failed: number | undefined;
    return {
      ...tool,
      // Agents change at any time, so a page waits for the current ones.
      async inventory(late) {
        const start = ++step;
        const readAt = Date.now();
        const asked = (async () => {
          try {
            const inventory = await tool.inventory();
            // An update of the app can remove the command for a moment.
            if (!inventory && good) throw notFound();
            failures?.worked(name, "inventory");
            failed = undefined;
            if (inventory && start > (good?.start ?? 0))
              good = { value: inventory, start, readAt };
            return inventory;
          } catch (error) {
            failures?.failed(name, "inventory", error, Date.now() - readAt);
            const again = failed !== undefined && start > failed;
            failed ??= ++step;
            if (!good) throw error;
            if (again) late?.(error, good.readAt);
            return { ...good.value, older: true };
          }
        })();
        // Without an answer to show, nothing can be shown without the agents.
        if (!good) return asked;
        return inTime(asked, () => ({ ...good!.value, older: true }));
      },
    };
  });
}
