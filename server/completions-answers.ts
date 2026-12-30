// How the agent of a task and its check answer, for one whose answer Ducky cannot read.
import { howToAsk } from "../shared/asking.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import {
  resultLimit,
  type CompletionEvent,
} from "../shared/schema/completions.ts";

export const howToEnd = {
  finished: { answer: "finished", result: "…", comment: "<link>" },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", recommend: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    `\`result\` has at most ${resultLimit} characters, and each other text ${reasonLimit}.`,
    "`comment` is only for a result that you already wrote on the task, because you were told to. Leave it out otherwise.",
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself and go on.",
  ],
};

export const howToJudge = {
  send: "One of these as JSON, once.",
  complete: { answer: "complete", reason: "…" },
  back: { answer: "back", reason: "…" },
  keep: { answer: "keep", reason: "…", until: "2030-01-31" },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ question: "…", reason: "…" },
    recommend: { do: "complete or send", message: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    `Each text has at most ${reasonLimit} characters.`,
    "`until` is optional. In recommend, `message` is only with send.",
    "Ducky refuses ask without one of the reasons in `because`.",
  ],
};

// What the agent of a check reads about the time before a result. It compares the result with
// the task, so a correction of a goal is not there.
export const earlierOf = (events: CompletionEvent[]) =>
  events.flatMap((e) => {
    switch (e.kind) {
      case "finished":
        return [{ what: "result", text: e.result }];
      case "question":
        return [{ what: "question of the agent", text: e.question }];
      case "judged":
        return [{ what: `check: ${e.answer}`, text: e.reason }];
      case "sent":
        return e.about
          ? []
          : [
              {
                what: e.by === "you" ? "from the owner" : "sent back",
                text: e.text,
              },
            ];
      default:
        return [];
    }
  });
