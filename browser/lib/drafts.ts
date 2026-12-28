import { useState } from "react";
import { askingBlock } from "../../shared/blocked.ts";
import { lastCheck } from "../../shared/final.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { finalAnswer } from "../../shared/workflows.ts";
import { stored } from "./connection.ts";
import { type Now } from "./stage.ts";

// What the owner wrote for one question, until it is sent. `check` is the final check or
// the blocked agent that asks, and `events` how many it had then.
export type Draft = { check: string; events: number; text: string };

type Question = Omit<Draft, "text">;

// What the card of a workflow has a field for.
export function questionOf(run: ShownRun): Question | undefined {
  const block = askingBlock(run)?.block;
  if (block) return { check: block.id, events: block.events.length };
  const last = finalAnswer(run) && !run.dismissed ? lastCheck(run) : undefined;
  return last && { check: last.requestId, events: last.events.length };
}

const isFor = (draft: Draft, question?: Question) =>
  draft.check === question?.check && draft.events === question.events;

const wasSent = ({ blocks = [], checks = [] }: ShownRun, draft: Draft) => {
  const events =
    checks.find((c) => c.requestId === draft.check)?.events ??
    blocks.find((b) => b.id === draft.check)?.events ??
    [];
  return events
    .slice(draft.events)
    .some((e) => "text" in e && e.text === draft.text.trim());
};

const nameOf = (runId: string) => stored("answers." + runId);

// This tab of the browser keeps what the owner wrote, and never puts it in the field of
// another question.
export function useDrafts() {
  const [written, setWritten] = useState<Record<string, Draft[]>>({});
  const all = ({ id }: ShownRun): Draft[] =>
    written[id] ?? JSON.parse(sessionStorage.getItem(nameOf(id)) ?? "[]");
  const unsent = (run: ShownRun) =>
    all(run).filter((d) => d.text.trim() && !wasSent(run, d));
  function keep(run: ShownRun, drafts: Draft[]) {
    setWritten((old) => ({ ...old, [run.id]: drafts }));
    sessionStorage.setItem(
      nameOf(run.id),
      JSON.stringify(drafts.filter((d) => d.text.trim() && !wasSent(run, d))),
    );
  }
  return {
    // Undefined as long as the field has what Ducky put there.
    of: (run: ShownRun) =>
      all(run).find((d) => isFor(d, questionOf(run)))?.text,
    write(run: ShownRun, text?: string) {
      const question = questionOf(run);
      if (!question) return;
      keep(run, [
        ...all(run).filter((d) => !isFor(d, question)),
        ...(text === undefined ? [] : [{ ...question, text }]),
      ]);
    },
    // The texts for a question that no card has any more.
    left: (run: ShownRun, now: Now) =>
      unsent(run).filter(
        (d) =>
          !isFor(d, questionOf(run)) &&
          !(now.kind === "run" && isFor(d, questionOf(now.run))),
      ),
    remove: (run: ShownRun, draft: Draft) =>
      keep(
        run,
        all(run).filter((d) => !isFor(d, draft)),
      ),
    isUnsent: (run: ShownRun) =>
      unsent(run).some((d) => isFor(d, questionOf(run))),
  };
}

export type Drafts = ReturnType<typeof useDrafts>;
