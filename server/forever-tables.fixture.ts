// The kinds of workflow that the tests try, and a line for each state that a workflow, a plan
// or a design can have. A state that is missing does not compile. "How to add a state" in
// .agents/docs/quality.md says what to do then.
import { covers } from "../shared/covers.ts";
import { type Block, type BlockedStep } from "../shared/schema/blocks.ts";
import { type CheckEvent, type Verdict } from "../shared/schema/checks.ts";
import {
  type Run,
  type RunState,
  type StepId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import { checkState } from "../shared/final.ts";
import { openChoice } from "../shared/reviewer-choice.ts";
import { type World } from "./forever.fixture.ts";
import { type Kind } from "./forever-team.fixture.ts";
import { type WaitsFor } from "./overdue.ts";
import { type Decision, type Turn } from "./workflows-types.ts";

const kind = <const K extends Record<string, Omit<Kind, "name">>>(kinds: K) =>
  kinds;

const one = { reviewers: 1, fix: "author" } as const;

// Those of `forever.test.ts`.
export const alone = kind({
  "no reviewer": {},
  "a pull request by hand": { opensByHand: true },
  "conflicts for the author": { ...one, conflicts: "author" },
  "conflicts for a bot": { conflicts: "bot" },
  "answers to blocked agents": { answers: true },
});

// Those of `forever-reviews.test.ts`.
export const reviewed = kind({
  "one reviewer": one,
  "two reviewers and a bot that fixes": { reviewers: 2, fix: "bot" },
  "nobody fixes": { reviewers: 1, fix: "nobody" },
  "a rule skips a reviewer": { reviewers: 2, fix: "author", rule: true },
  "improvements to read": { ...one, improves: true },
  "the Chief of Staff chooses": { reviewers: 2, fix: "author", chooses: true },
});

// Those of `forever-local.test.ts`.
export const local = kind({
  "reviewed in Ducky": { ...one, local: "opens" },
  "reviewed in Ducky, with answers": { ...one, local: "opens", answers: true },
  "stays on this Mac": { ...one, local: "stays" },
  "an early start": {
    ...one,
    ...{ local: "opens", early: true, conflicts: "bot" },
  },
});

// Those of `forever-final.test.ts`.
export const finals = kind({
  "merged by you": { final: "you" },
  "merged by you, with answers": { final: "you", answers: true },
});

// Those of `forever-merge.test.ts`.
export const merged = kind({
  "merged by Ducky": { final: "lead" },
  "a merge that gets lost": { final: "lead", loses: true },
  "merged by Ducky, with answers": { final: "lead", answers: true },
});

// That of `forever-all.test.ts`.
export const everything = kind({
  "everything on": {
    ...{ ...one, conflicts: "author", final: "lead", answers: true },
  },
});

export type KindName =
  | keyof typeof alone
  | keyof typeof reviewed
  | keyof typeof local
  | keyof typeof finals
  | keyof typeof merged
  | keyof typeof everything;

// What a story has at most, where all of them take too long to try in CI: how many surprises,
// how often the owner acts (`acts`), and how often an agent does not give what it was asked for
// (`troubles`). The other kinds have no limit. A situation with something left out counts as one
// with a way to the end. The bigger kinds leave out more, because their parts are tried apart:
// "everything on" only shows that these parts fit together. The test prints these numbers, and
// "How to add a state" says what is left out.
export const mostOf: Partial<
  Record<KindName, { surprises?: number; acts?: number; troubles?: number }>
> = {
  "a rule skips a reviewer": { surprises: 1 },
  "two reviewers and a bot that fixes": { surprises: 1 },
  "the Chief of Staff chooses": { surprises: 1, acts: 1, troubles: 2 },
  "conflicts for the author": { surprises: 1, acts: 1, troubles: 2 },
  "conflicts for a bot": { surprises: 1 },
  "answers to blocked agents": { surprises: 1 },
  "reviewed in Ducky, with answers": { surprises: 0, acts: 1, troubles: 3 },
  "an early start": { surprises: 1, acts: 1, troubles: 2 },
  "merged by you": { surprises: 1, acts: 1, troubles: 2 },
  "merged by you, with answers": { surprises: 0, acts: 2, troubles: 2 },
  "merged by Ducky": { surprises: 0, acts: 2, troubles: 3 },
  "a merge that gets lost": { surprises: 0, acts: 0 },
  "merged by Ducky, with answers": { surprises: 0, acts: 0, troubles: 3 },
  "everything on": { surprises: 0, acts: 0, troubles: 1 },
};

export const left = (why: string) => ({ left: why });

// How the key of the search uses a field. "same" when the key has it, "counted" when only
// its number counts, "compared" when only whether two of them are equal.
type Field = "same" | "compared" | "counted" | "left out";

export const runFields = covers<keyof Run>()({
  id: "left out",
  projectId: "left out",
  taskId: "left out",
  repair: "left out",
  lessons: "left out",
  cleanup: "left out",
  title: "left out",
  botId: "left out",
  createdAt: "left out",
  next: "left out",
  undesigned: "left out",
  talks: "left out",
  pull: "left out",
  state: "same",
  result: "same",
  checks: "counted",
  blocks: "counted",
  local: "same",
  early: "same",
  seenHead: "left out",
  heldUntil: "left out",
  continuedAt: "left out",
  waits: "same",
  settled: "compared",
  done: "same",
  reviews: "same",
  rules: "left out",
  corrects: "left out",
  improved: "same",
  skipped: "same",
  chooses: "left out",
  kept: "same",
  choices: "same",
  late: "same",
  dismissed: "same",
  resumed: "same",
  seen: "same",
  again: "same",
  unsure: "left out",
  restored: "left out",
} satisfies Record<keyof Run, Field>);

// The rule of `forever-rules.fixture.ts` that applies to each state.
export const runStates = covers<RunState["kind"]>()({
  waiting: "silence",
  ready: "asks",
  stopped: "resume",
});

// The event of the world, as a part of its name, and the kinds that offer it.
type Told = { by: KindName[]; event: string };

// Where a line is reached: these kinds, and what their world then has.
type Line = { by: KindName[]; seen: (world: World) => boolean };

const at =
  (step: StepId) =>
  ({ run: { done, state } }: World) =>
    !!done?.includes(step) || ("step" in state && state.step === step);

export const steps = covers<StepId>()({
  code: { by: ["no reviewer"], seen: at("code") },
  commit: { by: ["reviewed in Ducky"], seen: at("commit") },
  update: { by: ["an early start"], seen: at("update") },
  open: { by: ["no reviewer"], seen: at("open") },
  review: { by: ["one reviewer"], seen: at("review") },
  fix: { by: ["one reviewer"], seen: at("fix") },
  final: { by: ["merged by you"], seen: at("final") },
  conflicts: { by: ["conflicts for a bot"], seen: at("conflicts") },
} satisfies Record<StepId, Line>);

const blocked =
  (step: BlockedStep) =>
  ({ run }: World) =>
    !!run.blocks?.some((b) => b.step === step);

export const blockedSteps = covers<BlockedStep>()({
  // The designs have a world of their own.
  design: left("forever-designs.test.ts reaches it"),
  code: { by: ["answers to blocked agents"], seen: blocked("code") },
  commit: { by: ["reviewed in Ducky, with answers"], seen: blocked("commit") },
  review: { by: ["reviewed in Ducky, with answers"], seen: blocked("review") },
  fix: { by: ["reviewed in Ducky, with answers"], seen: blocked("fix") },
  update: left("the owner reads its question, as `toUpdate` says"),
  open: { by: ["answers to blocked agents"], seen: blocked("open") },
  conflicts: { by: ["everything on"], seen: blocked("conflicts") },
  final: { by: ["merged by Ducky"], seen: blocked("final") },
} satisfies Record<BlockedStep, Line | { left: string }>);

// The event that leads to it.
export const turns = covers<Turn["kind"]>()({
  none: {
    by: ["one reviewer"],
    seen: ({ launches, run }) =>
      !!run.next.review?.some(
        (r) => !launches.some((l) => l.requestId === r.requestId),
      ),
  },
  working: { by: ["no reviewer"], event: "waits for a permission" },
  done: { by: ["no reviewer"], event: "ends with nothing" },
  unsure: { by: ["no reviewer"], event: "nobody can tell how" },
  lost: { by: ["no reviewer"], event: "fails" },
} satisfies Record<Turn["kind"], Line | Told>);

const waitsFor =
  (what: WaitsFor) =>
  ({ run }: World) =>
    run.waits?.for === what;

export const waits = covers<WaitsFor>()({
  agent: { by: ["merged by you"], seen: waitsFor("agent") },
  // A story goes on once the place is free again.
  place: left("runs-overdue.test.ts reaches it"),
  service: { by: ["merged by you"], seen: waitsFor("service") },
} satisfies Record<WaitsFor, Line | { left: string }>);

const state =
  (...kinds: RunState["kind"][]) =>
  ({ run }: World) =>
    !run.dismissed && kinds.includes(run.state.kind);

const event =
  (kind: CheckEvent["kind"]) =>
  ({ run }: World) =>
    !!run.checks?.some((c) => c.events.some((e) => e.kind === kind));

export const decisions = covers<Decision["kind"]>()({
  waiting: { by: ["no reviewer"], seen: state("waiting") },
  stopped: { by: ["no reviewer"], seen: state("stopped") },
  ready: { by: ["no reviewer"], seen: state("ready") },
  start: { by: ["no reviewer"], seen: (w) => w.publications.length > 0 },
  committed: {
    by: ["reviewed in Ducky"],
    seen: ({ run }) => !!run.local?.commit,
  },
  local: {
    by: ["reviewed in Ducky"],
    seen: ({ run }) => !!run.local?.sends?.length,
  },
  updated: { by: ["an early start"], seen: ({ run }) => !!run.early?.end },
  check: { by: ["merged by you"], seen: ({ run }) => !!run.checks?.length },
  send: { by: ["merged by you"], seen: event("sent") },
  merge: { by: ["merged by Ducky"], seen: event("merging") },
  note: { by: ["merged by you"], seen: event("asked") },
  same: {
    by: ["merged by you"],
    seen: ({ run }) =>
      run.state.kind === "ready" &&
      checkState(run.checks!.at(-1)!).kind === "merge",
  },
  over: { by: ["no reviewer"], seen: (w) => w.pull?.state === "MERGED" },
} satisfies Record<Decision["kind"], Line>);

export const checkEvents = covers<CheckEvent["kind"]>()({
  asked: { by: ["merged by you"], seen: event("asked") },
  sent: { by: ["merged by you"], seen: event("sent") },
  again: { by: ["merged by you"], seen: event("again") },
  outdated: { by: ["merged by you"], seen: event("outdated") },
  merging: { by: ["merged by Ducky"], seen: event("merging") },
  merged: { by: ["merged by you", "merged by Ducky"], seen: event("merged") },
} satisfies Record<CheckEvent["kind"], Line>);

type BlockKind = Block["events"][number]["kind"];

const answered =
  (kind: BlockKind) =>
  ({ run }: World) =>
    !!run.blocks?.some((b) => b.events.some((e) => e.kind === kind));

export const blockEvents = covers<BlockKind>()({
  asked: { by: ["answers to blocked agents"], seen: answered("asked") },
  sent: {
    by: ["answers to blocked agents", "merged by Ducky"],
    seen: answered("sent"),
  },
  over: { by: ["answers to blocked agents"], seen: answered("over") },
} satisfies Record<BlockKind, Line>);

export const verdicts = covers<Verdict["answer"]>()({
  merge: { by: ["merged by you"], event: "says merge" },
  back: { by: ["merged by you"], event: "sends the work back" },
  ask: { by: ["merged by you"], event: "asks the owner" },
  review: { by: ["merged by you"], event: "asks for a proof" },
} satisfies Record<Verdict["answer"], Told>);

// How a question about the reviewers ends.
export const choices = covers<"answer" | "failed" | "open">()({
  answer: {
    by: ["the Chief of Staff chooses"],
    seen: ({ run }) => !!run.choices?.some((c) => c.answer),
  },
  failed: {
    by: ["the Chief of Staff chooses"],
    seen: ({ run }) => !!run.choices?.some((c) => c.failed),
  },
  open: {
    by: ["the Chief of Staff chooses"],
    seen: ({ run }) => !!openChoice(run),
  },
} satisfies Record<string, Line>);

const setting = left("it only changes a setting");

export const requests = covers<WorkflowRequest["type"]>()({
  save: setting,
  merging: setting,
  answering: setting,
  approving: setting,
  guard: setting,
  place: setting,
  rule: setting,
  stop: { by: ["no reviewer"], event: "stops the task" },
  done: { by: ["stays on this Mac"], event: "has the work" },
  dismiss: { by: ["no reviewer"], event: "dismisses it" },
  resume: { by: ["no reviewer"], event: "chooses Resume" },
  review: {
    by: ["a rule skips a reviewer", "the Chief of Staff chooses"],
    event: "starts the skipped reviewer",
  },
  reply: { by: ["merged by you"], event: "writes to the author" },
  answer: { by: ["answers to blocked agents"], event: "answers the agent" },
  tried: { by: ["merged by you, with answers"], event: "tried it" },
  recheck: { by: ["merged by you"], event: "wants another check" },
  resend: { by: ["reviewed in Ducky"], event: "sends the findings again" },
  improve: { by: ["improvements to read"], event: "wants the improvements" },
  anyway: { by: ["reviewed in Ducky"], event: "goes on without the answers" },
  replaced: { by: ["reviewed in Ducky"], event: "replaced the secret" },
} satisfies Record<WorkflowRequest["type"], Told | { left: string }>);

// The lines that a kind has to reach, by the name of their table.
export const lines = {
  ...{ steps, blockedSteps, decisions, checkEvents, blockEvents },
  ...{ choices, requests, turns, verdicts, waits },
} as Record<string, Record<string, Line | Told | { left: string }>>;
