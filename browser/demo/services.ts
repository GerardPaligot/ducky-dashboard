import { hasCode, hasList } from "../../shared/tasks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type ServiceStatus } from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { tasksIn } from "../../services/index.ts";
import { ago } from "./data/basics.ts";
import { skipped } from "./data/task-commands.ts";
import { read } from "./state.ts";

// What the server says about the services of a project.
export function servicesOf(
  project: DuckyProject,
  { errors }: Snapshot,
): ServiceStatus[] {
  const { services, sourceId } = project;
  const { agents, code, tasks } = services;
  // With the tools that do not answer now.
  const known = read().sources!.find((s) => s.id === sourceId)?.orchestrators;
  const lastRead = (pausedAt?: string) => ({
    pausedAt,
    readAt: pausedAt ?? ago(1),
  });
  return [
    ...(agents.tools ?? known ?? orchestratorId.options).map(
      (id): ServiceStatus => ({
        ...{ id, role: "agents" },
        readAt: ago(errors[id] ? 1 : 0),
        problem: errors[id],
      }),
    ),
    ...(hasList(project)
      ? [
          {
            ...{ id: tasksIn(tasks.source).id, role: "tasks" as const },
            ...lastRead(tasks.pausedAt),
            problem:
              tasks.source.tracker === "mylist" && !tasks.pausedAt
                ? `1 line was not understood. ${skipped.reasons[0]}`
                : undefined,
          },
        ]
      : []),
    ...(hasCode(project)
      ? [
          {
            ...{ id: "github", role: "code" as const },
            ...lastRead(code.pausedAt),
          },
        ]
      : []),
  ];
}
