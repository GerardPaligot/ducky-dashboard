import { type Way } from "../services/ways.ts";
import { type CompassNames } from "../shared/launch-compass.ts";
import { type BranchName } from "../shared/schema/branches.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Disk } from "./computers/disk.ts";
import { type Unclear } from "./unclear.ts";
import { type DuckyCommand } from "./command.ts";
import { type Checks } from "./computers/check.ts";
import { type Computers } from "./computers/index.ts";
import { type Git } from "./git.ts";
import { type Outside } from "./outside.ts";
import { type GuardedTool } from "./orchestrators/guarded.ts";
import { type Send } from "./push.ts";
import { type Relay } from "./relay/index.ts";
import { type Records } from "./records.ts";
import { type FailureLog } from "./sources/problems.ts";
import { type Sources } from "./sources/sources.ts";
import { openProjects } from "./storage/projects.ts";
import { type StandIns } from "./storage/stand-ins.ts";
import { type ToolReader } from "./tools.ts";
import { type Updates } from "./updates.ts";

// What Ducky needs from outside. Tests replace a part of it.
export interface Services extends Sources {
  git: Git;
  // The files of the projects, on this Mac and on the other computers.
  disk: Disk;
  // The other computers. Without it, everything is on this Mac.
  computers?: Computers;
  // The computers that reach Ducky through a relay. Without it, there is none.
  relay?: Relay;
  // Whether each of them has what an agent needs. The context adds it without one.
  checks?: Checks;
  // The starts there whose answer got lost.
  unclear?: Unclear;
  orchestrators: GuardedTool[];
  dbPath?: string;
  // The folder where the owner browses. Tests give a temporary one.
  home: string;
  sendPush: Send;
  // Shows a folder of this Mac to the owner. Absent where nothing can.
  openFolder?: (path: string) => Promise<unknown>;
  // What this computer cannot show, for the buttons of the page. Absent on a Mac.
  cannotShow?: () => Promise<Snapshot["cannotShow"]>;
  failures?: FailureLog;
  // The files where the providers keep what the agents did. Without it, their cost is
  // unknown.
  records?: Records;
  // Shares each refresh between everything that asks. Tests change what the tools
  // answer between two requests, so without it each request reads again.
  shared?: boolean;
  // How each service with a launcher is asked now, for the prompts that the page shows.
  ways?: () => Record<string, Way>;
  // The tools that each orchestrator can start. The context adds it.
  tools?: ToolReader;
  // The accounts that the owner allowed on another computer. The context adds it.
  standIns?: StandIns;
  // The command that the agents and the owner call Ducky with. Without it, an agent uses
  // `curl`.
  command?: DuckyCommand;
  // Absent when this server is not the live release.
  updates?: Updates;
  // The two names of the branch of a launch. The context adds it.
  branchNameOf?: (launch: string) => BranchName | undefined;
  // The principles and the goals that an agent of this project reads. The context adds it,
  // because every start needs it. It never rejects.
  compassNames?: (project: DuckyProject) => Promise<CompassNames | undefined>;
  // The last evaluation of the idea of a task, for who begins the work. The context adds it
  // for the same reason.
  ideaNote?: (
    task: { projectId: string; taskId: string },
    digest: string,
  ) => string | undefined;
  // What was found before a task was refined, for who begins the work. The context adds it for
  // the same reason.
  splitNote?: (requestId: string) => string | undefined;
  // Why only a click of the owner merges the work of these tasks. The context adds it.
  whyClick?: (taskIds: string[]) => Promise<string | undefined>;
  // Why the command cannot end this work. The context adds it for the same reason.
  whyPage?: Outside["whyPage"];
}

export type Projects = ReturnType<typeof openProjects>;
