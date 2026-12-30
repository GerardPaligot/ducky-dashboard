import {
  asCleanupLesson,
  gardenerOf,
  noGardener,
  stillCleaned,
} from "../../shared/garden.ts";
import {
  type GardenCleanup,
  type GardenLook,
  type GardenRequest,
  type OpenWork,
} from "../../shared/schema/garden.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { unwritten, writerOf } from "./lessons.ts";
import { counted } from "./results.ts";
import { type Entry, type QueueItem } from "./work.ts";
import { type WorkflowLine } from "./workflowLines.ts";

export const gardenTitle = "Cleanups";

const empty = { looks: [], cleanups: [], starts: [] };

// What the Gardener found in a project, and when it looks by itself.
export function gardenOf(projectId: string, { garden = empty }: Snapshot) {
  const isOwn = (item: { projectId: string }) => item.projectId === projectId;
  const cleanups = garden.cleanups.filter(isOwn);
  return {
    look: garden.looks.find(isOwn),
    cleanups,
    toDecide: cleanups.filter((c) => c.state.kind === "proposed"),
    after: garden.starts.find(isOwn)?.after,
  };
}

// Its key is `gardenItem`.
export type GardenHead = { id: string; projectId: string; title: string } & {
  need?: { reason: string; detail?: string };
  // Since when it waits.
  at?: string;
};

export function gardenHead(projectId: string, data: Snapshot): GardenHead {
  const { look, toDecide } = gardenOf(projectId, data);
  const [first] = toDecide;
  const stopped = look?.state.kind === "stopped" ? look.state : undefined;
  return {
    ...{ id: projectId, projectId, title: gardenTitle },
    ...(first
      ? {
          need: { reason: `${counted(toDecide.length, "cleanup")} to decide` },
          at: "at" in first.state ? first.state.at : undefined,
        }
      : stopped && {
          need: { reason: "The look stopped", detail: stopped.reason },
          at: stopped.at,
        }),
  };
}

export const gardenEntry = (value: GardenHead): Entry => ({
  kind: "Garden",
  value,
});

// The projects where the owner has to decide, one line for each.
export const gardenHeads = (data: Snapshot) =>
  [
    ...new Set(
      [...(data.garden?.cleanups ?? []), ...(data.garden?.looks ?? [])].map(
        (x) => x.projectId,
      ),
    ),
  ]
    .map((id) => gardenHead(id, data))
    .filter((head) => head.need);

export const gardenQueue = (data: Snapshot): QueueItem[] =>
  gardenHeads(data).map((head) => ({
    ...{ entry: gardenEntry(head), tone: "waiting" },
    reason: head.need!.reason,
  }));

// Who does an accepted cleanup, and how far it is.
export const cleanerOf = (value: GardenCleanup, data: Snapshot) =>
  writerOf(asCleanupLesson(value), data);

// Why the Gardener cannot look now. Undefined without a reason.
export function gardenHolds(project: DuckyProject, data: Snapshot) {
  const { cleanups, look, toDecide } = gardenOf(project.id, data);
  if (!gardenerOf(data.bots, project.sourceId)) return noGardener;
  if (look?.state.kind === "working")
    return "The Gardener already looks at this project.";
  if (toDecide.length) return "Decide about the last cleanups first.";
  for (const cleanup of cleanups) {
    const lesson = asCleanupLesson(cleanup);
    const reason = unwritten(lesson, data);
    if (reason)
      return writerOf(lesson, data)!.kind === "works"
        ? stillCleaned.works
        : stillCleaned.left;
  }
}

// What the closed line of the workflow says.
export function gardenLineOf(
  project: DuckyProject,
  data: Snapshot,
): Pick<WorkflowLine, "mark" | "says"> {
  const { after, cleanups, look, toDecide } = gardenOf(project.id, data);
  switch (look?.state.kind) {
    case "waiting":
      return { mark: "on", says: "Waits to start" };
    case "working":
      return { mark: "on", says: "The Gardener looks" };
    case "stopped":
      return { mark: "you", says: "Stopped" };
  }
  if (toDecide.length)
    return { mark: "you", says: `${toDecide.length} to decide` };
  const kinds = cleanups.map((c) => cleanerOf(c, data)?.kind);
  if (kinds.includes("ended"))
    return { mark: "you", says: "Not in the project yet" };
  if (kinds.includes("works"))
    return { mark: "on", says: "An agent does a cleanup" };
  if (!gardenerOf(data.bots, project.sourceId))
    return { mark: "off", says: "Nobody" };
  return after === undefined
    ? { mark: "off", says: "When you ask" }
    : { mark: "on", says: `After ${after} merges` };
}

// The open work that changes a file of this cleanup.
export function workOn(
  { places }: Pick<GardenCleanup, "places">,
  { work }: Pick<OpenWork, "work">,
) {
  const files = new Set(places.map((p) => p.file));
  return work.filter((w) => w.files.some((f) => files.has(f)));
}

// The cleanup as the launch form sees it, because its form is the one of the accepted rules.
export function withCleanup(data: Snapshot, asked: Lesson): Snapshot {
  const now = data.garden?.cleanups.find((c) => c.id === asked.id);
  const { list, weekly } = data.lessons ?? { list: [], weekly: [] };
  return {
    ...data,
    lessons: {
      weekly,
      list: [
        now
          ? asCleanupLesson(now)
          : { ...asked, state: { kind: "working" as const } },
        ...list,
      ],
    },
  };
}

// What Ducky knows once it accepted a request.
export function withGarden(data: Snapshot, request: GardenRequest): Snapshot {
  const { cleanups, looks, starts } = data.garden ?? empty;
  const at = new Date().toISOString();
  const change = (
    id: string,
    next: (value: GardenCleanup) => Partial<GardenCleanup>,
  ): Snapshot => ({
    ...data,
    garden: {
      ...{ looks, starts },
      cleanups: cleanups.map((c) => (c.id === id ? { ...c, ...next(c) } : c)),
    },
  });
  switch (request.type) {
    case "look":
      return data;
    case "starts": {
      const { after, projectId } = request;
      const others = starts.filter((s) => s.projectId !== projectId);
      return {
        ...data,
        garden: {
          ...{ looks, cleanups },
          starts: after === null ? others : [...others, { projectId, after }],
        },
      };
    }
    case "change": {
      const { rule, what } = request;
      return change(request.id, (c) => ({
        what: what.trim(),
        rule: c.rule && { ...c.rule, text: rule?.trim() ?? c.rule.text },
      }));
    }
    case "refuse":
      return change(request.id, (c) =>
        request.refused
          ? {
              refused: { at, places: c.places.length },
              state: { kind: "closed", at },
            }
          : { refused: undefined, state: { kind: "proposed", at } },
      );
    case "close":
      return {
        ...data,
        garden: {
          ...{ cleanups, starts },
          looks: looks.filter((l: GardenLook) => l.id !== request.id),
        },
      };
    case "reopen":
      return change(request.id, () => ({ state: { kind: "proposed", at } }));
    case "leave":
      return change(request.id, () => ({ state: { kind: "closed", at } }));
  }
}

export function gardenNotice(request: GardenRequest) {
  switch (request.type) {
    case "look":
      return "The Gardener looks at the project";
    case "starts":
      return request.after === null
        ? "It looks only when you ask"
        : `It looks after ${request.after} merges`;
    case "change":
      return "Cleanup saved";
    case "refuse":
      return request.refused
        ? "Cleanup refused"
        : "The cleanup waits for you again";
    case "close":
      return "Closed";
    case "reopen":
      return "The cleanup waits for you again";
    case "leave":
      return "Cleanup left";
  }
}
