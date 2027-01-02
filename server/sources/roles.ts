import { type Findings } from "../../shared/findings.ts";
import { type Commenter } from "../../shared/schema/comments.ts";
import { type SavedComputer } from "../../shared/schema/computers.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type MergeMethod } from "../../shared/schema/merges.ts";
import { type Origin } from "../../shared/schema/outside.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Points } from "../../shared/schema/points.ts";
import {
  type ChangedFile,
  type MergedChanges,
} from "../../shared/schema/rules.ts";
import {
  type Commands,
  type Kept as KeptList,
  type Line,
  type Skipped,
} from "../../shared/schema/task-commands.ts";
import { type Written } from "../../shared/schema/written.ts";
import { type FoundList, type Task } from "../../shared/schema/tasks.ts";
import { type Computers } from "../computers/index.ts";
import { type Link } from "../computers/link.ts";
import { type Orchestrator } from "../orchestrators/index.ts";
import { Refusal } from "../refusal.ts";
import { type Way } from "../../services/ways.ts";
import { type Late } from "./cache.ts";
import { type Gate } from "./gate.ts";
import { type Level, type Pace } from "./pace.ts";
import { type Read, type Start } from "./run.ts";
import { type Variables } from "./variables.ts";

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
  // A service without links between tasks gives empty `relations`, and one without subtasks
  // gives 0 for `openSubtasks`. Without these, the page says that Ducky could not read them.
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
  // Only for a service whose account can have several places, such as workspaces, of which
  // Ducky reads one. It is `fixed` while a project uses it.
  places?: {
    list(): Promise<{
      places: { id: string; name: string }[];
      chosen?: string;
      fixed: boolean;
    }>;
    choose(id: string): Promise<void>;
  };
  // One task, with `digest`. `home` is where to look when no list has it.
  detail(id: string, home?: Partial<Home>): Promise<Task>;
  // Undefined when the task does not exist, or is hidden from this account.
  state(
    id: string,
  ): Promise<{ title: string; state: "complete" | "open" } | undefined>;
  // Whether the owner wrote everything that an agent reads there. Never cached.
  wrote(id: string): Promise<boolean>;
  // Who wrote the task, and its text as it is now. Never cached, because an agent starts on
  // this answer.
  origin(id: string): Promise<Origin>;
  // Whether somebody outside of the project wrote a part of what is there. Never cached. It
  // throws when it cannot tell.
  hasOutside(id: string): Promise<boolean>;
  // The address of each pull request that the service links to the task, in any state. Never
  // cached.
  linkedPulls(id: string): Promise<string[]>;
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
  // Marks a task as done with the command of the owner. `ready` when there is a confirmed one.
  marks?: { ready(id: string): boolean; run(id: string): Promise<void> };
  // Runs a command that is not saved yet, and keeps nothing of what it gives.
  tryList?(command: string): Promise<{ rows: Line[]; skipped: Skipped }>;
  // Its lists in the table of the paused answers. The name and the keys are stored. A key has
  // the form that the cache uses, which is not always the one of `keyOf` in its words.
  kept: Kept & { name: string; keyOf(home: Home): string };
}

// An open pull request, whoever opened it.
export type Open = {
  pr: PR & { taskIds: string[] };
  author?: string;
  // This account opened it.
  authored: boolean;
};

// The open pull request of a branch, and whether the service has a commit.
export type Branch = { prNumber?: number; pushed: boolean };

// The names of accounts ignore case. Undefined when one of them is not known.
export const wrote = (author?: string, me?: string) =>
  author && me ? author.toLowerCase() === me.toLowerCase() : undefined;

type PullState = "OPEN" | "CLOSED" | "MERGED";

type Known = {
  number: number;
  title: string;
  url: string;
  state: PullState;
  isCrossRepository: boolean;
};

// What became of a pull request. `taskIds` holds the tasks that it names.
export type Outcome = Known & { closedAt?: string | null; taskIds?: string[] };

// A branch that contained the commit in the last fetch, and where it was then.
export type Push = { head: string; branch: string; tip: string };

export interface Published {
  // The pull requests that contain each commit. Empty when the service does not have it.
  heads: Map<string, (Known & { headRefOid: string })[]>;
  // The open pull requests from each branch name, which can be in a fork.
  branches: Map<string, (Known & { headRefOid: string })[]>;
  // The commits that a branch there still contains.
  pushed: Set<string>;
}

export type Merged = { number: number; mergedAt: string };

// Where the work of a pull request began, and where its merge brought it.
export type PullStart = {
  number: number;
  mergedAt?: string;
  // What the merge added to the base.
  commit?: string;
  // The commit below its first one, and when somebody wrote that first one.
  start?: string;
  startedAt?: string;
};

// A pull request that was merged, or closed without a merge. `byYou` when the account of the
// owner merged it.
export type Ended = {
  number: number;
  state: "merged" | "closed";
  createdAt: string;
  at: string;
  byYou: boolean;
};

// What became of the merged pull requests. The times are when each one landed.
export type Aftermath = {
  // Every merged pull request that was read.
  merges: { number: number; at: string }[];
  // Those that were taken back, by a pull request or by a commit without one.
  reverts: { number: number; at: string; pull?: number; commit?: string }[];
  // Those whose commit broke the default branch.
  breaks: { number: number; at: string; commit: string }[];
  // The doubted commits that pass now.
  passed: string[];
  // Nothing is missing since then.
  from: string;
  // Everything until then was decided.
  to: string;
};

// A review comment, without its text.
export type PersonComment = { id: number; login: string };

// What a merge depends on.
export type MergeFacts = {
  url: string;
  number: number;
  title: string;
  state: PullState;
  head: string;
  base: string;
  commits: number;
  files: number;
  // The tasks that the merge completes there.
  closes: { id: string; title: string; open: boolean }[];
  // The pull request to merge before this one.
  first?: { number: number };
  methods: MergeMethod[];
  deletesBranch: boolean;
};

export interface Stacks {
  // Whether the repository has them.
  has(repository: string): Promise<boolean>;
  // Whether a push to this branch removes the approvals of its pull request, undefined when
  // nobody can tell, and whether every commit needs a signature.
  rules(
    repository: string,
    branch: string,
  ): Promise<{ dismisses?: boolean; signed: boolean }>;
  // The pull requests of its stack, the lowest first. Empty without a stack.
  of(
    repository: string,
    number: number,
  ): Promise<{ number: number; open: boolean }[]>;
  link(repository: string, below: number, above: number): Promise<void>;
  setBase(repository: string, number: number, base: string): Promise<void>;
  // Whether the service says that it will never do this, so that nobody tries again.
  isRefused(error: unknown): boolean;
}

// Every function rejects when the service did not answer. "fresh" is for a decision that
// must not rest on an old answer.
export interface CodeReads {
  // The open pull requests of everybody.
  listPulls(repository: string, late?: Late): Promise<Open[]>;
  // The reviews asked from the owner, in all repositories. Absent where one request
  // cannot say it. `more` says that there are more than these.
  readReviewRequests?(): Promise<{ prs: PR[]; more: boolean }>;
  // The last answer, and when it was read. Without a read.
  lastPulls(repository: string): Open[] | undefined;
  pullsReadAt(repository: string): number | undefined;
  // One pull request, if it is open. Never cached. A step of a workflow needs its commit,
  // its base with its commit, and whether it comes from another repository.
  readOpenPR(repository: string, number: number): Promise<PR | undefined>;
  // One of an agent that no list holds, if it is open.
  readAssignedPR(
    repository: string,
    number: number,
    late: Late,
  ): Promise<PR | undefined>;
  // The pull requests from a branch, or the one with a number, also when they ended. The
  // ones that are wanted together share a call.
  readOutcomes(
    repository: string,
    wanted: (string | number)[],
    late?: Late | "fresh",
  ): Map<string | number, Promise<Outcome[]>>;
  readPRState(url: string): Promise<PullState>;
  // Ducky merged it, so an older answer that calls it open is wrong.
  isMerged(url: string): boolean;
  // The addresses of the open pull requests from a branch.
  readBranchPRs(
    repository: string,
    branch: string,
    late?: Late,
  ): Promise<string[]>;
  readBranch(
    repository: string,
    branch: string,
    commit: string,
    late?: Late | "fresh",
  ): Promise<Branch>;
  // What the service has now of these commits and branches.
  readPublished(
    repository: string,
    wanted: { heads: string[]; branches: string[]; pushes: Push[] },
  ): Promise<Published>;
  // Who the owner is there.
  me(late?: Late): Promise<string>;
  // The same, and who can read a comment. Never cached.
  readCommenter(repository: string): Promise<Commenter>;
  // Whose repository this is now, also after it moved. Never cached. `ownerKey` compares them.
  readOwner(
    repository: string,
  ): Promise<{ account: string; owner: string } & Pick<Commenter, "audience">>;
  // Whether the owner wrote everything that an agent reads there. Never cached.
  wrotePull(repository: string, number: number): Promise<boolean>;
  // As `hasOutside` of a task.
  pullHasOutside(repository: string, number: number): Promise<boolean>;
  // The review threads. `stamp` holds what changes with them, so that nothing else costs
  // a call.
  readFindings(
    repository: string,
    number: number,
    stamp: string,
    late: Late | "fresh",
  ): Promise<Findings>;
  // The checks of the default branch. Undefined for a repository without a commit.
  readHealth(
    repository: string,
    late?: Late | "fresh",
  ): Promise<Health | undefined>;
  rerunChecks(repository: string, commit: string): Promise<void>;
  readMergedFiles(repository: string): Promise<MergedChanges>;
  readMergedTimes(repository: string): Promise<Merged[]>;
  // The merges since a time that had a problem. `doubted` are commits that broke the default
  // branch at the last read. No text comes out of it.
  readAftermath(
    repository: string,
    from: string,
    doubted: string[],
  ): Promise<Aftermath>;
  // Where the work of these pull requests began. Without those that it does not know.
  readStarts(repository: string, numbers: number[]): Promise<PullStart[]>;
  // The latest 100 that ended, the latest first, without a text.
  readEnded(repository: string): Promise<Ended[]>;
  // The review comments of a pull request that a person of the project wrote.
  readPersonComments(
    repository: string,
    number: number,
  ): Promise<PersonComment[]>;
  // Never cached, because a planned agent starts on this answer. `base` is a branch name.
  // `commit` is what the merge added to it.
  readMerge(
    repository: string,
    number: number,
  ): Promise<{
    title: string;
    state: PullState;
    base: string;
    commit?: string;
  }>;
  // Never cached, because a merge cannot be undone.
  readMergeFacts(repository: string, number: number): Promise<MergeFacts>;
  // The files that a pull request changes. The list can be cut, so compare their number
  // with the one of the pull request.
  readChangedFiles(repository: string, number: number): Promise<ChangedFile[]>;
  // Only if `head` is still its last commit. The service applies its own rules too.
  mergePull(
    repository: string,
    number: number,
    method: MergeMethod,
    head: string,
  ): Promise<void>;
  // Why the service refused a merge, in its words. `moved` is the branch that changed
  // just before. Undefined when it did not say.
  whyRefused(
    error: unknown,
  ): { reason: string; moved?: "base" | "head" } | undefined;
  // Pull requests in one line, each on the branch of the one below. A service without this
  // group has none. No answer is kept.
  stacks?: Stacks;
  // After a merge, the next read shows what it changed.
  settleMerge(repository: string, url: string): void;
  // Its lists in the table of the paused answers. The name is stored.
  kept: Kept & { name: string };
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
  // The repositories of the projects in Ducky, in lower case and in order.
  repositories(): string[];
  // The work of the projects without a task list, the latest first.
  written(): Written[];
  // The lists that a command of the owner reads: the commands, and what the last run gave.
  lists: {
    get(id: string): Commands | undefined;
    kept(id: string): KeptList | undefined;
    keep(id: string, value: KeptList): void;
    // The tasks that were marked as done, or that the owner closed, at this time or later.
    closedSince(time: number): Set<string>;
    // Why a command cannot run, because it names a file of a project.
    whyRefused(command: string): Promise<string | undefined>;
  };
  // The place that Ducky reads in the account of this service, in the settings of the owner.
  workspace: { get(): string | undefined; save(id: string): void };
}

// What the owner has left at one service that counts the requests of an account.
export interface Limits {
  // Refuses a command while the limit holds it.
  check(args: string[]): void;
  // Runs the commands, and hears in their answers what is left.
  through(run: Read): Read;
  // The limit that holds the requests now. `until` is absent when the service does not say
  // when it ends.
  held(): { until?: number } | undefined;
  level(): Level;
  // What the page shows.
  status(): Points;
  // One line for each hour, or nothing before it ended.
  hourly(): string | undefined;
}

// What Ducky needs from a service on another computer.
export interface Elsewhere {
  // The computers that the service can reach already, for the owner to choose from.
  pairings?(): Promise<{ id: string; name: string }[]>;
  check: {
    what: string;
    help(name: string): string;
    // Rejects when it cannot be used there. The message of a `Refusal` takes the place of `help`.
    run(saved: SavedComputer, link: Link): Promise<unknown>;
  };
  // Copies a repository into a folder that is not there yet.
  clone?(repository: string, folder: string): [string, ...string[]];
}

// What the server half of a service exports. `services/index.ts` has the other half.
export interface Adapter {
  // For the role agents, which reads nothing with these tools.
  agents?(computers?: Computers): Orchestrator;
  // Only for a tool that can run without a window, and then shows nothing.
  hasWindow?(): Promise<boolean>;
  create?(tools: Tools): {
    tasks?: TasksReads;
    code?: CodeReads;
  };
  // Only for a service with a `launcher`: runs its command in the way of now.
  command?(tools: {
    start: Start;
    way(): Way;
    // Only for the public command.
    variables(): Variables;
  }): Read;
  // Only for a service that Ducky also uses on another computer.
  elsewhere?: Elsewhere;
  // Only for a service that counts what the owner asks it.
  limits?(): Limits;
}
