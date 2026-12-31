import { type ComputerId } from "../../shared/places.ts";
import { type SkillProblem } from "../../shared/schema/harness.ts";
import { type MissingPlugin } from "../../shared/schema/limits.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ToolRef } from "../../shared/schema/tools.ts";
import { toolItem, toolName } from "../../shared/tool-names.ts";
import { waitingForTool, waitingForComputer } from "../../shared/waiting.ts";
import { nameOf } from "./computers.ts";
import { type Entry, type QueueItem } from "./work.ts";

// Short, for the list of what waits and the reason of a button.
export const pluginStates: Record<SkillProblem, string> = {
  missing: "Plugin missing",
  off: "Plugin off",
  noSkill: "Plugin missing",
  unchecked: "Plugin not checked",
};

type Waiting = ReturnType<typeof waitingForTool>[number];

// A tool that work waits for, or the account that a computer does not have for it. `items` has this work, the longest first.
export interface MissingTool {
  id: string;
  title: string;
  // `account` is one of this Mac, and `bot` the ID of one that has it.
  tool: ToolRef & {
    account?: string;
    bot?: string;
    computer?: ComputerId;
    // The one of the harness that this account does not have there.
    plugin?: MissingPlugin;
  };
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
        ...{ id: toolItem(tool).replace("Tool:", ""), tool, items },
        title:
          (tool.plugin
            ? "Plugin " + tool.plugin.name
            : toolName(tool) + (tool.account ? " account" : "")) +
          (tool.computer ? " on " + nameOf(data, tool.computer) : ""),
        ...{ detail, since },
      },
    } satisfies Entry;
  });

type AwayComputer = ReturnType<typeof waitingForComputer>[number];

// Another computer that did not answer for a day, with the work that waits for it.
export type SilentComputer = AwayComputer & { title: string };

// One for each computer, not one for each work.
export const computerEntries = (data: Snapshot) =>
  waitingForComputer(data).map(
    (value) =>
      ({
        kind: "Computer",
        value: { ...value, title: value.name },
      }) satisfies Entry,
  );

export const toolQueue = (data: Snapshot): QueueItem[] => [
  ...toolEntries(data).map((entry) => ({
    ...{ entry, tone: "waiting" },
    reason: entry.value.tool.plugin
      ? pluginStates[entry.value.tool.plugin.why]
      : entry.value.tool.account
        ? "Account missing"
        : "Tool missing",
  })),
  ...computerEntries(data).map((entry) => ({
    ...{ entry, tone: "waiting" },
    reason: "Computer away",
  })),
];
