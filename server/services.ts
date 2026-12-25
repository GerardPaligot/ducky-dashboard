import { type Orchestrator } from "./orchestrators/index.ts";
import { type Send } from "./push.ts";
import { type Sources } from "./sources/index.ts";
import { openProjects } from "./storage/projects.ts";
import { type Updates } from "./updates.ts";

// What Ducky needs from outside. Tests replace a part of it.
export interface Services extends Sources {
  orchestrators: Orchestrator[];
  dbPath?: string;
  sendPush: Send;
  // Absent when this server is not the live release.
  updates?: Updates;
}

export type Projects = ReturnType<typeof openProjects>;
