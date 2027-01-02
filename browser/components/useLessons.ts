import { useEffect, useState } from "react";
import { type Lesson, type LessonRule } from "../../shared/schema/lessons.ts";
import { stored } from "../lib/connection.ts";
import { lessonNotice } from "../../shared/state/lessons.ts";
import { useChange } from "./useChange.ts";

export type LessonChange = ReturnType<typeof useLessonChange>;

// Changes what a project learns from its reviews.
export function useLessonChange(projectId: string) {
  const { now, ...change } = useChange("lesson", projectId, lessonNotice);
  return {
    lesson: now.lessons?.list.find((l) => l.projectId === projectId),
    weekly: !!now.lessons?.weekly.includes(projectId),
    ...change,
  };
}

type Texts = Record<string, string>;

// The texts that the owner changed and did not save, by the ID of the rule. This tab of the
// browser keeps them, so another page or a reload does not lose them.
export function useTexts({ id, rules }: Pick<Lesson, "id" | "rules">) {
  const name = stored("rules." + id);
  const [texts, setTexts] = useState<Texts>(() =>
    JSON.parse(sessionStorage.getItem(name) ?? "{}"),
  );
  useEffect(
    () => sessionStorage.setItem(name, JSON.stringify(texts)),
    [name, texts],
  );
  const isChanged = ({ id, text }: LessonRule) =>
    texts[id] !== undefined && texts[id].trim() !== text;
  return {
    textOf: ({ id, text }: LessonRule) => texts[id] ?? text,
    write: ({ id, text: known }: LessonRule, text: string) =>
      setTexts(({ [id]: _, ...others }) =>
        text === known ? others : { ...others, [id]: text },
      ),
    // What was written since `sent` still waits.
    saved: ({ id }: LessonRule, sent: string | undefined) =>
      setTexts((old) => {
        const { [id]: text, ...others } = old;
        return text === sent ? others : old;
      }),
    isChanged,
    // The numbers of the rules whose text is not saved.
    unsaved: rules.flatMap((rule, i) => (isChanged(rule) ? i + 1 : [])),
  };
}
