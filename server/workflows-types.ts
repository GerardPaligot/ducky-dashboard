import { type Early, type EarlySend } from "../shared/schema/early.ts";
import { type BlockedStep } from "../shared/schema/blocks.ts";
import { type CheckEvent } from "../shared/schema/checks.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import {
  type Result,
  type Run,
  type RunState,
  type StepId,
  type LaterId,
} from "../shared/schema/workflows.ts";
import { type FinalFacts } from "./final.ts";
import { type Access, type Hidden } from "./linked.ts";
import { type ComputerId } from "../shared/places.ts";
import { type LocalFacts, type Work } from "./local.ts";
import { type Asking, type Catalog } from "./orchestrators/index.ts";
import { type Launcher } from "./slots-launchers.ts";

// What became of the agent of a step.
export type Turn =
  // The step was never started.
  | { kind: "none" }
  // Or it may work, or it did not start yet. `unread` when its tool does not answer.
  // `asks` when it waits for an answer inside its turn, and its tool can give it one.
  // `away` when its computer does not answer.
  | {
      kind: "working";
      note?: string;
      unread?: true;
      away?: ComputerId;
      asks?: Asking;
    }
  // `rested` once the code service has had the time to show its work.
  | { kind: "done"; rested: boolean }
  // It is at rest, and its tool cannot tell how it ended.
  | { kind: "unsure"; rested: boolean; note: string }
  // It will not finish the step. `gone` when its tool does not have it any more.
  // `hidden` when that tool shows nothing of the project now, and then `gone` only if the
  // agent was at rest before. `failed` when its tool says so, and it is still there.
  | {
      kind: "lost";
      reason: string;
      gone?: true;
      hidden?: Hidden;
      failed?: true;
    };

// Why nothing can be known about a project.
type Doubt = {
  kind: Exclude<Access["kind"], "ready">;
  reason: string;
  away?: ComputerId;
};

// A reviewer, with the name of its bot. One that the owner started has no request.
export type Review = {
  name: string;
  posts: boolean;
  requestId?: string;
  turn: Turn;
  // Only in Ducky: how it ended without a review.
  silent?: "done" | "unsure";
  // Only in Ducky: it works in the folder of the author, or will once it starts.
  inFolder?: boolean;
};

export type Pull = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  // Absent once it ended.
  branch?: string;
  head?: string;
  draft?: boolean;
  // Absent while the code service has not decided.
  conflicts?: boolean;
  // The commit of its base branch, and the name of that branch.
  base?: string;
  into?: string;
  ci?: PR["ci"];
  // Absent when Ducky could not read it.
  intoDefault?: boolean;
  // The owner opened it, and somebody approved it.
  mine?: boolean;
  approved?: boolean;
};

// What Ducky does with a pull request that opens on the branch below. A commit is the one that
// this check saw.
export type StackAction =
  | { do: "push" | "forget" | "link" }
  | { do: "found"; pull: { number: number; url: string; branch: string } }
  | { do: "seen"; commit: string }
  | { do: "adopt"; commit: string; head: string }
  | { do: "replay" | "solved"; onto: string; commit: string }
  | { do: "base"; to: string };

// A fix of conflicts that Ducky started, and the two commits that did not merge.
export type Fix = { head?: string; base?: string };

export type Found = {
  head: string;
  // The robot comments that can be sent.
  open: number[];
  unresolved: number;
  // An agent already answered one of them.
  answered: boolean;
  // The text of the review has some, which have no thread.
  inText: boolean;
  // The improvements in the text of a review, when nobody was asked to correct them.
  toRead?: string[];
  // The findings whose answer names a commit, by their kind.
  fixedKinds?: Result["fixedKinds"];
};

// "unread" when the code service did not answer.
export type Facts = {
  now: number;
  // When the owner last sent an improvement, or 0.
  asked?: number;
  // When its project went on after its last pause, or now while it is paused.
  resumed?: number;
  project?: Doubt;
  // For the conflicts, the turn of the latest fix, unless it is over. For the final
  // check, the one of the last agent that it started.
  turns: Record<Exclude<StepId, "review" | "commit" | "update">, Turn> & {
    // Only for a task that is reviewed in Ducky.
    commit?: Turn;
    // Only for one that started from code that was not merged yet: the last message about it.
    update?: Turn;
    // Only before the workflow, while its design is written.
    design?: Turn;
  };
  // In the order of the approved steps, without those that a review of the owner replaces.
  reviews: Review[];
  // The fixes of conflicts that Ducky started, the latest last.
  fixes?: Fix[];
  // A fix of this commit that the owner started.
  byHand?: "working" | "ended" | Hidden;
  // Absent when there is none.
  pull?: Pull | "unread";
  // The branch of the launch, as its tool named it. Only once a step can need it.
  branch?: string;
  // Why nobody can tell which one it is: several local ones fit, or Git did not answer.
  unclear?: string[] | "unread";
  // The commit that the reviews are about.
  reviewed?: string;
  // The owner started one of the reviews since the workflow stopped.
  reviewedByHand?: true;
  // Ducky already asked for a fix, and it was before that review, or before the late one.
  fixAsked?: boolean;
  // An agent works on the branch, whoever started it. Only for a late reviewer.
  fixing?: boolean;
  // What changed in the worktree of the pull request since the reviews started, and what
  // to do, in sentences. Only once every review ended, and before the fix.
  changes?: string[] | "unread";
  // Only once every review, or the fix, ended.
  findings?: Found | "unread";
  // What its first agent left in its worktree. Only where the owner opens the pull request
  // and the agent can go on without the owner.
  work?: "some" | "none" | "unread";
  // Only with a final check, once the pull request is open.
  final?: Pick<
    FinalFacts,
    "seenAt" | "merges" | "mergedAt" | "heldAt" | "fixing" | "again" | "unread"
  >;
  // Only for a task that is reviewed in Ducky.
  local?: LocalFacts;
  // Only for one that stays on this Mac, once it has a commit: its last commit, in the place
  // of its pull request, and whether the default branch has it.
  here?: { pull: Pull; merged: boolean } | "unread";
};

// `blocked` when only the end of its agent keeps the step from going on, so that the agent
// can start again or get an answer, and `launch` for one of several reviewers. No run keeps
// them.
// With `onlyYou`, nobody but the owner answers the agent, and it says why. `place` is where the
// task waits, when `blocked` does not say it.
type Blockable = {
  blocked?: BlockedStep;
  launch?: string;
  onlyYou?: string;
  place?: "open";
};

export type Waiting = Extract<RunState, { kind: "waiting" }> & Blockable;

export type Stopped = Omit<Extract<RunState, { kind: "stopped" }>, "at"> &
  Blockable;

export type Ready = Omit<Extract<RunState, { kind: "ready" }>, "at">;

// When it ends, `advance` says when.
export type Next = Waiting | Stopped | Ready;

export type Decision =
  | Next
  | { kind: "start"; step: "open" | "commit" }
  | {
      kind: "start";
      step: Exclude<LaterId, "final">;
      pull: Pull;
      findings: number[];
    }
  // The author committed the work, or a late reviewer reads a later commit.
  | { kind: "committed"; work: Work }
  // The reviewers, or the message about these findings, before the pull request.
  | { kind: "local"; step: "review" }
  // `during`: a reviewer still works or did not start, so the task stays at its review.
  | {
      kind: "local";
      step: "fix";
      findings: string[];
      commit: string;
      during?: true;
    }
  // The message that brings the merged code into the branch of a task that started early.
  | {
      kind: "local";
      step: "update";
      by: EarlySend["by"];
      commit: string;
      next: Pick<EarlySend, "onto" | "way" | "conflicts">;
    }
  | ({ kind: "stack" } & StackAction)
  // The branch has that code.
  | { kind: "updated"; end: Omit<NonNullable<Early["end"]>, "at"> }
  // What the final check needs next.
  | { kind: "check" | "send" | "merge"; pull: Pull }
  | ({ kind: "note"; event: CheckEvent } & Blockable)
  // It is ready, and nothing changed.
  | { kind: "same" }
  // The owner merged or closed the pull request, so nothing is left to do.
  | { kind: "over"; step: StepId; reason: string };

// With what the steps ended with, once they did.
export type Decided = { decision: Decision; result?: Result };

// What starts something: a workflow, or a task that ends without a pull request.
export type Holder = Pick<Run, "id" | "projectId" | "state"> & {
  // Whether it still wants this start. Absent for a workflow, whose record says it.
  goesOn?: () => boolean;
};

// What a workflow starts, and what only that start knows.
export type Starting = {
  step: StepId;
  requestId: string;
  orchestrator: OrchestratorId;
  // The agent that gets a message, instead of a new agent. With `talk`, it is the
  // conversation of the task, which does not mind who else works.
  agentId?: string;
  talk?: true;
  launcher: Launcher;
  // Absent for a blocked agent, whose start reads nothing from the code service.
  readsCode?: true;
  // It shares the worktree of its design, whose branch exists already.
  placed?: true;
  // Whether what it belongs to still goes on, when that is not a workflow.
  live?(): boolean;
  // What the task says while it waits.
  hold(note: string): Waiting;
  // Why it must not start now. Read again just before it does.
  off(sourceId: string): string | undefined;
  wasStarted(): boolean;
  begin(
    gate: () => string | undefined,
  ): Promise<{ status: number; body: object | { error: string } }>;
};

// One check of one workflow, while it goes on.
export type Round = {
  // Replaced after each write.
  run: Run;
  readonly facts: Facts;
  readonly catalog: Catalog;
  readonly checkedAt: number;
  readonly now: string;
  // A reviewer that could not start is noted in it.
  readonly reviews: NonNullable<Run["reviews"]>;
  readonly result?: Result;
  readonly pull?: Run["pull"];
  change(next: Next, dismissed?: true): void;
  // The same just before Ducky does something, so that a crash does not lose where it is.
  mark(next: Waiting): void;
};
