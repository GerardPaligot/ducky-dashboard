import { type LinkedProject } from "../shared/schema/projects.ts";
import {
  type Pausable,
  type ServiceId,
  type ServiceStatus,
} from "../shared/schema/services.ts";
import { orchestratorId, type OrchestratorId } from "../shared/schema/tools.ts";
import { codeOf, crashesOf, tasksIn } from "../services/index.ts";
import { hasCode, hasList, listKey } from "../shared/tasks.ts";
import { hiddenBy } from "./linked.ts";
import { toolErrors } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type States } from "./sources/sources-reads.ts";

const iso = (time?: number) =>
  time === undefined ? undefined : new Date(time).toISOString();

// The services of a project, with how the last reads of each one went.
export function servicesOf(
  project: LinkedProject,
  catalog: Catalog,
  states?: States,
): ServiceStatus[] {
  const { agents, code, crashes, tasks } = project.services;
  const { errors, known, reasons, sources } = catalog;
  const source = sources.find((s) => s.project.id === project.sourceId);
  const has = (id: OrchestratorId) => !!source?.handles[id];
  const problems = toolErrors(catalog);
  const tools = orchestratorId.options
    .filter((id) =>
      agents.tools
        ? agents.tools.includes(id)
        : has(id) ||
          (errors.includes(id) &&
            known.get(id)?.roots.has(project.sourceId) !== false),
    )
    .map((id): ServiceStatus => {
      const failed = reasons[id] !== undefined;
      const hidden =
        failed || has(id) ? undefined : hiddenBy(id, project, catalog);
      return {
        ...{ id, role: "agents" },
        // One that answered was read for this overview.
        readAt: iso(failed ? known.get(id)?.at : Date.now()),
        problem: problems[id] ?? (hidden && `${hidden.fact} ${hidden.help}`),
      };
    });
  const read = (
    role: Pausable,
    id: ServiceId,
    key: string,
    pausedAt?: string,
  ): ServiceStatus => {
    const state = states?.[role].get(key.toLowerCase());
    return {
      ...{ id, role, pausedAt, readAt: state?.readAt },
      // Nothing has to work while it is paused.
      problem: pausedAt ? undefined : state?.problem,
      ...(state?.limited && { limited: true }),
    };
  };
  return [
    ...tools,
    ...(hasList(project)
      ? [
          read(
            ...(["tasks", tasksIn(tasks.source).id] as const),
            ...([listKey(project), tasks.pausedAt] as const),
          ),
        ]
      : []),
    ...(hasCode(project)
      ? [
          read(
            ...(["code", codeOf(code.repository).id] as const),
            ...([code.repository, code.pausedAt] as const),
          ),
        ]
      : []),
    ...(crashes
      ? [
          read(
            "crashes",
            crashesOf(crashes.app).id,
            crashes.app,
            crashes.pausedAt,
          ),
        ]
      : []),
  ];
}
