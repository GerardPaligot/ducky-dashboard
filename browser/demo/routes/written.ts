import {
  type WrittenRequest,
  type writtenDone,
} from "../../../shared/schema/written.ts";
import { type z } from "zod";
import { isOver } from "../../../shared/completions.ts";
import { type ShownRun } from "../../../shared/schema/workflows.ts";
import { agentsOff, hasAgents } from "../../../shared/services.ts";
import { hasList } from "../../../shared/tasks.ts";
import { toTask } from "../../../shared/written.ts";
import { withWorkflow } from "../../../shared/state/work.ts";
import { endOf } from "../data/alone.ts";
import { ago } from "../data/basics.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withRun } from "../runs.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

// The work that the owner wrote leaves the lists.
export const endTask = (id?: string) =>
  change((old) => ({
    ...old,
    tasks: old.tasks.map((t) => (t.id === id ? { ...t, completed: true } : t)),
  }));

// The team of a project without a code service does all of its work, and leaves it on this
// Mac.
export function finishHere(id: string) {
  const run = read().workflows?.runs.find((r) => r.id === id);
  if (!run?.local?.stays || run.state.kind !== "waiting") return;
  const end = endOf(id, ["app/new.ts", "app/new.test.ts"]);
  const final = run.steps.find((s) => s.id === "final");
  const result = { open: 0 };
  const next: ShownRun = {
    ...run,
    ...{ result, state: { kind: "ready", at: ago(0), ...result } },
    local: { ...run.local, commit: end.commit, end },
    steps: run.steps.map((s) => (s.review ? { ...s, review: "done" } : s)),
    ...(final && {
      checks: [
        {
          ...{ requestId: final.requestId ?? crypto.randomUUID(), at: ago(0) },
          ...{ head: end.commit, base: "main", events: [] },
          answer: {
            ...{ kind: "merge", at: ago(0) },
            reason:
              "The work does what you wrote, and the tests of the project pass.",
          },
        },
      ],
    }),
  };
  change((old) => ({
    ...withRun(old, id, () => next),
    agents: old.agents.map((a) =>
      a.launchId === id
        ? {
            ...{ ...a, status: "done", stage: "Done", updatedAt: ago(0) },
            branch: end.branch,
          }
        : a,
    ),
  }));
}

export const written: Route[] = [
  {
    method: "POST",
    path: "/api/written",
    answer({ value }: Call<WrittenRequest>) {
      const project = projectOf(value.projectId);
      if (hasList(project) && !value.idea)
        throw new Refusal(
          409,
          "This project has a task list now. Start the agent from a task.",
        );
      if (!hasAgents(project)) throw new Refusal(409, agentsOff);
      const task = toTask({ ...value, sourceId: project.sourceId });
      change((old) => ({
        ...old,
        tasks: [task, ...old.tasks.filter((t) => t.id !== task.id)],
      }));
    },
  },
  {
    method: "POST",
    path: "/api/written/done",
    answer({ value: { id } }: Call<z.infer<typeof writtenDone>>) {
      if (!read().tasks.some((t) => t.id === id))
        throw new Refusal(
          404,
          "Ducky does not have this work any more. Refresh the page.",
        );
      const run = read().workflows?.runs.find(
        (r) => r.taskId === id && r.local?.stays,
      );
      if (run)
        change((old) => ({
          ...old,
          workflows: withWorkflow(old.workflows, { type: "done", id: run.id }),
        }));
      endTask(id);
      // What a bot found out about it ends too.
      change((old) => ({
        ...old,
        completions: old.completions?.map((c) =>
          c.taskId === id && !isOver(c)
            ? {
                ...c,
                events: [
                  ...c.events,
                  { kind: "completed", at: ago(0), by: "you" },
                ],
              }
            : c,
        ),
      }));
    },
  },
];
