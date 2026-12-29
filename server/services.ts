import { type Way } from "../services/ways.ts";
import { type Git } from "./git.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { type Send } from "./push.ts";
import { type Records } from "./records.ts";
import { type FailureLog } from "./sources/problems.ts";
import { type Sources } from "./sources/sources.ts";
import { openProjects } from "./storage/projects.ts";
import { type Updates } from "./updates.ts";

// What Ducky needs from outside. Tests replace a part of it.
export interface Services extends Sources {
  git: Git;
  orchestrators: Orchestrator[];
  dbPath?: string;
  // The folder where the owner browses. Tests give a temporary one.
  home: string;
  sendPush: Send;
  // Shows a folder of this Mac to the owner.
  openFolder: (path: string) => Promise<unknown>;
  failures?: FailureLog;
  // The files where the providers keep what the agents did. Without it, their cost is
  // unknown.
  records?: Records;
  // Shares each refresh between everything that asks. Tests change what the tools
  // answer between two requests, so without it each request reads again.
  shared?: boolean;
  // How each service with a launcher is asked now, for the prompts that the page shows.
  ways?: () => Record<string, Way>;
  // Absent when this server is not the live release.
  updates?: Updates;
}

export type Projects = ReturnType<typeof openProjects>;
