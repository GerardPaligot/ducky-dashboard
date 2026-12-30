import { type LinkedProject } from "../shared/schema/projects.ts";
import {
  type Pausable,
  type ServiceId,
  type ServiceStatus,
} from "../shared/schema/services.ts";
import { orchestratorId, type OrchestratorId } from "../shared/schema/tools.ts";
import { codeOf, tasksIn } from "../services/index.ts";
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
  // Its folder where it runs.
  root: string,
  catalog: Catalog,
  states?: States,
): ServiceStatus[] {
  const { agents, code, tasks } = project.services;
  const { errors, known, reasons, sources } = catalog;
  const source = sources.find((s) => s.project.id === root);
  const has = (id: OrchestratorId) => !!source?.handles[id];
  const problems = toolErrors(catalog);
  const tools = orchestratorId.options
    .filter((id) =>
      agents.tools
        ? agents.tools.includes(id)
        : has(id) ||
          (errors.includes(id) && known.get(id)?.roots.has(root) !== false),
    )
    .map((id): ServiceStatus => {
      const failed = reasons[id] !== undefined;
      const hidden =
        failed || has(id) ? undefined : hiddenBy(id, { root }, catalog);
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
  ];
}
