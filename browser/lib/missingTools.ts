import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ToolRef } from "../../shared/schema/tools.ts";
import { toolItem, toolName } from "../../shared/tool-names.ts";
import { waitingForTool } from "../../shared/waiting.ts";
import { type Entry, type QueueItem } from "./work.ts";

type Waiting = ReturnType<typeof waitingForTool>[number];

// A tool that work waits for. `items` has this work, the longest first.
export interface MissingTool {
  id: string;
  title: string;
  tool: ToolRef;
  detail?: string;
  since: string;
  items: Waiting[];
}

// One for each tool. Its key is `toolItem`.
export const toolEntries = (data: Snapshot) =>
  [
    ...Map.groupBy(waitingForTool(data), ({ tool }) => toolItem(tool)).values(),
  ].map((items) => {
    const [{ detail, since, tool }] = items;
    return {
      kind: "Tool",
      value: {
        ...{ id: `${tool.orchestrator}/${tool.provider}`, tool, items },
        ...{ title: toolName(tool), detail, since },
      },
    } satisfies Entry;
  });

export const toolQueue = (data: Snapshot): QueueItem[] =>
  toolEntries(data).map((entry) => ({
    ...{ entry, tone: "waiting" },
    reason: "Tool missing",
  }));
