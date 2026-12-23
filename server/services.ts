import {
  type AsanaKind,
  type AsanaSource,
  type PR,
  type Snapshot,
  type Task,
} from "../shared/schema.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { type Send } from "./push.ts";
import { type AgentHints } from "./sources/index.ts";
import { openProjects } from "./storage/projects.ts";

export interface Services {
  readOpenPR(repository: string, number: number): Promise<PR | undefined>;
  readPRState(url: string): Promise<"MERGED" | "CLOSED" | "OPEN">;
  readTaskDetail(id: string, repository: string): Promise<Task>;
  readTaskPRs(
    task: Task,
    repository: string,
    prs: PR[],
    selected?: number,
  ): Promise<{ prs: PR[]; partial: boolean }>;
  orchestrators: Orchestrator[];
  dbPath?: string;
  getAsanaProject(id: string, kind: AsanaKind): Promise<AsanaSource>;
  searchAsanaProjects(query: string): Promise<AsanaSource[]>;
  readProjectSources(
    id: string,
    repo: string,
    kind: AsanaKind,
    assignmentTaskIds?: string[],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
  ): Promise<Pick<Snapshot, "tasks" | "prs" | "errors">>;
  readSources(
    agentTaskIds?: string[],
    hints?: AgentHints,
  ): Promise<Omit<Snapshot, "agents">>;
  readTrace(id: string): Promise<string>;
  sendPush: Send;
}

export type Projects = ReturnType<typeof openProjects>;
