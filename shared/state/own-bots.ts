// The bots with a job that the owner wrote, as the page says it: what waits, why, and which
// start needs the owner.
import { readSubject } from "../own-bots.ts";
import { pausedNote } from "../plans.ts";
import {
  type OwnBotsRequest,
  type OwnStart,
  type OwnTrial,
  type ShownOwnBots,
} from "../schema/own-bots.ts";
import { type OwnPlace } from "../schema/own-job.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { taskName } from "../tasks.ts";
import { type Entry, type QueueItem } from "./work.ts";

export type WaitingStart = ShownOwnBots["waiting"][number];

// The changes that show at the click. A try changes nothing.
export type OwnChange = Exclude<OwnBotsRequest, { type: "try" }>;

const none: ShownOwnBots = { asks: true, paused: [], waiting: [], failed: [] };

export const ownBotsOf = ({ ownBots = none }: Pick<Snapshot, "ownBots">) =>
  ownBots;

export const placeNames: Record<OwnPlace, string> = {
  task: "A task",
  pull: "A pull request",
  project: "The whole project",
};

// The name of what a start is about.
export function subjectText(
  on: string,
  { prs, tasks }: Pick<Snapshot, "prs" | "tasks">,
) {
  const subject = readSubject(on);
  switch (subject?.place) {
    case "task":
      return (
        tasks.find((t) => t.id === subject.task)?.title ??
        taskName(subject.task)
      );
    case "pull": {
      const title = prs.find((p) => p.number === subject.pull)?.title;
      return `#${subject.pull}${title ? " " + title : ""}`;
    }
    default:
      return "The project";
  }
}

const isUnsure = ({ state }: Pick<OwnStart, "state">) =>
  state.kind === "planned" && state.plan.kind === "unconfirmed";

// What the owner can answer to a start. Undefined when it only runs or is over.
export function answersOf(start: Pick<OwnStart, "state">) {
  const { kind } = start.state;
  if (kind === "working" || kind === "over") return;
  return {
    allow: kind === "asks",
    refuse: isUnsure(start) ? "Close" : "Don’t start",
  };
}

// How far a start is.
export function startStatus(
  { state }: Pick<OwnStart, "state">,
  paused: boolean,
): { tone: string; label: string; detail?: string } {
  switch (state.kind) {
    case "asks":
      return { tone: "waiting", label: "Asks you" };
    case "held":
      return { tone: "idle", label: "Waiting", detail: state.note };
    case "planned": {
      const { plan } = state;
      if (plan.kind === "unconfirmed")
        return { tone: "failed", label: "Unconfirmed", detail: plan.reason };
      return {
        ...{ tone: "idle", label: "Waiting" },
        detail: paused
          ? pausedNote
          : plan.kind === "waiting"
            ? plan.note
            : plan.reason,
      };
    }
    case "working":
      return { tone: "running", label: "Working" };
    case "over":
      return state.reason
        ? { tone: "idle", label: "Ended", detail: state.reason }
        : { tone: "done", label: "Finished" };
  }
}

// A start that needs the owner, as **Needs you** shows it.
export type OwnHead = Pick<WaitingStart, "id" | "botId" | "projectId"> & {
  title: string;
  detail: string;
  // Since when it waits.
  at: string;
  allow: boolean;
  refuse: string;
};

// The buttons of one bot.
export const botKey = (id: string) => "Own bot:" + id;

// One that did not begin yet. The overview knows every bot and every task.
export function ownEntry(start: WaitingStart, overview: Snapshot): Entry {
  const { botId, createdAt: at, id, on, projectId, why } = start;
  const bot = overview.bots?.find((b) => b.id === botId);
  const { detail = why } = startStatus(start, false);
  const { allow, refuse } = answersOf(start)!;
  return {
    kind: "Own",
    value: {
      ...{ id, botId, projectId, at, detail, allow, refuse },
      title: `${bot?.name ?? "A bot"} · ${subjectText(on, overview)}`,
    },
  };
}

// A start waits for the owner before its agent, or because nobody knows if it started.
export const ownQueue = (data: Snapshot, overview = data): QueueItem[] =>
  ownBotsOf(data)
    .waiting.filter((s) => s.state.kind === "asks" || isUnsure(s))
    .map((start) => {
      const { label, tone } = startStatus(start, false);
      const entry = ownEntry(start, overview);
      return { entry, tone, reason: "Start · " + label };
    });

// What Ducky knows once it accepted a request.
export function withOwnBots(data: Snapshot, request: OwnChange): Snapshot {
  const { ownBots } = data;
  if (!ownBots) return data;
  switch (request.type) {
    case "pause": {
      const { bot, paused } = request;
      const others = ownBots.paused.filter((id) => id !== bot);
      return {
        ...data,
        ownBots: { ...ownBots, paused: paused ? [...others, bot] : others },
      };
    }
    case "refuse":
      return {
        ...data,
        ownBots: {
          ...ownBots,
          waiting: ownBots.waiting.filter((s) => s.id !== request.id),
        },
      };
    case "allow":
    case "start":
      return data;
  }
}

// Whether what Ducky knows proves the answer of the owner to a start.
export const isAnswered = ({ ownBots }: Snapshot, request: OwnChange) =>
  (request.type === "allow" || request.type === "refuse") &&
  !!ownBots &&
  !ownBots.waiting.some(
    ({ id, state }) =>
      id === request.id && (request.type === "refuse" || state.kind === "asks"),
  );

// Whether nothing more comes for a try.
export const isTried = (trial?: OwnTrial) =>
  !!trial && ["answered", "failed"].includes(trial.state.kind);
