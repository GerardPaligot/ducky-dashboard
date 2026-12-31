// How long Ducky waits for something else than the owner, and since when.
import { agentIdOf } from "../shared/launches.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Queue } from "../shared/schema/limits.ts";
import { ownerHours } from "../shared/schema/later.ts";
import { type Later } from "../shared/schema/later.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { isHeldBack } from "../shared/waiting.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { awayFrom } from "./linked.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Catalog } from "./orchestrators/index.ts";

// After this, an agent that did not end needs the owner.
export const agentHours = 4;

// The same for a wait for a free place, or for a service that does not answer. A computer
// can be off for a night.
export const placeHours = 24;

export type WaitsFor = NonNullable<Run["waits"]>["for"];

// A new kind of wait does not compile until it has its own.
const hoursFor: Record<WaitsFor, number> = {
  agent: agentHours,
  place: placeHours,
  service: placeHours,
};

// Why a wait is over. Undefined while it can go on. The latest of these moments counts.
export function whyOverdue(what: WaitsFor, now: number, ...since: number[]) {
  const hours = hoursFor[what];
  return now - Math.max(...since) > hours * 3_600_000
    ? `${hours} hours have passed.`
    : undefined;
}

// The owner holds the starts back, the account waits for its reset, or the tool is missing.
export const isOwnPause = (queue?: Queue) =>
  isHeldBack(queue) || queue?.by === "switch";

export const timeOf = (at?: string) => Date.parse(at ?? "") || 0;

// Since when the agents of these launches work without the owner, or 0. `waitsForYou` when
// one of them waits for the owner in its tool.
export const workOf = (launches: Assignment[]) => ({
  since: Math.max(
    0,
    ...launches.map((a) => Math.max(timeOf(a.createdAt), timeOf(a.answeredAt))),
  ),
  waitsForYou: launches.some((a) => a.waitsForYou),
});

export const noPlace = `It waited ${placeHours} hours for a free place.`;

type Hold = {
  note?: string;
  queue?: Queue;
  since?: string;
  unseen?: true;
};

// For the limits of the work on another computer.
export const awayTimes = (
  { computers }: Pick<Services, "computers">,
  { projects }: Pick<Stores, "projects">,
) => ({
  // Since when that computer answers. While it does not, that is now, so no limit counts.
  backAt: (computer?: ComputerId) => computers?.backAt(computer) ?? 0,
  // Whether the computer of this work does not answer.
  isAwayFor(id: string) {
    const { computer } = projects.assignment(id) ?? {};
    const state = computer && computers?.link(computer)?.state();
    return !!state && state.kind !== "ready";
  },
});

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
  return queue ? noPlace : [note, why].filter(Boolean).join(" ");
}

// The owner has to see it again after a time in which nobody looked, such as a sleep of the
// computer, a restart or a pause.
const gap = 10 * 60_000;
const again = 15 * 60_000;

// The time that the owner has to answer, before somebody else decides. The caller keeps it
// with the item.
export function createOwnerTime() {
  const looked = new Map<string, number>();
  return {
    look(id: string, known: Later | undefined, now: number) {
      const before = looked.get(id);
      looked.set(id, now);
      let until = known
        ? Date.parse(known.until)
        : now + ownerHours * 3_600_000;
      if (before === undefined || now - before > gap)
        until = Math.max(until, now + again);
      const later: Later = { until: new Date(until).toISOString() };
      return { later, over: now >= until };
    },
  };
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
    const id = agentIdOf(a);
    const known = id && last.get(id);
    if (id && (!known || timeOf(a.createdAt) >= timeOf(known.createdAt)))
      last.set(id, a);
  }
  return launches.map((a) => {
    const id = agentIdOf(a);
    const isLast = !!id && last.get(id) === a;
    const found = id ? status.get(id) : undefined;
    if (!id || old.has(a.orchestrator)) return a;
    if (awayFrom(catalog, computerOf(id), a.orchestrator)) return a;
    // Nobody can answer an agent that its tool does not list any more. If it comes back, it
    // has its whole time.
    const { rests, waitsForYou }: Idle = !isLast
      ? {}
      : found
        ? idleAt(found)
        : { rests: a.rests };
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
