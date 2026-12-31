import { askingBlock } from "../../shared/blocked.ts";
import { completionOf, describeCompletion } from "../../shared/completions.ts";
import {
  asksOwner,
  designItem,
  isOpen,
  needsReview,
} from "../../shared/designs.ts";
import { planItem } from "../../shared/plans.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import {
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type UsualTime } from "../../shared/schema/step-times.ts";
import { isLate } from "../../shared/step-times.ts";
import { askedByDesigner } from "./blocked.ts";
import { timeText } from "./results.ts";
import { isLanded } from "./stage-subject.ts";
import { designOf, runOf } from "./work.ts";

// What a row or a card says about the time of the present step. `data` is always the
// overview, because only it has the times.

const minute = 60_000;

// The shortest scale, so that a list of short steps does not look slow.
const leastScale = 30 * minute;

export type About = {
  taskId?: string;
  // The workflow, for a work without a task.
  workId?: string;
  // `needsYou` when the owner has something to do about it.
  step?: { plan: ShownRoadmap; step: ShownStep; needsYou: boolean };
};

export type StepTime =
  | {
      kind: "work";
      id: string;
      use: ProfileId;
      botId?: string;
      ms: number;
      usual?: UsualTime;
      late: boolean;
    }
  | { kind: "wait"; since: string; you: boolean };

export type WorkTime = Extract<StepTime, { kind: "work" }>;
export type WaitTime = Extract<StepTime, { kind: "wait" }>;

const workingOn = ({ taskId, workId }: About, { times }: Snapshot) =>
  (times?.working ?? []).filter((w) =>
    taskId ? w.taskId === taskId : !!workId && w.runId === workId,
  );

// The one that is the latest compared with its usual time first, then those without one.
export function worksOf(about: About, data: Snapshot, now: number): WorkTime[] {
  const share = ({ ms, usual }: WorkTime) =>
    usual ? ms / Math.max(usual.to, 1) : 0;
  return workingOn(about, data)
    .filter((w) => !w.waitsSince)
    .map(({ asked, botId, id, startedAt, usual, use }): WorkTime => {
      const ms = Math.max(0, now - Date.parse(startedAt) - asked);
      return {
        ...{ kind: "work", id, use, botId, ms, usual },
        late: isLate(ms, usual),
      };
    })
    .sort((a, b) => share(b) - share(a) || b.ms - a.ms);
}

// Since when it waits, by the first reason that applies.
export function waitOf(about: About, data: Snapshot): WaitTime | undefined {
  const { step: place, taskId, workId } = about;
  const { activity = [], completions, plans, times, workflows } = data;
  const wait = (since: string | undefined, you: boolean) =>
    since ? ({ kind: "wait", since, you } as const) : undefined;
  const saidAt = (item: string) => activity.find((a) => a.item === item)?.at;

  const asked = workingOn(about, data).flatMap((w) => w.waitsSince ?? []);
  if (asked.length) return wait(asked.sort()[0], true);

  const drawn = taskId ? designOf(taskId, data) : undefined;
  const design = drawn && isOpen(drawn) ? drawn : undefined;
  const last = taskId
    ? runOf(taskId, data)
    : workflows?.runs.find((r) => r.id === workId);
  // An open design took the place of the earlier workflow.
  const run =
    last && !last.dismissed && !isLanded(last) && !design ? last : undefined;
  const asking =
    (run && askingBlock(run)) ?? (design && askedByDesigner(design));
  if (asking) return wait(asking.block.at, true);

  const result = taskId ? completionOf(completions, taskId) : undefined;
  if (result && describeCompletion(result).needsYou)
    return wait(result.events.at(-1)?.at ?? result.createdAt, true);

  if (design && (asksOwner(design) || needsReview(design)))
    return wait(saidAt(designItem(design.id)), true);

  const held = run && times?.waits.find((w) => w.runId === run.id);
  if (held) return wait(held.since, held.for === "you");

  if (place?.plan.state.kind === "running") {
    const { needsYou, step } = place;
    const { state, stateAt } = step;
    switch (state.kind) {
      case "waiting":
        // A step that never changed waits since the approval.
        return wait(
          state.queue?.since ?? stateAt ?? place.plan.state.at,
          false,
        );
      case "stopped":
      case "unconfirmed":
      case "held":
        return wait(stateAt, true);
      case "ready":
        return wait(stateAt, needsYou);
    }
  }

  if (design?.queue) return wait(design.queue.since, false);

  const planned = taskId
    ? plans?.list.find((p) => p.request.taskId === taskId)
    : undefined;
  if (!planned) return;
  const { createdAt, id, state } = planned;
  return state.kind === "waiting"
    ? wait(state.queue?.since ?? createdAt, false)
    : wait(saidAt(planItem(id)), true);
}

// For the card: what waits for the owner, and each one that works.
export function timesOf(about: About, data: Snapshot, now: number): StepTime[] {
  const wait = waitOf(about, data);
  const works = worksOf(about, data, now);
  return wait && (wait.you || !works.length) ? [wait, ...works] : works;
}

// For a row, which has one of them.
export const timeOf = (
  about: About,
  data: Snapshot,
  now: number,
): StepTime | undefined => timesOf(about, data, now)[0];

// How long the bars of a list are, so that the owner can compare them.
export const scaleOf = (abouts: About[], data: Snapshot) =>
  Math.max(
    leastScale,
    ...abouts.flatMap((about) =>
      workingOn(about, data).flatMap((w) => w.usual?.to ?? []),
    ),
  );

// Only whole minutes, so that it never says more than the time so far.
export const lengthText = (ms: number) =>
  timeText(ms < minute ? 1 : Math.floor(ms / minute) * minute);

function limitsOf({ from, to }: UsualTime) {
  const [least, most] = [from, to].map((ms) => Math.round(ms / minute));
  const last = Math.max(1, most);
  return least < 1
    ? { most: `up to ${timeText(last * minute)}` }
    : least === last
      ? { most: `about ${timeText(last * minute)}` }
      : last < 60
        ? { least: String(least), most: String(last), unit: " min" }
        : { least: timeText(least * minute), most: timeText(last * minute) };
}

export function usualText(usual: UsualTime) {
  const { least, most } = limitsOf(usual);
  return "usually " + (least ? `${least}–${most}` : most);
}

// One sentence, because a bar says nothing to a screen reader.
export function spokenText({ late, ms, usual }: WorkTime, name: string) {
  const so = `${name}: ${lengthText(ms).toLowerCase()} so far`;
  if (!usual) return so + ".";
  const { least, most, unit = "" } = limitsOf(usual);
  return `${so}, usually ${least ? `${least} to ${most}${unit}` : most}.${late ? " Longer than usual." : ""}`;
}

export const waitText = ({ since, you }: WaitTime, now: number) =>
  `Waiting for ${you ? "you for " : ""}${lengthText(now - Date.parse(since)).toLowerCase()}`;
