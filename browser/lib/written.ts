import { useKept } from "./forms.ts";
import { workId } from "../../services/none/index.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type WrittenRequest } from "../../shared/schema/written.ts";
import { toTask } from "../../shared/written.ts";
import { onDesign, onResult, onRun, useClick, useOff } from "./clicking.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { taskEntry } from "../../shared/state/work.ts";

// Ends a piece of work that the owner wrote in Ducky.
export function useWrittenDone(id: string) {
  const { data, shown } = useDucky();
  const act = useClick();
  // It ends with everything that is about it.
  const isOwn = ({ taskId }: { taskId?: string }) => taskId === id;
  const on = [
    "Task:" + id,
    ...(data.workflows?.runs ?? []).filter(isOwn).flatMap(onRun),
    ...(data.designs ?? []).filter(isOwn).flatMap(onDesign),
    ...(data.completions ?? []).filter(isOwn).flatMap(onResult),
  ];
  const off = useOff(on);
  const task = [...shown.tasks, ...data.tasks].find((t) => t.id === id);
  return {
    off,
    done: () =>
      act({
        ...{ kind: "written", request: { id }, on },
        title: task?.title ?? "Work",
        place: task && { entry: taskEntry(task) },
        said: () => "Marked as done",
      }),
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
  const [id] = useKept("workId", () => workId(crypto.randomUUID()), {
    text: true,
  });
  const [title, setTitle] = useKept("title", "", { text: true });
  const [text, setText] = useKept("text", "", { text: true });
  const request: WrittenRequest = {
    ...{ id, projectId: project?.id ?? "", text: text.trim() },
    // A paste can bring more than one line.
    title: title.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim(),
    ...(idea && { idea }),
  };
  return {
    task: toTask({ ...request, sourceId: project?.sourceId ?? "" }),
    ...{ request, idea, title, setTitle, text, setText },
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
