import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { workId } from "../../services/none/index.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type WrittenRequest } from "../../shared/schema/written.ts";
import { toTask } from "../../shared/written.ts";
import { holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";

// Ends a piece of work that the owner wrote in Ducky. Its place shows `error`.
export function useWrittenDone() {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending } = useMutation({
    mutationKey: holding("written"),
    mutationFn: (id: string) =>
      send("/api/written/done", { id }, "The work was not changed."),
    onSuccess: () => report("Marked as done"),
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    // Its card stays until the lists say that it is done.
    onSettled: refresh,
  });
  return {
    ...{ busy: isPending, error },
    done(id: string) {
      if (!isHeld("written")) mutate(id);
    },
  };
}

export type NewWork = ReturnType<typeof useNewWork>;

// A piece of work that the owner writes in the form of its agent: an idea, or any work of a
// project without a task list. The prompts show it as any other task, and Ducky gets it just
// before the agent starts.
export function useNewWork(
  project: DuckyProject | undefined,
  // It is an idea to evaluate, which can also be in a project with a list.
  idea = false,
) {
  // A retry in the same form is about the same work.
  const [id] = useState(() => workId(crypto.randomUUID()));
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const request: WrittenRequest = {
    ...{ id, projectId: project?.id ?? "", text: text.trim() },
    // A paste can bring more than one line.
    title: title.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim(),
    ...(idea && { idea }),
  };
  return {
    task: toTask({ ...request, sourceId: project?.sourceId ?? "" }),
    ...{ idea, title, setTitle, text, setText },
    // What the start waits for.
    missing: !request.title
      ? "Write a title."
      : !request.text
        ? idea
          ? "Write the idea."
          : "Write what the agent does."
        : undefined,
    save: () =>
      send(
        "/api/written",
        request,
        "The text was not saved, so no agent started.",
      ),
  };
}
