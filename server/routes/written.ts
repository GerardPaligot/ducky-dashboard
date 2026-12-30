import { writtenDone, writtenRequest } from "../../shared/schema/written.ts";
import { agentsOff, hasAgents } from "../../shared/services.ts";
import { hasList, isWritten } from "../../shared/tasks.ts";
import { ok, refuse, type Routes } from "../route.ts";

const unknown = "Ducky does not have this work any more. Refresh the page.";

// The work of a project without a task list, or an idea to evaluate in any project. The page
// saves the text just before the start of its agent, which then reads it as any other task.
export const written: Routes = ({
  plans,
  projects,
  workflowEngine,
  workflows,
  written,
}) => [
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
      const ended =
        run && (await workflowEngine.handle({ type: "done", id: run.id }));
      if (ended && ended.status !== 200) return ended;
      written.finish(data.id);
      return ok();
    },
  },
];
