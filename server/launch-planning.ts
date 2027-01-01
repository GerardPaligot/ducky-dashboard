import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type EarlyStart } from "../shared/schema/early.ts";
import { type Corrects } from "../shared/schema/finding-kinds.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type Chooser } from "../shared/schema/reviewer-choice.ts";
import { type ReviewRule } from "../shared/schema/rules.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { jobOf } from "./launch-request.ts";
import { type Catalog, type Source } from "./orchestrators/index.ts";
import { type Asked, type Spot } from "./reading.ts";
import { type Projects, type Services } from "./services.ts";
import { type Bots } from "./storage/bots.ts";
import { type Designs } from "./storage/designs.ts";
import { type Workflows } from "./storage/workflows.ts";
import { type Located } from "./linked.ts";

// What differs for a launch that was approved earlier.
export type Planning = {
  // Checks everything and starts nothing.
  check?: true;
  // The same for a click of the owner that comes later. It never refuses a launch only because
  // it cannot be planned.
  look?: true;
  // Runs just before the start, with no wait in between, and again when a tool
  // made the launch wait for its turn. A reason refuses it.
  gate?: () => string | undefined;
  // The owner asked to send the prompt as it was approved.
  asApproved?: true;
  // The bot was checked when the owner approved it. It may have changed since.
  approvedBot?: boolean;
  // The steps that follow it were checked then too.
  approvedSteps?: true;
  // The reviewers that the owner wants for this task in any case.
  always?: string[];
  // Those that the owner turned on by hand. A rule can still skip them.
  byHand?: string[];
  // When its reviewers are needed, as the owner approved it. Without them, the rules of
  // the project count.
  rules?: ReviewRule[];
  // The same for what its workflow corrects.
  corrects?: Corrects;
  // The same for who chooses its reviewers.
  chooses?: Chooser;
  // Its new worktree starts from code that is not merged yet, in place of the default branch.
  early?: EarlyStart;
  // Ducky starts it without a click.
  planned?: true;
  // A message about something else than a blocked agent, in the conversation of its task.
  asks?: Assignment["asks"];
  // When the owner planned it alone.
  plannedAt?: string;
  // The workflow that starts it, and the branch of its pull request. No task has to
  // link it yet, and one from another branch is refused.
  workflow?: string;
  branch?: string;
  // Only for a step of a workflow before its pull request: the branch of the work, the title
  // of its task and the worktree of its author. The revision is a commit of that branch.
  local?: { branch: string; title: string; place?: string };
  // Completes the prompt of a review of the owner that writes in Ducky, for this task.
  fillReview?: (requestId: string, prompt: string, runId: string) => string;
  // Adds to the prompt how its agent reports, for the first launch of a repair or of rules.
  // Its agent also opens the pull request.
  fillReport?: (
    requestId: string,
    prompt: string,
    profile: ProfileId,
    // Its workflow has no record yet.
    work: Pick<Run, "cleanup" | "lessons" | "repair">,
  ) => string;
  // Completes it with the key to ask for the name of the branch, in the same launches.
  fillName?: (requestId: string, prompt: string) => string;
  // The commit of the base branch, for a fix of conflicts.
  baseRevision?: string;
  // The robot comments that its prompt names.
  sending?: number[];
  // Completes the prompt just before the start. What it adds is only for the agent, so
  // it is in no record.
  fill?: (prompt: string) => string | Promise<string>;
  // Only for a start of a split. Ducky wrote its prompt, so nobody compares it.
  split?: true;
  // Only for a bot with a job of the owner. Ducky wrote its prompt too.
  own?: true;
  // Gives the agent that prepares a split its key.
  fillSplit?: (requestId: string, prompt: string) => string;
  // Gives the agent of a task the key to say how the task ended, and remembers the task.
  fillEnd?: (
    task: Pick<Completion, "digest" | "id" | "projectId" | "title"> & {
      taskId?: string;
    },
    prompt: string,
  ) => string;
  // When the owner clicked.
  askedAt?: string;
  // Since when it waited for a place.
  readyAt?: string;
  // Only for the design of a task. No other start may have a part in one.
  design?: {
    // The file, for the prompt.
    file: string;
    // For the teammate who challenges it: the file of the opinion.
    opinion?: string;
    // For everyone but the builder: its launch, which names the branch.
    branchOf?: string;
    // Keeps the design or the opinion with its launch. The answer undoes it.
    keep?: () => () => void;
    // Why this is not the design that the owner saw.
    refuse?: () => Promise<string | undefined>;
  };
  // Only for an agent that got no answer yet, or whose design changes: the title of its task.
  // The message to it goes only to the agent that did nothing since `updatedAt`. With
  // `reply`, it still waits inside its turn, and its tool takes these answers.
  blocked?: {
    title: string;
    updatedAt?: string;
    reply?: { id: string; answers: Record<string, string> };
  };
  // Only for the conversation of a task: its title, and the worktree of who writes the code.
  talk?: { title: string; place?: string };
  // Only to learn from the reviews of a project.
  learns?: true;
  // Only for a look at a whole project: says where it starts, and runs the start there.
  reading?: <T>(
    asked: Omit<Asked, "commit">,
    start: (spot: Spot) => Promise<T>,
  ) => Promise<T>;
  // Only for an agent of a test on known bugs.
  tests?: true;
  // Only to write the rules that the owner accepted.
  lesson?: {
    value: Lesson;
    // Adds the exact text of the files that it writes, just before the start.
    fill?: (prompt: string) => string;
    // Marks them as applied by this launch. The answer undoes it.
    keep: () => () => void;
  };
};
// What differs for a design that no click started.
export type HowDesigned = Pick<
  Planning,
  | "always"
  | "approvedBot"
  | "approvedSteps"
  | "asApproved"
  | "askedAt"
  | "byHand"
  | "chooses"
  | "corrects"
  | "early"
  | "fillReview"
  | "fillSplit"
  | "gate"
  | "own"
  | "planned"
  | "plannedAt"
  | "readyAt"
  | "rules"
  | "split"
>;

export const error = (status: number, error: string) => ({
  status,
  body: { error },
});
export const ok = (assignment: Assignment, accountChanged?: boolean) => ({
  status: 200,
  body: { assignment, accountChanged },
});

// What stays the same during one launch.
export type Launching = {
  services: Services;
  projects: Projects;
  bots: Bots;
  workflows: Workflows;
  designs: Pick<Designs, "all" | "ofWork">;
  projectSnapshot: (project: Located, catalog: Catalog) => Promise<Snapshot>;
  request: ApprovedLaunch;
  planning: Planning;
  job: ReturnType<typeof jobOf>;
  project: Located;
  catalog: Catalog;
  directory: () => Promise<Catalog>;
  source: Source;
  digest: string;
  replay: () => ReturnType<typeof error> | ReturnType<typeof ok> | undefined;
};
