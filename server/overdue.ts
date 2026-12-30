// How long Ducky waits for something else than the owner, and since when.
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Catalog } from "./orchestrators/index.ts";

// After this, an agent that did not end needs the owner.
export const agentHours = 4;

// The same for a wait for a free place, or for a service that does not answer. A computer
// can be off for a night.
export const placeHours = 24;

export type WaitsFor = NonNullable<Run["waits"]>["for"];

const hoursFor = (what: WaitsFor) =>
  what === "agent" ? agentHours : placeHours;

// Why a wait is over. Undefined while it can go on. The latest of these moments counts.
export function whyOverdue(what: WaitsFor, now: number, ...since: number[]) {
  const hours = hoursFor(what);
  return now - Math.max(...since) > hours * 3_600_000
    ? `${hours} hours have passed.`
    : undefined;
}

// The owner holds the starts back, or the account waits for its reset.
export const isOwnPause = (queue?: Queue) =>
  !!queue && (!!queue.account || queue.by === "switch");

export const timeOf = (at?: string) => Date.parse(at ?? "") || 0;

export const agentOf = ({ agentId, existingAgentId }: Assignment) =>
  existingAgentId ?? agentId;

// Since when the agents of these launches work without the owner, or 0. `waitsForYou` when
// one of them waits for the owner in its tool.
export const workOf = (launches: Assignment[]) => ({
  since: Math.max(
    0,
    ...launches.map((a) => Math.max(timeOf(a.createdAt), timeOf(a.answeredAt))),
  ),
  waitsForYou: launches.some((a) => a.waitsForYou),
});

// The launch of an agent, and the messages that it got.
export const launchesOf = (
  all: Assignment[],
  record: Assignment,
): Assignment[] => {
  const id = agentOf(record);
  return id ? all.filter((a) => agentOf(a) === id) : [record];
};

type Hold = { note?: string; queue?: Queue; since?: string; unseen?: true };

// Keeps since when something holds the work back. `yours` when only the owner can end it.
export function heldSince<T extends Hold>(
  before: Hold | undefined,
  next: T,
  now: number,
  yours = false,
): T {
  const { since: _, ...held } = next;
  if (yours || isOwnPause(next.queue)) return held as T;
  // Each has a limit of its own. And after a time without a check, the owner can have
  // repaired something.
  const isSame =
    before?.unseen === next.unseen && !before?.queue === !next.queue;
  return {
    ...(held as T),
    since: (isSame && before?.since) || new Date(now).toISOString(),
  };
}

// Why something that is held back needs the owner now.
export function whyHeldTooLong({ note, queue, since }: Hold, now: number) {
  const what = queue ? "place" : "agent";
  const why = since && whyOverdue(what, now, Date.parse(since));
  if (!why) return;
  return queue
    ? `It waited ${placeHours} hours for a free place.`
    : [note, why].filter(Boolean).join(" ");
}

type Idle = Pick<Assignment, "rests" | "waitsForYou">;

const idleAt = (status: Agent["status"]): Idle =>
  status === "waiting"
    ? { waitsForYou: true }
    : status === "running"
      ? {}
      : { rests: true };

// Remembers which agents wait for the owner in their tool or ended their turn, and when they
// went on. Only the last launch or message of an agent counts. Gives the launches as they
// are then.
export function noteWaits(
  { confirm }: { confirm: (record: Assignment) => void },
  launches: Assignment[],
  catalog: Catalog,
  now: number,
): Assignment[] {
  const status = new Map(catalog.agents.map((a) => [a.id, a.status]));
  // An old answer says nothing about now, and its agent can be a wrong guess for a launch.
  const old = new Set([...catalog.errors, ...catalog.older]);
  const last = new Map<string, Assignment>();
  for (const a of launches) {
    const id = agentOf(a);
    const known = id && last.get(id);
    if (id && (!known || timeOf(a.createdAt) >= timeOf(known.createdAt)))
      last.set(id, a);
  }
  return launches.map((a) => {
    const id = agentOf(a);
    const isLast = !!id && last.get(id) === a;
    const found = id ? status.get(id) : undefined;
    // Nobody knows anything about an agent whose tool does not list it.
    if (!id || (isLast && !found) || old.has(a.orchestrator)) return a;
    const { rests, waitsForYou } = isLast ? idleAt(found!) : {};
    if (rests === a.rests && waitsForYou === a.waitsForYou) return a;
    // A new message has a time of its own.
    const wentOn = isLast && !rests && !waitsForYou;
    const record: Assignment = {
      ...{ ...a, rests, waitsForYou },
      ...(wentOn && { answeredAt: new Date(now).toISOString() }),
    };
    confirm(record);
    return record;
  });
}
