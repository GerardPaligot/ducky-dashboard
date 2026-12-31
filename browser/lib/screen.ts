import { type LineId } from "../../shared/state/stage-line.ts";

// What the screen of a task remembers while a dialog takes its place.

// A link to a line. Each click makes a new one.
export type Linked = { line?: LineId };

// What had the focus: in a line, or in the card.
type Place = {
  line?: LineId;
  text: string;
  // Which one of those with this text.
  index: number;
};

export type Kept = {
  // The task, or the workflow without one.
  id: string;
  opened: LineId[];
  more: boolean;
  // The need that the owner took as the card.
  chosen?: string;
  // The last link that it followed.
  linked?: Linked;
  place?: Place;
};

const controls = "summary, button, a, input, select, textarea";

const textOf = (element: Element) =>
  element.getAttribute("aria-label") ?? element.textContent ?? "";

const lineOf = (element: Element) =>
  element.closest<HTMLElement>("[data-line]");

const sameIn = (part: Element, text: string) =>
  [...part.querySelectorAll<HTMLElement>(controls)].filter(
    (c) => textOf(c) === text,
  );

export function placeIn(element: Element): Place {
  const line = lineOf(element);
  const text = textOf(element);
  const part = line ?? element.closest(".task-now");
  return {
    line: line?.dataset.line as LineId | undefined,
    text,
    index: part ? sameIn(part, text).findIndex((c) => c === element) : 0,
  };
}

// Gives the focus back to the same control, or to the line or the card where it was.
export function focusIn(screen: HTMLElement, { index, line, text }: Place) {
  const part =
    (line && screen.querySelector<HTMLElement>(`[data-line=${line}]`)) ||
    screen.querySelector<HTMLElement>(".task-now")!;
  const all = sameIn(part, text).filter((c) => c.checkVisibility());
  const same = all[index] ?? all[0];
  const found = same ?? part.querySelector<HTMLElement>("summary") ?? part;
  (line || same ? found : part).focus();
}
