// The bots with a job that the owner wrote: what they may do, what they start on, and why one
// does not start. The page, the server and the demo share this.
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import {
  type OwnStart,
  type ProjectEvent,
  type SavedEvent,
} from "./schema/own-bots.ts";
import { type OwnJob, type OwnPlace } from "./schema/own-job.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { taskId } from "./schema/tasks.ts";

export const ownKind = "own-job" satisfies KindId;

// The only place that says which bots these are.
export const isOwnBot = (
  bot: Pick<Bot, "job" | "kind">,
): bot is Pick<Bot, "job" | "kind"> & { job: OwnJob } =>
  bot.kind === ownKind && !!bot.job;

// The only place that chooses the use, so nothing else gives such a bot more rights.
export const rightsOf = ({ writes }: Pick<OwnJob, "writes">) =>
  (writes ? "own-writer" : "own-reader") satisfies ProfileId;

export const ownUses: ProfileId[] = ["own-reader", "own-writer"];

const minute = 60_000;

const day = 24 * 60 * minute;

export const ownTimes = {
  // How often the Chief of Staff gets a question about one project at most.
  between: 10 * minute,
  answers: 5 * minute,
  // An older event starts nothing.
  counts: day,
  trial: 7 * day,
};

// How many events one question can have, and how many starts one bot.
export const mostEvents = 50;
export const trialEvents = 100;
export const mostStarts = 5;

export const ownPath = "/api/own-bots/agent";

export const subjectOf = (event: ProjectEvent, on: OwnPlace) => {
  switch (on) {
    case "task":
      return event.task && "task:" + event.task;
    case "pull":
      return event.pull ? "pull:" + event.pull : undefined;
    case "project":
      return "project";
  }
};

export const placeNames: Record<OwnPlace, string> = {
  task: "A task",
  pull: "A pull request",
  project: "The whole project",
};

// What a bot can start on after these events, each once.
export const subjectsFor = (
  { on }: Pick<OwnJob, "on">,
  events: ProjectEvent[],
) => [...new Set(events.flatMap((event) => subjectOf(event, on) ?? []))];

type Subject =
  | { place: "task"; task: string }
  | { place: "pull"; pull: number }
  | { place: "project" };

export function readSubject(subject: string): Subject | undefined {
  if (subject === "project") return { place: "project" };
  const [, place, id] = /^(task|pull):(.+)$/.exec(subject) ?? [];
  if (place === "task") {
    const task = taskId.safeParse(id).data;
    return task ? { place, task } : undefined;
  }
  return place === "pull" && /^[1-9]\d{0,9}$/.test(id)
    ? { place, pull: Number(id) }
    : undefined;
}

export const isListening = (bot: Bot, paused: string[]) =>
  isOwnBot(bot) && !bot.deleted && !!bot.job.when && !paused.includes(bot.id);

// Why this bot does not start now on this. Undefined without a reason.
export function whyNotStart({
  bot,
  events,
  on,
  open,
  sourceId,
  used,
}: {
  bot: Bot | undefined;
  // What the start is for. Empty for a click.
  events: SavedEvent[];
  on: string;
  // The starts that are not over.
  open: Pick<OwnStart, "botId" | "on">[];
  // The one of its project.
  sourceId: string;
  // The events that this bot started for already.
  used: Set<number>;
}) {
  if (!bot || bot.deleted || bot.sourceId !== sourceId || !isOwnBot(bot))
    return "This bot is not in the project any more.";
  const place = readSubject(on)?.place;
  if (place !== bot.job.on)
    return "This bot does not work on that. Its page says what it works on.";
  // The owner can take the sentence away while the Chief of Staff reads it.
  if (events.length && !bot.job.when)
    return "It has no sentence any more, so it starts only by click.";
  if (open.some((s) => s.botId === bot.id && s.on === on))
    return "It has a start on the same thing that did not end yet.";
  if (events.some((e) => used.has(e.id)))
    return "It started for this event already.";
  if (events.some((e) => e.causes.includes(bot.id)))
    return "Its own work led to this event.";
}

// Whether a start goes on when its task was closed before. A merge often closes the task a
// moment later.
export const mayBeClosed = (
  { by }: Pick<OwnStart, "by">,
  events: Pick<ProjectEvent, "kind">[],
) =>
  by === "you" ||
  events.some(({ kind }) => ["task-closed", "pull-merged"].includes(kind));

// Its item in the lists of what waits.
export const startKey = (id: string) => "Own:" + id;
