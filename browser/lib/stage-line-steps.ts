import { joined, type Said } from "./stage-line.ts";
import { isDone } from "./stage-path.ts";
import { live, type Subject } from "./stage-subject.ts";
import { runWords } from "./stage-words.ts";

export function stepsLine(subject: Subject): Said {
  const { overview, run } = subject;
  if (!run) return;
  const { label, tone } = runWords(run, overview);
  const done = run.steps.filter((s) => isDone(run, s)).length;
  return {
    result: joined([label, `${done} of ${run.steps.length} done`]),
    tone: live(subject) ? tone : undefined,
  };
}
