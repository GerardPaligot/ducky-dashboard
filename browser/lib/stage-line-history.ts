import { designEvents } from "./designs.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { events, since } from "./work.ts";

export const historyOf = ({ agents, prs, view }: Subject) =>
  events({ ...view, agents, prs });

export function historyLine(subject: Subject): Said {
  const { design } = subject;
  const [last] = [
    ...historyOf(subject).slice(0, 1),
    ...(design ? designEvents(design).slice(0, 1) : []),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return last && { result: `Last change ${since(last.at)}` };
}
