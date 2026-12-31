import { clickOn } from "./clicked.ts";
import { type Line } from "./stage-line.ts";
import { linesOf } from "./stage-lines.ts";
import {
  dismissedOf,
  idOf,
  type Need,
  needsOf,
  type Now,
  restOf,
} from "./stage-now.ts";
import { type Part, pathOf } from "./stage-path.ts";
import { type Subject } from "./stage-subject.ts";
import { silenceOf, type Words, wordsOf } from "./stage-words.ts";
import { taskState } from "./work.ts";

export type Stage = {
  id: string;
  // With the workflow that the card is about, if it is an earlier one.
  subject: Subject;
  now: Now;
  words: Words;
  // Why the words can be old.
  silence?: string;
  // The card needs the owner.
  needed: boolean;
  // The list says "Ready", although there is something else to say first.
  free: boolean;
  // What else needs the owner, and a workflow that they dismissed but can still answer.
  others: Need[];
  path?: Part[];
  lines: Line[];
};

// `chosen` is the need that the owner took from the others. `unsent` says if a text of the
// owner about this work is on no card, and was not sent. `short` leaves the lines out, for
// a list.
export function stageOf(
  about: Subject,
  {
    chosen,
    short = false,
    unsent = false,
  }: { chosen?: string; short?: boolean; unsent?: boolean } = {},
): Stage {
  const needs = needsOf(about);
  const ready = dismissedOf(about, needs);
  const need = [...needs, ...ready].find((n) => n.id === chosen) ?? needs[0];
  const now = need?.now ?? restOf(about);
  const subject = now.kind === "run" ? { ...about, run: now.run } : about;
  const path = pathOf(subject, now, need);
  const { busy, task, taskId, view } = subject;
  // What the owner did here, until the lists show what it changed.
  const click = clickOn(
    [idOf(now), ...(taskId ? ["Task:" + taskId] : [])],
    view,
  );
  return {
    ...{ now, path, subject, id: idOf(now) },
    words: click
      ? { label: click.label, tone: click.tone }
      : wordsOf(now, subject, need),
    silence: silenceOf(now, subject),
    needed: !!need,
    free:
      !click &&
      now.kind !== "start" &&
      !!task &&
      taskState(task, view, busy)?.kind === "ready",
    others: [...needs, ...ready].filter(
      (n) => n !== need && n.id !== idOf(now),
    ),
    lines: short ? [] : linesOf(subject, now, path, unsent),
  };
}
