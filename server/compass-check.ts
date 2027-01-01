// What Ducky checks in the proposals of an agent before the owner sees them.
import { randomUUID } from "node:crypto";
import { codeOf } from "../services/index.ts";
import { compassKinds } from "../shared/compass.ts";
import { resultItem } from "../shared/completions.ts";
import { leakIn, sameWords, type HiddenTitle } from "../shared/lessons.ts";
import { pullAt } from "../shared/links.ts";
import { roadmapItem } from "../shared/roadmaps.ts";
import {
  compassLimits,
  type CompassAnswer,
  type CompassFields,
  type CompassKind,
  type CompassLine,
  type CompassSource,
  type RefusedLine,
} from "../shared/schema/compass.ts";
import { runItem } from "../shared/workflows-words.ts";
import { enough, type ChoiceEngine } from "./choices.ts";
import { type ProjectFiles } from "./compass-files.ts";

export const howToPropose = {
  send: 'JSON: {"principles":[…],"goals":[…],"questions":[…]}. Each list can be empty.',
  principle: {
    change: '"new" or "changed", which keeps the name',
    name: "Offline first",
    ...{ when: "…", choose: "…", over: "…", cost: "…" },
    sources: [{ choice: "<id>" }, { comment: 1, pull: 2 }],
  },
  goal: {
    ...{ change: '"new" or "changed"', name: "Fast start" },
    ...{ for: "the whole project, or one part", measure: "…" },
    command: "the exact command",
    today: {
      ...{ number: 840, unit: "ms", printed: "what the command printed" },
      or: { notMeasured: "why", next: "the smallest step to measure it" },
    },
    ...{ guard: "what must not get worse", sources: [] },
  },
  removed: { change: "removed", name: "…", sources: [{ choice: "<id>" }] },
  question: { situation: "…", options: ["…", "…"] },
  rules: [
    `At most ${compassLimits.principles} principles, ${compassLimits.goals} goals and ${compassLimits.questions} questions. A name has ${compassLimits.name} characters at most and no brackets, and each other field ${compassLimits.field}.`,
    `A comment of the owner that you name counts as a decision, and one of another person does not. With ${enough} decisions of the owner together, any source can show a principle.`,
    "Ducky makes the links, and says which principle comes from one decision only.",
    "Never send a target.",
  ],
};

// The page of a decision that has no pull request. An answer to a question has none: the
// proposal shows all of it.
function itemOf(choice: string, runId?: string) {
  if (runId) return runItem(runId);
  const [kind, id] = choice.split(":");
  return kind === "completion" || kind === "evaluation"
    ? resultItem(id)
    : kind === "plan"
      ? roadmapItem(id)
      : undefined;
}

type SentLine = CompassAnswer[CompassKind][number];

type Problem = { at: string; problem: string };

type PrinciplesFrom = "all" | "answers" | "none";

// Which sources can show a principle. The answers of the owner to questions are apart.
export const principlesFrom = (
  decisions: number,
  answered: number,
): PrinciplesFrom =>
  decisions >= enough ? "all" : answered ? "answers" : "none";

const comparedWith = (fields: CompassFields) =>
  Object.entries(fields)
    // Its date changes each time.
    .filter(([key]) => key !== "today")
    .map(([, value]) => value)
    .join(" ");

const today = () => new Date().toISOString().slice(0, 10);

const fieldsOf = (line: SentLine, before?: CompassFields): CompassFields => {
  if (line.change === "removed") return before ?? {};
  if ("choose" in line) {
    const { choose, cost, over, when } = line;
    return { when, choose, over, cost };
  }
  const { command, guard, measure, today: number } = line;
  const isMissing = "notMeasured" in number;
  return {
    ...{ for: line.for, measure },
    ...(command && { command }),
    today: isMissing
      ? `Not measured: ${number.notMeasured}`
      : `${number.number} ${number.unit} on ${today()}`,
    ...(isMissing && { next: number.next }),
    // Only the owner chooses it.
    ...(before?.target && { target: before.target }),
    guard,
  };
};
export function checkAnswer(
  answer: CompassAnswer,
  {
    comments,
    files,
    known,
    refused,
    repository,
    titles,
  }: {
    // Those that a person wrote, as "<pull>:<id>", and whether the owner did.
    comments: Map<string, boolean>;
    files: ProjectFiles;
    known: ReturnType<ChoiceEngine["known"]>;
    refused: RefusedLine[];
    repository: string;
    // What nobody else may read.
    titles: HiddenTitle[];
  },
) {
  const sentAs = (kind: CompassKind): SentLine[] => answer[kind];
  const sent = compassKinds.flatMap(sentAs);
  const problems: Problem[] = [];
  const add = (at: string, problem: string) => problems.push({ at, problem });
  const noLeak = (at: string, words: Record<string, unknown>) => {
    for (const [field, text] of Object.entries(words)) {
      const leak = typeof text === "string" && leakIn(text, titles);
      if (leak) add(`${at}.${field}`, `It has ${leak}. Leave that out.`);
    }
  };
  const isKnown = (s: CompassSource) =>
    "choice" in s
      ? known.has(s.choice)
      : comments.has(`${s.pull}:${s.comment}`);
  const keyOf = (s: CompassSource) =>
    "choice" in s ? s.choice : `${s.pull}:${s.comment}`;
  const isAnswer = (s: CompassSource) =>
    "choice" in s && known.get(s.choice)?.kind === "question";
  const decisions = [...known.values()].filter((c) => c.kind !== "question");
  const named = new Set(
    sent.flatMap((l) =>
      l.sources.map(keyOf).filter((key) => comments.get(key)),
    ),
  );
  const from = principlesFrom(
    decisions.length + named.size,
    known.size - decisions.length,
  );
  const linesOf = (kind: CompassKind): CompassLine[] => {
    const file = files[kind].found;
    const now = file.state === "ready" ? file.lines : [];
    const lines = now.map((line, place): CompassLine => {
      const { fields, name, raw } = line;
      return {
        ...{ id: randomUUID(), name, change: "kept", fields, raw, place },
        ...{ sources: [], single: false },
      };
    });
    sentAs(kind).forEach((line, i) => {
      const at = `${kind}.${i}`;
      const { change, name } = line;
      const place = lines.findIndex((l) => sameWords(l.name, name));
      const before = lines[place];
      const unique = [
        ...new Map(line.sources.map((s) => [keyOf(s), s])).values(),
      ];
      if (
        sentAs(kind)
          .slice(0, i)
          .some((l) => sameWords(l.name, name))
      )
        return add(at + ".name", "An earlier one has this name.");
      if (change === "new" ? before : !before)
        return add(
          at + ".change",
          change === "new"
            ? 'The file has this name already. Use "changed".'
            : "The file has no such name.",
        );
      const fields = fieldsOf(line, before?.fields);
      if (change !== "removed") noLeak(at, { name, ...fields });
      if ("today" in line && "number" in line.today && !line.command)
        add(at + ".command", "Send the command that printed this number.");
      for (const source of unique)
        if (!isKnown(source))
          add(at + ".sources", `Ducky did not give ${keyOf(source)}.`);
      if (kind === "principles") {
        if (!unique.length) add(at + ".sources", "Name what shows it.");
        else if (from === "none")
          add(
            at,
            `There are fewer than ${enough} decisions, so propose no principle. Ask questions instead.`,
          );
        else if (from === "answers" && !unique.every(isAnswer))
          add(
            at + ".sources",
            `There are fewer than ${enough} decisions, so only the answers of the owner to questions can show a principle.`,
          );
      }
      const isRefused = refused.some(
        (r) =>
          r.kind === kind &&
          (r.change === "removed") === (change === "removed") &&
          ((change !== "changed" &&
            r.change !== "changed" &&
            sameWords(r.name, name)) ||
            (change !== "removed" &&
              sameWords(comparedWith(r.fields), comparedWith(fields)))),
      );
      if (isRefused)
        add(at, "The owner refused this in the same words. Leave it out.");
      const next: CompassLine = {
        ...{ id: randomUUID(), name: before?.name ?? name, change, fields },
        ...(before && {
          ...{ before: before.fields, raw: before.raw, place: before.place },
        }),
        sources: unique.map((s) => {
          if ("choice" in s) {
            const { pull, runId } = known.get(s.choice) ?? {};
            const item = itemOf(s.choice, runId);
            const url = pull
              ? pullAt(repository, pull)
              : item && "#open/" + encodeURIComponent(item);
            return { choice: s.choice, pull, url };
          }
          const url = codeOf(repository).pull.comment(
            pullAt(repository, s.pull),
            s.comment,
          );
          return { ...s, url };
        }),
        single: unique.length === 1,
        printed:
          "today" in line && "number" in line.today
            ? line.today.printed
            : undefined,
      };
      if (before) lines[place] = next;
      else lines.push(next);
    });
    return lines;
  };
  const principles = linesOf("principles");
  const goals = linesOf("goals");
  answer.questions.forEach(({ options, situation }, i) =>
    noLeak(`questions.${i}`, {
      situation,
      ...Object.fromEntries(options.map((o, n) => [`options.${n}`, o])),
    }),
  );
  return {
    ...{ lines: { principles, goals }, problems },
    questions: answer.questions.map((q) => ({ id: randomUUID(), ...q })),
  };
}
