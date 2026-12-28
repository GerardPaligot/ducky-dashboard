import { type DuckyProject } from "./schema/projects.ts";
import {
  type ProjectServices,
  type Role,
  type ServiceId,
  type ServiceStatus,
} from "./schema/services.ts";
import { orchestratorNames, type OrchestratorId } from "./schema/tools.ts";
import { type TaskSource } from "./schema/tasks.ts";

export const roleNames: Record<Role, string> = {
  agents: "Agents",
  tasks: "Tasks",
  code: "Code",
  crashes: "Crashes",
};

export const serviceNames: Record<ServiceId, string> = {
  ...orchestratorNames,
  asana: "Asana",
  githubIssues: "GitHub Issues",
  github: "GitHub",
  playConsole: "Play Console",
};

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

// Also a tool that the owner removed, while its agents still work.
export const concerns = (project: With, tool: OrchestratorId) =>
  usesTool(project, tool) || !!project.services.agents.leaving?.includes(tool);

// Why no new agent of a project can be in this tool.
export const toolOff = (tool: OrchestratorId) =>
  `This project does not use ${orchestratorNames[tool]} any more. Choose another agent tool, or turn it on in the services of the project.`;

export const taskService = ({ tracker }: TaskSource): ServiceId =>
  tracker === "asana" ? "asana" : "githubIssues";

// Its reports have the names of the classes of the app, which often start with less than
// the ID, such as "com.example" for "com.example.browser".
export const namespaceOf = (app: string) =>
  app.split(".").slice(0, 2).join(".");

export const playConsoleHome = "https://play.google.com/console";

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
