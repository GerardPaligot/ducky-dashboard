import {
  type AsanaKind,
  type AsanaSource,
  type Commenter,
  type DuckyProject,
  type PR,
  type Snapshot,
  type Task,
  type TaskSource,
} from "../shared/schema.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { type Send } from "./push.ts";
import { type Branch } from "./sources/github.ts";
import { type AgentHints } from "./sources/index.ts";
import { type Published, type Push } from "./sources/github.ts";
import { openProjects } from "./storage/projects.ts";
import { type Updates } from "./updates.ts";

export interface Services {
  readOpenPR(repository: string, number: number): Promise<PR | undefined>;
  // The URLs of the open pull requests from a branch, whoever opened them.
  readBranchPRs(repository: string, branch: string): Promise<string[]>;
  readCommenter(repository: string): Promise<Commenter>;
  readPRState(url: string): Promise<"MERGED" | "CLOSED" | "OPEN">;
  // `base` is a branch name. `commit` is what the merge added to it.
  readMerge(
    repository: string,
    number: number,
  ): Promise<{
    title: string;
    state: "MERGED" | "CLOSED" | "OPEN";
    base: string;
    commit?: string;
  }>;
  readPublished(
    repository: string,
    wanted: { heads: string[]; branches: string[]; pushes: Push[] },
  ): Promise<Published>;
  // Whether GitHub has this commit, and the open pull request of the branch.
  readBranch(
    repository: string,
    branch: string,
    commit: string,
    fresh?: boolean,
  ): Promise<Branch>;
  readTaskDetail(id: string, repository: string): Promise<Task>;
  readTaskPRs(
    task: Task,
    repository: string,
    prs: PR[],
    selected?: number,
  ): Promise<{ prs: PR[]; partial: boolean }>;
  orchestrators: Orchestrator[];
  dbPath?: string;
  // Rejects with an IssueProblem when a repository cannot be a task source.
  checkIssues(repository: string): Promise<void>;
  getAsanaProject(id: string, kind: AsanaKind): Promise<AsanaSource>;
  searchAsanaProjects(query: string): Promise<AsanaSource[]>;
  readProjectSources(
    source: TaskSource,
    repository: string,
    assignmentTaskIds?: string[],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
  ): Promise<Pick<Snapshot, "tasks" | "prs" | "errors">>;
  // The next read of these tasks does not use a cache.
  forgetTasks(source: TaskSource, repository: string): void;
  readSources(
    agentTaskIds?: string[],
    hints?: AgentHints,
    projects?: Pick<DuckyProject, "tasks" | "repository">[],
  ): Promise<Omit<Snapshot, "agents">>;
  readTrace(id: string): Promise<string>;
  sendPush: Send;
  // Absent when this server is not the live release.
  updates?: Updates;
}

export type Projects = ReturnType<typeof openProjects>;
