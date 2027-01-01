// The commands of the owner that Ducky refused to a bot, as the page says it.
import { type Refused } from "../schema/refusals.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { taskName } from "../tasks.ts";
import { type QueueItem } from "./work.ts";

// One can be a mistake.
const manyRefusals = 3;

// One agent, as **Needs you** shows it.
export type RefusedHead = {
  // The one of the agent.
  id: string;
  projectId: string;
  taskId?: string;
  title: string;
  detail: string;
  at: string;
};

export const commandOf = (action: string) =>
  action === "other" ? "another command" : "ducky " + action;

// The bot, then its task.
export function refusedBy(
  { botId, taskId }: Pick<Refused, "botId" | "taskId">,
  { bots, tasks }: Pick<Snapshot, "bots" | "tasks">,
) {
  const bot = bots?.find((b) => b.id === botId)?.name ?? "A bot";
  if (!taskId) return bot;
  const task = tasks.find((t) => t.id === taskId)?.title ?? taskName(taskId);
  return `${bot} · ${task}`;
}

// The overview knows every bot and every task.
export const refusalQueue = (
  { refusals = [] }: Pick<Snapshot, "refusals">,
  overview: Pick<Snapshot, "bots" | "tasks">,
): QueueItem[] =>
  [...Map.groupBy(refusals, (r) => r.agentId)].flatMap(([id, rows]) => {
    const count = rows.reduce((sum, r) => sum + r.count - r.seen, 0);
    if (count < manyRefusals) return [];
    const last = rows.reduce((a, b) => (b.lastAt > a.lastAt ? b : a));
    const { action, lastAt: at, projectId, taskId } = last;
    const value: RefusedHead = {
      ...{ id, projectId, taskId, at, title: refusedBy(last, overview) },
      detail: `${count} commands are only for you. The last one: ${commandOf(action)}.`,
    };
    return [
      {
        entry: { kind: "Refused", value },
        ...{ reason: "Refused commands", tone: "waiting" },
      },
    ];
  });

// The state right after a click on **Seen**.
export const withSeen = (data: Snapshot, agentId: string): Snapshot => ({
  ...data,
  refusals: data.refusals?.filter((r) => r.agentId !== agentId),
});
