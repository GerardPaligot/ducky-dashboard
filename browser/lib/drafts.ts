import { useState } from "react";
import { answerable } from "../../shared/blocked.ts";
import { lastCheck } from "../../shared/final.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { finalAnswer } from "../../shared/workflows-runs.ts";
import { answerableDesigner } from "../../shared/state/blocked.ts";
import { stored } from "./connection.ts";
import { type Asker, type Now } from "../../shared/state/stage-now.ts";
import { type Subject } from "../../shared/state/stage-subject.ts";

// What the owner wrote for one question, until it is sent. `check` is the final check or
// the blocked agent that asks, or the result, and `events` how many it had then. `part` is the
// place of the question, when the agent has several, or of the field of a result.
export type Draft = {
  check: string;
  events: number;
  part?: number;
  text: string;
};

// What the owner wrote with "Not what I meant". `at` is the goal that they read. Without it,
// the field is closed.
export type GoalDraft = { at?: string; text: string };

type Question = Pick<Draft, "check" | "events">;

const isDesign = (asker: Asker): asker is ShownDesign => "designer" in asker;

const isResult = (asker: Asker): asker is ShownCompletion => "events" in asker;

// The fields of a result: the comment on its task, and what its agent has to do. Its card
// shows one at a time.
export const resultFields = { comment: 0, send: 1 };

export type ResultField = keyof typeof resultFields;

// The first one goes once the Chief of Staff looks because the owner did not answer. What the
// owner writes is still for the same question.
const eventsIn = ({ at, events, later }: Block): Block["events"] =>
  later?.passed ? [{ kind: "asked", at, reason: "" }, ...events] : events;

// What the card of a workflow, of a design or of a result has fields for.
export function questionOf(asker: Asker): Question | undefined {
  if (isResult(asker)) return { check: "result", events: asker.events.length };
  const block = (
    isDesign(asker) ? answerableDesigner(asker) : answerable(asker)
  )?.block;
  if (block) return { check: block.id, events: eventsIn(block).length };
  if (isDesign(asker)) return;
  const last =
    finalAnswer(asker) && !asker.dismissed ? lastCheck(asker) : undefined;
  return last && { check: last.requestId, events: last.events.length };
}

// The one of a card.
const askerOf = (now: Now) =>
  now.kind === "run"
    ? now.run
    : now.kind === "design"
      ? now.design
      : now.kind === "result"
        ? now.completion
        : undefined;

const isFor = (draft: Draft, question?: Question) =>
  draft.check === question?.check && draft.events === question.events;

// The lists have only the start of a long text.
const isSame = (kept: string, text: string) =>
  kept === text || (kept.endsWith("…") && text.startsWith(kept.slice(0, -1)));

function eventsOf(asker: Asker, check: string) {
  if (isResult(asker)) return asker.events;
  const checks = isDesign(asker) ? [] : (asker.checks ?? []);
  return (
    checks.find((c) => c.requestId === check)?.events ??
    asker.blocks?.filter((b) => b.id === check).flatMap(eventsIn) ??
    []
  );
}

function wasSent(asker: Asker, { check, events, part = 0, text }: Draft) {
  const written = text.trim();
  return eventsOf(asker, check)
    .slice(events)
    .some(
      (e) =>
        ("text" in e &&
          (("answers" in e && e.answers?.[part]) || e.text) === written) ||
        (e.kind === "approved" && isSame(e.comment.trim(), written)),
    );
}

// A result has the ID of the launch that a workflow can have too.
const idOf = (asker: Asker) => (isResult(asker) ? "result." : "") + asker.id;

const nameOf = (id: string) => stored("answers." + id);

// This tab of the browser keeps what the owner wrote, and never puts it in the field of
// another question.
export function useDrafts() {
  const [written, setWritten] = useState<Record<string, Draft[]>>({});
  const [corrections, setCorrections] = useState<Record<string, GoalDraft>>({});
  const ofGoal = (id: string): GoalDraft =>
    corrections[id] ??
    JSON.parse(sessionStorage.getItem(stored("goal." + id)) ?? '{"text":""}');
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
  return {
    ofGoal,
    writeGoal(id: string, draft: GoalDraft) {
      setCorrections((old) => ({ ...old, [id]: draft }));
      const name = stored("goal." + id);
      if (draft.text.trim())
        sessionStorage.setItem(name, JSON.stringify(draft));
      else sessionStorage.removeItem(name);
    },
    // The texts about a goal that the screen does not show any more.
    leftGoals: ({ goal, goals }: Pick<Subject, "goal" | "goals">) =>
      goals.flatMap(({ corrections, id }) => {
        const text = ofGoal(id).text.trim();
        return id === goal?.id ||
          !text ||
          corrections.some((c) => c.text === text)
          ? []
          : [{ check: id, events: 0, text }];
      }),
    // The text of each field, by its place. Undefined as long as it has what Ducky put
    // there.
    of(asker: Asker) {
      const texts: (string | undefined)[] = [];
      for (const draft of all(asker))
        if (isFor(draft, questionOf(asker)))
          texts[draft.part ?? 0] = draft.text;
      return texts;
    },
    write(asker: Asker, text?: string, part = 0) {
      const question = questionOf(asker);
      if (!question) return;
      keep(asker, [
        ...all(asker).filter(
          (d) => !(isFor(d, question) && (d.part ?? 0) === part),
        ),
        ...(text === undefined ? [] : [{ ...question, part, text }]),
      ]);
    },
    // The texts for a question that no card has any more.
    left(asker: Asker, now: Now) {
      const shown = askerOf(now);
      return unsent(asker).filter(
        (d) =>
          !isFor(d, questionOf(asker)) &&
          !(shown && isFor(d, questionOf(shown))),
      );
    },
    remove: (asker: Asker, draft: Draft) =>
      keep(
        asker,
        all(asker).filter((d) => !(isFor(d, draft) && d.part === draft.part)),
      ),
    isUnsent: (asker: Asker) =>
      unsent(asker).some((d) => isFor(d, questionOf(asker))),
  };
}

export type Drafts = ReturnType<typeof useDrafts>;
