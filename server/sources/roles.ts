import { type Issue } from "../../shared/schema/issues.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type FoundList, type Task } from "../../shared/schema/tasks.ts";
import { Refusal } from "../refusal.ts";
import { type GitHubCode } from "../../services/github/server.ts";
import { type Late } from "./cache.ts";
import { type Gate } from "./gate.ts";
import { type Pace } from "./pace.ts";
import { type Read } from "./run.ts";

// What each role does, whatever the service. `services/<folder>/server.ts` does it for one
// service. A read rejects when it cannot tell, and never gives an empty answer instead.

export type Home = Pick<DuckyProject, "repository" | "tasks">;

// A task cannot be shown, and hides every task of its service.
export class Withheld extends Refusal {
  constructor(message: string) {
    super(403, message);
  }
}

// The service answered that this task or list is not there, or that the account cannot see
// it. `task` says the same about the task of a step.
export class NotThere extends Refusal {
  readonly task: string;
  constructor(message: string, task = message) {
    super(404, message);
    this.task = task;
  }
}

// The service has only the IDs of the related tasks, so they are read apart.
export type Listed = {
  task: Task;
  related?: { blockedBy: string[]; blocking: string[] };
};

// The tasks that a page shows beside the ones of its list.
export interface Linked {
  // Whether `read` starts a command.
  due(id: string, older: boolean): boolean;
  // The last answer.
  peek(id: string): Listed | undefined;
  // Undefined for a task that is not there.
  read(id: string, late?: Late): Promise<Listed | undefined>;
}

export type Missing = {
  text: string;
  // Nothing failed. There is only more than Ducky reads.
  limited?: true;
};

// An answer that stays after a restart, while its service is paused.
export interface Kept {
  peek(key: string): unknown;
  readAt(key: string): number | undefined;
  // One that does not fit any more is read again after the pause.
  restore(key: string, value: unknown, readAt: number): void;
}

export interface TasksReads {
  // The list of a project in its order. A change passes no `late`, and gets the current one.
  list(
    home: Home,
    late?: Late,
  ): Promise<{ listed: Listed[]; missing?: Missing }>;
  // The same, with the open tasks of the owner. `whole` when what it lacks is not there.
  own(
    home: Home,
    late: Late,
  ): Promise<{
    listed: Listed[];
    mine: Set<string>;
    whole: boolean;
    missing?: Missing;
  }>;
  // The last list, without a read. Undefined when there is none.
  last(home: Home): Task[] | undefined;
  readAt(home: Home): number | undefined;
  // The next read of the list waits for a new answer.
  forget(home: Home): void;
  // The tasks that no list has now, and that belong to this one.
  unlisted?(home: Home, listed: Task[]): string[];
  // Whether the tasks beside a list keep their last answer now, because it is paused.
  rests?(home: Home): boolean;
  // Whether only paused lists have this task.
  holds?(id: string): boolean;
  // Adds the related tasks. Only for a service that gives them apart. The tasks in
  // `others` are known, and nothing is asked for one that `isHeld`.
  relate?(
    listed: Listed[],
    options: {
      older: boolean;
      others?: Task[];
      isHeld: (id: string) => boolean;
    },
  ): Promise<Task[]>;
  // How to read the tasks beside the lists. Undefined when the service cannot be asked.
  // `asks` is false when nothing may be read for them.
  beside(options: {
    asks: boolean;
    late: Late;
    failed: (error: unknown) => void;
  }): Promise<Linked | undefined>;
  // The same for the list of one project.
  besideList(home: Home, older: boolean): Promise<Linked | undefined>;
  // Says why a read failed. `what` names what was read.
  explain(error: unknown, what?: string, readAt?: number): string;
  // A list that nobody can read is refused, before a project uses it. The name of the
  // project comes from the list, if it has one.
  check(home: Home): Promise<{ name?: string }>;
  // Only for a service whose lists the owner chooses.
  search?(query: string): Promise<FoundList[]>;
  // One task, with `digest`. `home` is where to look when no list has it.
  detail(id: string, home?: Partial<Home>): Promise<Task>;
  // Undefined when the task does not exist, or is hidden from this account.
  state(
    id: string,
  ): Promise<{ title: string; state: "complete" | "open" } | undefined>;
  // Whether the owner wrote everything that an agent reads there. Never cached.
  wrote(id: string): Promise<boolean>;
  // What the lists still say about a task that was just closed.
  settle?(id: string, open: boolean): void;
  // Completes a task that needed no pull request. Only where Ducky can write.
  completes?: {
    // Never cached, because Ducky closes the task on this answer.
    read(
      id: string,
    ): Promise<{ open: boolean; reopened: boolean; digest: string }>;
    // The comments since a time, the oldest first.
    comments(
      id: string,
      since: string,
    ): Promise<{ url: string; body: string; at: string; by?: string }[]>;
    comment(id: string, body: string): Promise<string>;
    close(id: string): Promise<void>;
  };
  // Its lists in the table of the paused answers. The name is stored.
  kept: Kept & { name: string };
}

export interface CrashesReads {
  // The latest reports of one kind about an app.
  reports(app: string, kind: Issue["kind"]): Promise<Issue[]>;
  // One sample of a report.
  trace(report: Issue): Promise<string>;
  // An app that nobody can read is refused, before a project uses it.
  check(app: string): Promise<void>;
  explain(error: unknown, what?: string, readAt?: number): string;
}

// What a service gets to do its roles.
export interface Tools {
  // Every command goes through it.
  read: Read;
  gate: Gate;
  pace: Pace;
  // Counts the read for the minute check, and logs its failure.
  watched<Args extends unknown[], T>(
    name: string,
    load: (...args: Args) => Promise<T>,
  ): (...args: Args) => Promise<T>;
  // The same for a task that is read beside the lists, which a refresh limits.
  linked<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T>;
  // The repository of the checkout that Ducky follows.
  followed(): Promise<string | undefined>;
}

// What the server half of a service exports. `services/index.ts` has the other half.
export interface Adapter {
  create(tools: Tools): {
    tasks?: TasksReads;
    code?: GitHubCode;
    crashes?: CrashesReads;
  };
}
