import {
  agentServices,
  crashServices,
  shownServices,
} from "../services/index.ts";
import { type DuckyProject } from "./schema/projects.ts";
import {
  type ProjectServices,
  type Role,
  type ServiceId,
  type ServiceStatus,
} from "./schema/services.ts";
import { orchestratorNames, type OrchestratorId } from "./schema/tools.ts";

export const roleNames: Record<Role, string> = {
  agents: "Agents",
  tasks: "Tasks",
  code: "Code",
  crashes: "Crashes",
};

export const serviceNames: Record<ServiceId, string> = Object.fromEntries(
  shownServices().map((s) => [s.id, s.label]),
);

// A project with the services that its tasks and its repository say.
export const withServices = <P extends Omit<DuckyProject, "id" | "services">>(
  project: P,
  more: Partial<ProjectServices> = {},
): P & Pick<DuckyProject, "services"> => ({
  ...project,
  services: {
    agents: {},
    tasks: { source: project.tasks },
    code: { repository: project.repository },
    ...more,
  },
});

type With = Pick<DuckyProject, "services">;

// Whether new agents of this project can be in this tool.
export const usesTool = ({ services }: With, tool: OrchestratorId) =>
  services.agents.tools?.includes(tool) ?? true;

// Whether an agent can start in this project at all.
export const hasAgents = ({ services }: With) =>
  services.agents.tools?.length !== 0;

export const agentsOff =
  "This project has no agent tool, so nothing can start here. Choose one in its services.";

// Also a tool that the owner removed, while its agents still work.
export const concerns = (project: With, tool: OrchestratorId) =>
  usesTool(project, tool) || !!project.services.agents.leaving?.includes(tool);

// What to do in a form without a tool.
export function chooseTools() {
  const names = agentServices().map((s) => s.name);
  return `Choose ${names.join(", ")} or ${names.length === 2 ? "both" : "several"}.`;
}

// Why no new agent of a project can be in this tool.
export const toolOff = (tool: OrchestratorId, project?: With) =>
  project && !hasAgents(project)
    ? agentsOff
    : `This project does not use ${orchestratorNames[tool]} any more. Choose another agent tool, or turn it on in the services of the project.`;

const paused = (role: "Code" | "Tasks") =>
  `${role} ${role === "Code" ? "is" : "are"} paused in this project. Turn ${role === "Code" ? "it" : "them"} on in the services of the project.`;

// Why nothing that needs these services of a project goes on now.
export const pausedReason = (
  { services: { code, tasks } }: With,
  ...needs: ("code" | "tasks")[]
) =>
  code.pausedAt && needs.includes("code")
    ? paused("Code")
    : tasks.pausedAt && needs.includes("tasks")
      ? paused("Tasks")
      : undefined;

// When the last pause of its code or of its tasks ended, in milliseconds.
export const resumedAt = ({ services: { code, tasks } }: With) =>
  Math.max(
    0,
    ...[code, tasks].flatMap((s) =>
      s.resumedAt ? Date.parse(s.resumedAt) : [],
    ),
  );

// "3 services, 1 problem".
export function statusLine(status: ServiceStatus[]) {
  const count = (n: number, what: string) =>
    `${n} ${what}${n === 1 ? "" : "s"}`;
  const problems = status.filter((s) => s.problem).length;
  const pauses = status.filter((s) => s.pausedAt).length;
  return [
    count(status.length, "service"),
    problems && count(problems, "problem"),
    pauses && `${pauses} paused`,
  ]
    .filter(Boolean)
    .join(", ");
}

const crashNames = () =>
  crashServices()
    .map((s) => s.name)
    .join(" or ");

// Why the crashes of a project cannot be paused.
export const crashesOff = () =>
  `This project does not use ${crashNames()} any more.`;
