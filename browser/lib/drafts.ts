import { useState } from "react";
import { askingBlock } from "../../shared/blocked.ts";
import { lastCheck } from "../../shared/final.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { finalAnswer } from "../../shared/workflows.ts";
import { askedByDesigner } from "./blocked.ts";
import { stored } from "./connection.ts";
import { type Now } from "./stage.ts";

// What the owner wrote for one question, until it is sent. `check` is the final check or
// the blocked agent that asks, and `events` how many it had then. `part` is the place of the
// question, when the agent has several.
export type Draft = {
  check: string;
  events: number;
  part?: number;
  text: string;
};

type Question = Pick<Draft, "check" | "events">;

// Who asks: the workflow of a task, or its design before that.
export type Asker = ShownRun | ShownDesign;

const isDesign = (asker: Asker): asker is ShownDesign => "designer" in asker;

// What the card of a workflow or of a design has fields for.
export function questionOf(asker: Asker): Question | undefined {
  const block = (isDesign(asker) ? askedByDesigner(asker) : askingBlock(asker))
    ?.block;
  if (block) return { check: block.id, events: block.events.length };
  if (isDesign(asker)) return;
  const last =
    finalAnswer(asker) && !asker.dismissed ? lastCheck(asker) : undefined;
  return last && { check: last.requestId, events: last.events.length };
}

// The one of a card.
const askerOf = (now: Now) =>
  now.kind === "run" ? now.run : now.kind === "design" ? now.design : undefined;

const isFor = (draft: Draft, question?: Question) =>
  draft.check === question?.check && draft.events === question.events;

function wasSent(asker: Asker, { check, events, part = 0, text }: Draft) {
  const checks = isDesign(asker) ? [] : (asker.checks ?? []);
  const all =
    checks.find((c) => c.requestId === check)?.events ??
    asker.blocks?.find((b) => b.id === check)?.events ??
    [];
  return all
    .slice(events)
    .some(
      (e) =>
        "text" in e &&
        (("answers" in e && e.answers?.[part]) || e.text) === text.trim(),
    );
}

const nameOf = (id: string) => stored("answers." + id);

// This tab of the browser keeps what the owner wrote, and never puts it in the field of
// another question.
export function useDrafts() {
  const [written, setWritten] = useState<Record<string, Draft[]>>({});
  const all = ({ id }: Asker): Draft[] =>
    written[id] ?? JSON.parse(sessionStorage.getItem(nameOf(id)) ?? "[]");
  const unsent = (asker: Asker) =>
    all(asker).filter((d) => d.text.trim() && !wasSent(asker, d));
  function keep(asker: Asker, drafts: Draft[]) {
    setWritten((old) => ({ ...old, [asker.id]: drafts }));
    sessionStorage.setItem(
      nameOf(asker.id),
      JSON.stringify(drafts.filter((d) => d.text.trim() && !wasSent(asker, d))),
    );
  }
  return {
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
