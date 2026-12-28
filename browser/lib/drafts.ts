import { useState } from "react";
import { askingBlock } from "../../shared/blocked.ts";
import { isOver } from "../../shared/completions.ts";
import { lastCheck } from "../../shared/final.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { finalAnswer } from "../../shared/workflows.ts";
import { stored } from "./connection.ts";
import { type Now } from "./stage.ts";

// What the owner wrote for one question, until it is sent. `check` is the final check or
// the blocked agent that asks, or the field of a result, and `events` how many it had then.
export type Draft = { check: string; events: number; text: string };

type Question = Omit<Draft, "text">;

// The fields of a result: the comment on its task, and what its agent has to do. Its card
// shows one at a time.
export type ResultField = "comment" | "send";

// What has a field for the owner.
export type Asker = ShownRun | ShownCompletion;

const isRun = (asker: Asker): asker is ShownRun => "steps" in asker;

export const askerOf = (now: Now): Asker | undefined =>
  now.kind === "run"
    ? now.run
    : now.kind === "result"
      ? now.completion
      : undefined;

// What the card has a field for. A workflow asks one question at a time.
export function questionsOf(asker: Asker): Question[] {
  if (!isRun(asker))
    return isOver(asker)
      ? []
      : (["comment", "send"] satisfies ResultField[]).map((check) => ({
          ...{ check, events: asker.events.length },
        }));
  const block = askingBlock(asker)?.block;
  if (block) return [{ check: block.id, events: block.events.length }];
  const last =
    finalAnswer(asker) && !asker.dismissed ? lastCheck(asker) : undefined;
  return last ? [{ check: last.requestId, events: last.events.length }] : [];
}

const isFor = (draft: Draft, question: Question) =>
  draft.check === question.check && draft.events === question.events;

const asks = (draft: Draft, asker?: Asker) =>
  !!asker && questionsOf(asker).some((q) => isFor(draft, q));

// The lists have only the start of a long text.
const isSame = (kept: string, text: string) =>
  kept === text || (kept.endsWith("…") && text.startsWith(kept.slice(0, -1)));

function wasSent(asker: Asker, draft: Draft) {
  const text = draft.text.trim();
  const events = isRun(asker)
    ? (asker.checks?.find((c) => c.requestId === draft.check)?.events ??
      asker.blocks?.find((b) => b.id === draft.check)?.events ??
      [])
    : asker.events;
  return events
    .slice(draft.events)
    .some(
      (e) =>
        ("text" in e && e.text === text) ||
        (e.kind === "approved" && isSame(e.comment.trim(), text)),
    );
}

// A result has the ID of the launch that a workflow can have too.
const idOf = (asker: Asker) => (isRun(asker) ? "" : "result.") + asker.id;

const nameOf = (id: string) => stored("answers." + id);

// This tab of the browser keeps what the owner wrote, and never puts it in the field of
// another question.
export function useDrafts() {
  const [written, setWritten] = useState<Record<string, Draft[]>>({});
  const all = (asker: Asker): Draft[] =>
    written[idOf(asker)] ??
    JSON.parse(sessionStorage.getItem(nameOf(idOf(asker))) ?? "[]");
  const unsent = (asker: Asker) =>
    all(asker).filter((d) => d.text.trim() && !wasSent(asker, d));
  function keep(asker: Asker, drafts: Draft[]) {
    setWritten((old) => ({ ...old, [idOf(asker)]: drafts }));
    sessionStorage.setItem(
      nameOf(idOf(asker)),
      JSON.stringify(drafts.filter((d) => d.text.trim() && !wasSent(asker, d))),
    );
  }
  const question = (asker: Asker, field?: ResultField) =>
    questionsOf(asker).find((q) => !field || q.check === field);
  return {
    // Undefined as long as the field has what Ducky put there.
    of(asker: Asker, field?: ResultField) {
      const asked = question(asker, field);
      return asked && all(asker).find((d) => isFor(d, asked))?.text;
    },
    write(asker: Asker, text?: string, field?: ResultField) {
      const asked = question(asker, field);
      if (!asked) return;
      keep(asker, [
        ...all(asker).filter((d) => !isFor(d, asked)),
        ...(text === undefined ? [] : [{ ...asked, text }]),
      ]);
    },
    // The texts for a question that no card has any more.
    left: (asker: Asker, now: Now) =>
      unsent(asker).filter((d) => !asks(d, asker) && !asks(d, askerOf(now))),
    remove: (asker: Asker, draft: Draft) =>
      keep(
        asker,
        all(asker).filter((d) => !isFor(d, draft)),
      ),
    isUnsent: (asker: Asker) => unsent(asker).some((d) => asks(d, asker)),
  };
}

export type Drafts = ReturnType<typeof useDrafts>;
