import { choicesFor } from "../../shared/completions.ts";
import { hasStarted, isOver } from "../../shared/roadmaps.ts";
import { partOfTask } from "../../shared/splits.ts";
import { writtenDone, writtenRequest } from "../../shared/schema/written.ts";
import { agentsOff, hasAgents } from "../../shared/services.ts";
import { hasList, isWritten } from "../../shared/tasks.ts";
import { ok, refuse, type Routes } from "../route.ts";

const unknown = "Ducky does not have this work any more. Refresh the page.";

// The work of a project without a task list, or an idea to evaluate in any project. The page
// saves the text just before the start of its agent, which then reads it as any other task.
export const written: Routes = ({
  completions,
  plans,
  projects,
  splits,
  workflowEngine,
  workflows,
  written,
}) => {
  // Only a part whose agent found nothing to change waits for this click. Undefined when it
  // can end.
  function whyNotDone(id: string) {
    const changed = refuse(409, "This part is not finished. Refresh the page.");
    const { part, split } = partOfTask(id, splits.list()) ?? {};
    if (!split || !part) return changed;
    // The answer to the first click may have been lost.
    if (part.state.kind === "done") return ok();
    const { requestId } = part.launch;
    const value = completions.get(requestId);
    return split.state.kind === "running" &&
      hasStarted(part.state) &&
      !isOver(part.state) &&
      !part.pull &&
      !workflows.run(requestId)?.pull &&
      value &&
      choicesFor(value).done
      ? undefined
      : changed;
  }
  return [
    {
      method: "POST",
      path: "/api/written",
      async answer({ value }) {
        const { data } = writtenRequest.safeParse(value);
        // The ID of a task in another list is never one of this work.
        if (!data || !isWritten(data.id))
          return refuse(400, "Write a title and what the agent does.");
        const { idea, ...work } = data;
        const { id, projectId, text, title } = work;
        const known = written.get(id);
        // Only its split changes it, because its text also names the other sub tasks.
        if (known?.parent)
          return refuse(409, "Change this sub task in the split of its task.");
        const project = projects.list().find((p) => p.id === projectId);
        if (!project || (known && known.projectId !== projectId))
          return refuse(404, unknown);
        if (known?.title === title && known.text === text) return ok();
        if (hasList(project) && !idea)
          return refuse(
            409,
            "This project has a task list now. Start the agent from a task.",
          );
        if (!hasAgents(project)) return refuse(409, agentsOff);
        // The agents that follow get the same text as the first one.
        if (
          known &&
          (projects.allAssignments().some((a) => a.taskId === id) ||
            plans.list().some((p) => p.request.taskId === id))
        )
          return refuse(
            409,
            "An agent already started with this text. Write new work instead.",
          );
        written.save({
          createdAt: new Date().toISOString(),
          ...known,
          ...work,
          sourceId: project.sourceId,
        });
        return ok();
      },
    },
    {
      method: "POST",
      path: "/api/written/done",
      async answer({ value }) {
        const { data } = writtenDone.safeParse(value);
        if (!data || !written.get(data.id)) return refuse(404, unknown);
        const run = workflows
          .runs()
          .find((r) => r.taskId === data.id && r.next.local?.stays);
        const isPart = !!written.get(data.id)!.parent;
        if (isPart && !run) {
          const why = whyNotDone(data.id);
          if (why) return why;
        }
        const ended =
          run && (await workflowEngine.handle({ type: "done", id: run.id }));
        if (ended && ended.status !== 200) return ended;
        written.finish(data.id);
        return ok();
      },
    },
  ];
};
