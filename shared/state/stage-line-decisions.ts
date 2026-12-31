import { lastCheck } from "../../shared/final.ts";
import { type CompletionEvent } from "../../shared/schema/completions.ts";
import { answersOf, blocksOf } from "./blocked.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";

export function decisionsLine(subject: Subject, unsent: boolean): Said {
  const { completion, earlier, run, talk } = subject;
  const checks = run?.checks ?? [];
  const blocks = blocksOf(subject);
  if (unsent) return { result: "Text that was not sent", tone: "waiting" };
  const asked = talk?.actions.length ?? 0;
  const ends = [...(completion ? [completion] : []), ...earlier].flatMap(
    (c) => c.events,
  );
  const times = (kind: CompletionEvent["kind"]) =>
    ends.filter((e) => e.kind === kind).length;
  const results = times("finished");
  const evaluations = times("evaluated");
  const questions = times("question");
  const looks = times("judged");
  if (!checks.length && !blocks.length && !asked && !ends.length) return;
  const made = lastCheck({ checks })?.answer?.decisions?.length ?? 0;
  const alone = answersOf(blocks);
  return {
    result: joined([
      !!results && counted(results, "result"),
      !!evaluations && counted(evaluations, "evaluation"),
      !!looks && counted(looks, "check") + " of it",
      !!questions && counted(questions, "question") + " of its agent",
      !!ends.length && !results && !evaluations && !questions && "No result",
      !!made && counted(made, "decision"),
      !!checks.length && counted(checks.length, "final check"),
      !!alone && counted(alone, "answer") + " to an agent",
      !!blocks.length && !alone && "An agent stopped early",
      !!asked && counted(asked, "request") + " in the conversation",
    ]),
  };
}
