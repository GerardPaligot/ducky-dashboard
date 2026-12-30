import { useMutation, useMutationState } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  type Lesson,
  type LessonRequest,
  type LessonRule,
} from "../../shared/schema/lessons.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client } from "../lib/client.ts";
import { Refused, send, stored } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { withLesson } from "../lib/lessons.ts";

function noticeOf(request: LessonRequest) {
  switch (request.type) {
    case "learn":
      return "An agent reads the reviews";
    case "weekly":
      return request.on
        ? "It learns every week"
        : "It does not learn by itself";
    case "decide":
      return request.answer === "accepted"
        ? "Rule accepted"
        : request.answer === "refused"
          ? "Rule refused"
          : "Rule saved";
    case "close":
      return "Closed";
    case "reopen":
      return "The proposals wait for you again";
    case "never":
      return request.on
        ? "An agent will read it"
        : "It is one correction again";
  }
}

const silent =
  "Ducky gave no answer. Look at what the page shows before you try again.";

const reasonOf = (error: Error) =>
  error instanceof Refused ? error.message : silent;

type Failure = { request: LessonRequest; reason: string };

export type LessonChange = ReturnType<typeof useLessonChange>;

// Each one counts, and the others happen once.
const isChoice = ({ type }: LessonRequest) =>
  type === "decide" || type === "weekly";

type Change = { request: LessonRequest; saved?: () => void };

// Changes what a project learns from its reviews. Its place shows `error`. The key holds no
// dialog, because an agent can take long to start.
export function useLessonChange(projectId: string) {
  const { data, notify, refresh, report } = useDucky();
  const gone = useGone();
  const mutationKey = ["lessons", projectId];
  const [failed, setFailed] = useState<Failure>();
  const { mutate } = useMutation({
    mutationKey,
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "lessons " + projectId },
    async mutationFn({ request }: Change) {
      await send("/api/lessons", request, "Nothing was changed.");
      // A refresh can take seconds, and the page must not show the old state meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && withLesson(old, request),
      );
      if (request.type === "learn") await refresh();
    },
    onSuccess(_, { request, saved }) {
      saved?.();
      report(noticeOf(request));
    },
    onError(error, { request }) {
      if (gone.current) notify(reasonOf(error), true);
      else setFailed({ request, reason: reasonOf(error) });
    },
    onSettled: () => void refresh(),
  });
  const sending = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: ({ state }) => (state.variables as Change).request,
  });
  // With the choices that are being saved, so that a control shows them at once.
  const { lessons } = sending.filter(isChoice).reduce(withLesson, data);
  return {
    lesson: lessons?.list.find((l) => l.projectId === projectId),
    weekly: !!lessons?.weekly.includes(projectId),
    busy: sending.length > 0,
    failed,
    act(request: LessonRequest, saved?: () => void) {
      // Two clicks can come before the page knows that it is busy.
      if (!isChoice(request) && client.isMutating({ mutationKey })) return;
      setFailed(undefined);
      mutate({ request, saved });
    },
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
