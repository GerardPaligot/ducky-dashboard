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
import { type Limits } from "./forever-explore.fixture.ts";
import { type World } from "./forever.fixture.ts";
import { type Kind } from "./forever-team.fixture.ts";
import { type WaitsFor } from "./overdue.ts";
import { type Decision, type Turn } from "./workflows-types.ts";

const kind = <const K extends Record<string, Omit<Kind, "name">>>(kinds: K) =>
  kinds;

const one = { reviewers: 1, fix: "author" } as const;

const slow = { ...one, reviewers: 2, local: "opens", slow: true } as const;

export const kinds = kind({
  "no reviewer": {},
  "a pull request by hand": { opensByHand: true },
  "conflicts for the author": { ...one, conflicts: "author" },
  "conflicts for a bot": { conflicts: "bot" },
  "answers to blocked agents": { answers: true },
  "one reviewer": one,
  "two reviewers and a bot that fixes": { reviewers: 2, fix: "bot" },
  "nobody fixes": { reviewers: 1, fix: "nobody" },
  "a rule skips a reviewer": { reviewers: 2, fix: "author", rule: true },
  "improvements to read": { ...one, improves: true },
  "the Chief of Staff chooses": { reviewers: 2, fix: "author", chooses: true },
  "reviewed in Ducky": { ...one, local: "opens" },
  "reviewed in Ducky, with answers": { ...one, local: "opens", answers: true },
  "on another computer": { ...one, local: "opens", elsewhere: true },
  "a slow reviewer in Ducky": slow,
  "a slow reviewer on another computer": { ...slow, elsewhere: true },
  "stays on this Mac": { ...one, local: "stays" },
  "an early start": {
    ...one,
    ...{ local: "opens", early: true, conflicts: "bot" },
  },
  "merged by you": { final: "you" },
  "merged by you, with answers": { final: "you", answers: true },
  "merged by Ducky": { final: "lead" },
  "a merge that gets lost": { final: "lead", loses: true },
  "merged by Ducky, with answers": { final: "lead", answers: true },
  "answers after the owner": { final: "lead", answers: "later" },
  "everything on": {
    ...{ ...one, conflicts: "author", final: "lead", answers: true },
  },
});

export type KindName = keyof typeof kinds;

// The kinds that try more or less than `usual`. The bigger ones try less, because the others
// try their parts. Two small ones try more, up to the limit of what is counted there. A
// situation with something left out counts as one with a way to the end.
export const mostOf: Partial<Record<KindName, Limits>> = {
  "conflicts for the author": { wrong: 1, acts: 0 },
  "conflicts for a bot": { wrong: 3, acts: 0 },
  "answers to blocked agents": { wrong: 4, acts: 0 },
  "a slow reviewer in Ducky": { wrong: 0, acts: 0 },
  "a slow reviewer on another computer": { wrong: 0, acts: 0 },
  "an early start": { wrong: 1, acts: 0 },
  "merged by you, with answers": { wrong: 1, acts: 2 },
  "merged by Ducky": { wrong: 2, acts: 0 },
  "everything on": { wrong: 0, acts: 1 },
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
  note: { by: ["merged by Ducky"], seen: event("asked") },
  same: {
    by: ["merged by you"],
    seen: ({ run }) =>
      run.state.kind === "ready" &&
      checkState(run.checks!.at(-1)!).kind === "merge",
  },
  over: { by: ["no reviewer"], seen: (w) => w.pull?.state === "MERGED" },
  // Spread, because the types do not have it before the pull requests on top of each other.
  ...{ stack: left("early-stacks.test.ts tries it, with a real Git") },
} satisfies Record<Decision["kind"], Line | { left: string }>);

export const checkEvents = covers<CheckEvent["kind"]>()({
  asked: { by: ["merged by Ducky"], seen: event("asked") },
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
  ...{ stacking: setting, refining: setting },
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
  // It takes two things that go wrong, and that search is long.
  nothingLeft: left("forever.test.ts plays it"),
  tried: { by: ["merged by you, with answers"], event: "tried it" },
  recheck: { by: ["merged by you"], event: "wants another check" },
  resend: { by: ["reviewed in Ducky"], event: "sends the findings again" },
  improve: { by: ["improvements to read"], event: "wants the improvements" },
  anyway: { by: ["reviewed in Ducky"], event: "goes on without the answers" },
  replaced: { by: ["reviewed in Ducky"], event: "replaced the secret" },
} satisfies Record<WorkflowRequest["type"], Told | { left: string }>);

// The author corrects the first findings while the other reviewer still works.
const overlaps = {
  "a message during the review": {
    by: ["a slow reviewer in Ducky", "a slow reviewer on another computer"],
    seen: ({ agents, launches, run }) =>
      launches.some(
        (l) => l.requestId === run.local?.sends?.at(-1)?.requestId,
      ) &&
      agents.some(
        (a) =>
          a.status === "running" &&
          run.next.review?.some((r) => r.requestId === a.job),
      ),
  },
} satisfies Record<string, Line>;

// The lines that a kind has to reach, by the name of their table.
export const lines = {
  ...{ steps, blockedSteps, decisions, checkEvents, blockEvents },
  ...{ choices, overlaps, requests, turns, verdicts, waits },
} as Record<string, Record<string, Line | Told | { left: string }>>;
