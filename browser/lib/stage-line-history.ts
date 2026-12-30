import { sameGoal } from "../../shared/goals.ts";
import { designEvents } from "./designs.ts";
import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { events, since } from "./work.ts";

export const historyOf = ({ agents, prs, view }: Subject) =>
  events({ ...view, agents, prs });

// What the bots of a task understood, and what the owner answered, the latest first.
export const goalEvents = ({ goals }: Pick<Subject, "goals">) =>
  goals
    .flatMap(({ corrections, goals: said, id }) => [
      ...said.map((goal, i) => ({
        ...{ at: goal.at, key: id + " goal " + i, goal },
        label: !i
          ? "The bot said its goal"
          : sameGoal(goal, said[i - 1])
            ? "The bot said the same goal again"
            : "The bot changed its goal",
      })),
      ...corrections.map(({ at, failed, text }, i) => ({
        ...{ at, key: id + " correction " + i, goal: undefined, text },
        label: failed
          ? "Not what you meant. The bot did not get your words"
          : "Not what you meant",
      })),
    ])
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

export function historyLine(subject: Subject): Said {
  const { design } = subject;
  const [last] = [
    ...historyOf(subject).slice(0, 1),
    ...(design ? designEvents(design).slice(0, 1) : []),
    ...goalEvents(subject).slice(0, 1),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return last && { result: `Last change ${since(last.at)}` };
}
