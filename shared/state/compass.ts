import {
  type CompassFields,
  type CompassHead,
  type CompassLine,
  type CompassRequest,
} from "../../shared/schema/compass.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type WorkflowLine } from "./workflowLines.ts";
import { writerOf } from "./lessons.ts";
import { type Entry, type QueueItem } from "./work.ts";

export const compassTitle = "Principles and goals";

// Its key is `compassItem`.
export const compassEntry = (value: CompassHead): Entry => ({
  kind: "Compass",
  value: { ...value, id: value.projectId, title: compassTitle },
});

// Why the proposals about the principles need the owner.
export function compassNeed({
  state,
  waits,
}: Pick<CompassHead, "state" | "waits">) {
  if (state === "stopped")
    return {
      reason: "Principles stopped",
      detail: "The agent gave no proposal.",
    };
  if (state !== "proposed") return;
  return waits
    ? { reason: "Principles to decide", detail: `${waits} for you` }
    : {
        reason: "Principles to finish",
        detail: "You decided about each one.",
      };
}

export const compassQueue = ({ compass = [] }: Snapshot): QueueItem[] =>
  compass.flatMap((head) => {
    const need = compassNeed(head);
    return need
      ? [
          {
            ...{ entry: compassEntry(head), tone: "waiting" },
            reason: need.reason,
          },
        ]
      : [];
  });

// The launch of the accepted lines has the form of the rules of the reviews.
export const writerOfCompass = (
  { at, launch, projectId, state }: CompassHead,
  data: Snapshot,
) =>
  state === "applied" && launch
    ? writerOf(
        {
          ...{ projectId, id: projectId, createdAt: at!, rules: [], pulls: [] },
          state: { kind: "applied", at: at!, launch },
        },
        data,
      )
    : undefined;

// What the closed line of the workflow says.
export function compassLineOf(
  head: CompassHead | undefined,
  hasAssistant: boolean,
  data: Snapshot,
): Pick<WorkflowLine, "mark" | "says"> {
  if (head?.test === "writing" || head?.test === "testing")
    return { mark: "on", says: "An agent tests them" };
  switch (head?.state) {
    case "waiting":
    case "working":
      return { mark: "on", says: "An agent reads" };
    case "stopped":
      return { mark: "you", says: "Stopped" };
    case "proposed":
      return {
        mark: "you",
        says: head.waits ? `${head.waits} for you` : "Ready to finish",
      };
    case "applied": {
      const kind = writerOfCompass(head, data)?.kind;
      if (kind === "ended")
        return { mark: "you", says: "Not in the project yet" };
      if (kind === "works") return { mark: "on", says: "An agent writes them" };
    }
  }
  return { mark: "off", says: hasAssistant ? "When you ask" : "Nobody" };
}

// The proposal as the launch form sees it: the page gets no text of it with each refresh, so
// only its state is new.
export function withAccepted(data: Snapshot, asked: Lesson): Snapshot {
  const head = data.compass?.find((c) => c.id === asked.id);
  const state: Lesson["state"] =
    head?.state === "applied" && head.launch
      ? { kind: "applied", at: head.at!, launch: head.launch }
      : head?.state === "proposed"
        ? asked.state
        : { kind: "working" };
  const { list, weekly } = data.lessons ?? { list: [], weekly: [] };
  return {
    ...data,
    lessons: { weekly, list: [{ ...asked, state }, ...list] },
  };
}

// What the owner wrote for a line, without an empty command or target.
export const fieldsToSend = (
  { fields }: Pick<CompassLine, "fields">,
  own: CompassFields = {},
): CompassFields =>
  Object.fromEntries(
    Object.entries({ ...fields, ...own })
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value),
  );

export function compassNotice(request: CompassRequest) {
  switch (request.type) {
    case "propose":
      return "An agent reads what you decided";
    case "decide":
      return request.answer === "accepted"
        ? "Accepted"
        : request.answer === "refused"
          ? "Refused"
          : "Saved";
    case "order":
      return "Order saved";
    case "answer":
      return "Answer saved";
    case "paths":
      return "Files saved";
    case "test":
      return "The test started";
    case "judge":
      return "Saved for the next time";
    case "close":
      return "Closed";
    case "reopen":
      return "The proposals wait for you again";
  }
}
