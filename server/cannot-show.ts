import { type OrchestratorId } from "../shared/schema/tools.ts";
import { cached, quietly } from "./sources/cache.ts";
import { type Adapter } from "./sources/roles.ts";

type Tool = { id: OrchestratorId; adapter: Pick<Adapter, "hasWindow"> };

// What a computer without the Finder has no way to show. A Mac shows everything.
export function createCannotShow(tools: Tool[]) {
  const withoutWindow = cached(async () => {
    const shown = await Promise.all(
      // A tool that does not answer keeps its buttons, and changes nothing for the others.
      tools.map(
        async ({ adapter }) =>
          (await adapter.hasWindow?.().catch(() => true)) ?? true,
      ),
    );
    return tools.filter((_, i) => !shown[i]).map(({ id }) => id);
  }, 60);
  return async () => ({
    folder: true as const,
    // Until the tools answer, the page has every button.
    tools: await withoutWindow(quietly).catch(() => []),
  });
}
