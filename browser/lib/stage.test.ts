import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";
import {
  type DesignState,
  type ShownDesign,
} from "../../shared/schema/designs.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type ShownReport } from "../../shared/schema/reports.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  type CompletionEvent,
  type ShownCompletion,
} from "../../shared/schema/completions.ts";
import { type ShownTalk } from "../../shared/schema/talks.ts";
import { type RunState, type ShownRun } from "../../shared/schema/workflows.ts";
import { countFindings } from "../../shared/local.ts";
import { withServices } from "../../shared/services.ts";
import { pictures } from "../../shared/schema/pictures.ts";
import { read } from "../demo/state.ts";
import { overviewOf } from "./held.ts";
import { type LineId } from "./navigation.ts";
import { onSplitCard } from "./splits.fixture.ts";
import { lastCommitOf } from "./stage-line-comments.ts";
import { settle } from "./stage-lines.ts";
import { versionOf } from "./stage-now.ts";
import { stepOf } from "./stage-path.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf, type Stage } from "./stage.ts";
import { busyTasks, queue, taskNote } from "./work.ts";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const at = "2026-01-02T12:00:00.000Z";
const commit = "a".repeat(40);

const nothing = { tasks: [], unchecked: 0 };
const task: Task = {
  ...{ id: "42", title: "Task 42", url: "" },
  relations: { blockedBy: nothing, blocking: nothing },
};
const project: DuckyProject = withServices({
  ...{ id, name: "Tools", repository: "example/tools", sourceId: "/tools" },
  ...{ workspaceId: "main", workspaceName: "Main" },
  tasks: { tracker: "asana", kind: "project", id: "345" },
});
const pull: PR = {
  ...{ number: 7, title: "Work", branch: "topic", taskIds: ["42"] },
  url: "https://github.com/example/tools/pull/7",
  ...{ ci: "passed", review: "pending", mine: true },
};
const agent: Agent = {
  ...{ orchestrator: "paseo", canStop: true, canOpen: false, id: "writer" },
  ...{ title: "Writer", provider: "codex", updatedAt: at, taskId: "42" },
  ...{ status: "running", progress: { kind: "working" } },
};
const steps: ShownRun["steps"] = [
  { id: "code", requestId: id },
  { id: "open", by: "author" },
  { id: "review", by: other, requestId: other, review: "done" },
  { id: "fix", by: "author" },
  { id: "final", by: other, requestId: other },
];
const run = (state: RunState, more: Partial<ShownRun> = {}): ShownRun => ({
  ...{ id, projectId: id, taskId: "42", title: task.title, createdAt: at },
  ...{ steps, state, pull: { number: 7, url: pull.url } },
  ...more,
});
type Review = NonNullable<ShownRun["steps"][number]["review"]>;
const ready = { kind: "ready", at, open: 0 } as const;
const checked = (
  answer: Partial<NonNullable<Check["answer"]>>,
  ...events: CheckEvent[]
): Check[] => [
  {
    ...{ requestId: other, head: commit, base: "main", at, events },
    answer: { kind: "merge", at, reason: "Every criterion is met.", ...answer },
  },
];
const design = (state: DesignState): ShownDesign => ({
  ...{ id, projectId: id, taskId: "42", title: task.title, state },
  ...{ path: "specs/task-42.md", createdAt: at },
  ...{ designer: { orchestrator: "paseo" }, builder: { requestId: other } },
});
const plan = (state: Plan["state"]): Plan => ({
  ...{ id: other, title: task.title, createdAt: at, awaited: "Work", state },
  condition: { type: "pr", number: 9 },
  request: {
    ...{ requestId: other, orchestrator: "paseo", projectId: id },
    ...{ taskId: "42", profile: "auto", provider: "codex" },
    ...{ instructions: "", prompt: "Work." },
  },
});

const assigned = (more: Partial<Assignment> = {}): Assignment => ({
  ...{ requestId: id, projectId: id, taskId: "42", agentId: agent.id },
  ...{ workspaceId: "main", profile: "auto", provider: "codex" },
  ...{ orchestrator: "paseo", createdAt: at, status: "started" },
  ...more,
});

// Its agent asks the owner.
const asking: Block = {
  ...{ id: other, step: "code", agentId: agent.id, updatedAt: at, at },
  ...{ said: "I need a key.", why: "Its agent ended its turn.", events: [] },
  answer: {
    at,
    answers: [
      {
        ...{ answer: "ask", because: "access", question: "Which key?" },
        ...{ message: "Use it.", reason: "Only you have it." },
      },
    ],
  },
};

const completion = (
  events: CompletionEvent[],
  more: Partial<ShownCompletion> = {},
): ShownCompletion => ({
  ...{ id, projectId: id, taskId: "42", title: task.title, createdAt: at },
  ...{ events, ...more },
});
const result = { kind: "finished", at, result: "It is a cache." } as const;
const judged = (
  answer: "complete" | "back" | "keep" | "ask",
  more: { until?: string; question?: string } = {},
): CompletionEvent => ({
  ...{ kind: "judged", at, requestId: other, answer },
  ...{ reason: "The reason.", ...more },
});

type More = Partial<Snapshot> & { run?: ShownRun; unsent?: true };

const everything = ({ run, unsent: _, ...more }: More): Snapshot => ({
  ...{ agents: [], errors: {}, prs: [], tasks: [task] },
  projects: [project],
  ...(run && { workflows: { saved: [], runs: [run] } }),
  ...more,
});

function shown(more: More = {}, chosen?: string): Stage {
  const view = everything(more);
  const from = { view, overview: view, project, pulls: view.prs };
  const subject = subjectOf(
    { task: view.tasks[0] },
    { ...from, busy: busyTasks(view) },
  );
  return stageOf(subject, { chosen, unsent: more.unsent });
}

const card = (stage: Stage) => [stage.now.kind, stage.words.label];
const path = ({ path }: Stage) =>
  path?.map((p) => `${p.id} ${p.state}`).join(", ");
const lines = (stage: Stage) => stage.lines.map((l) => l.id);
const line = ({ lines }: Stage, id: LineId) =>
  lines.find((l) => l.id === id)?.result;
const tone = ({ lines }: Stage, id: LineId) =>
  lines.find((l) => l.id === id)?.tone;

test("a task that nobody started says if it can start", () => {
  const free = shown();
  assert.deepEqual(card(free), ["start", "Ready"]);
  assert.equal(
    path(free),
    "code later, pull later, review later, merged later",
  );
  // Nothing to say is no line. This one also has which pull request caused the task.
  assert.deepEqual(lines(free), ["costs"]);
  const first = { id: "1", title: "First", url: "", completed: false };
  const blockedBy = { tasks: [first], unchecked: 1 };
  const blocked = shown({
    tasks: [{ ...task, relations: { blockedBy, blocking: nothing } }],
  });
  assert.deepEqual(card(blocked), ["start", "Blocked by 2 tasks"]);
  assert.equal(line(blocked, "tasks"), "Blocked by 2 tasks");
  // Without its relations, Ducky does not say that it is ready.
  const { relations: _, ...unread } = task;
  assert.deepEqual(card(shown({ tasks: [unread] })), ["start", "Open"]);
});

test("the card follows the workflow of a task from the code to the merge", () => {
  const waiting = (
    step: "code" | "review" | "final",
    more?: Partial<ShownRun>,
  ) => shown({ run: run({ kind: "waiting", step }, more), prs: [pull] });
  const coding = waiting("code", { pull: undefined });
  assert.deepEqual(card(coding), ["run", "Writing the code"]);
  assert.equal(
    path(coding),
    "code now, pull later, review later, final later, merged later",
  );
  const reviewing = waiting("review");
  assert.deepEqual(card(reviewing), ["run", "Reviewing #7"]);
  assert.equal(
    path(reviewing),
    "code done, pull done, review now, final later, merged later",
  );
  const mergeable = shown({ run: run(ready, { checks: checked({}) }) });
  assert.deepEqual(card(mergeable), ["run", "Ready to merge"]);
  assert.equal(
    path(mergeable),
    "code done, pull done, review done, final done, merged you",
  );
  for (const [by, label] of [
    ["ducky", "Merged by Ducky"],
    ["you", "Merged by you"],
  ] as const) {
    const over = { kind: "stopped", step: "final", reason: "Merged.", at };
    const merged = shown({
      run: run(over as RunState, {
        checks: checked({}, { kind: "merged", at, by }),
        dismissed: true,
      }),
    });
    assert.deepEqual(card(merged), ["run", label]);
    assert.match(path(merged)!, /^(\w+ done(, )?)+$/);
  }
});

test("the card asks what the workflow asks, and the path says where", () => {
  const checks = checked({
    ...{ kind: "ask", because: "scope", question: "Must it have both?" },
  });
  const asks = shown({ run: run(ready, { checks }) });
  assert.deepEqual(card(asks), ["run", "Needs you"]);
  assert.equal(asks.words.text, "Must it have both?");
  assert.equal(
    path(asks),
    "code done, pull done, review done, final you, merged later",
  );
  const waiting = { kind: "waiting", step: "open" } as const;
  const blocked = shown({
    agents: [agent],
    run: run(waiting, { blocks: [asking], pull: undefined }),
  });
  assert.deepEqual(card(blocked), ["run", "Needs you"]);
  assert.equal(blocked.words.text, "Which key?");
  assert.match(path(blocked)!, /pull you/);
  const reason = "The review did not end.";
  const stopped = { kind: "stopped", step: "review", reason, at } as const;
  const held = shown({ run: run(stopped) });
  assert.deepEqual(card(held), ["run", "Workflow stopped"]);
  assert.match(path(held)!, /pull done, review you, final later/);
});

test("the card asks what a designer asks, and its history stays after the decision", () => {
  const blocks = [{ ...asking, step: "design" as const }];
  const state = { kind: "missing", asks: true, reason: "Which key?" } as const;
  const waits: Agent = {
    ...agent,
    ...{ status: "waiting", asksInTask: true, progress: undefined },
  };
  const asks = shown({
    agents: [waits],
    designs: [{ ...design(state), blocks }],
  });
  assert.deepEqual(card(asks), ["design", "Needs you"]);
  assert.equal(asks.words.text, "Which key?");
  // Its agent does not ask the same again.
  assert.deepEqual(asks.others, []);
  assert.doesNotMatch(line(asks, "agents")!, /Needs an answer/);
  assert.equal(line(asks, "decisions"), "An agent stopped early");
  const looked = { ...design({ kind: "working", looked: true }), blocks };
  assert.deepEqual(card(shown({ designs: [looked] })), [
    ...["design", "The Chief of Staff is looking"],
  ]);
  const built = shown({
    designs: [{ ...design({ kind: "skipped", at }), blocks }],
    run: run({ kind: "waiting", step: "code" }, { pull: undefined }),
  });
  assert.deepEqual(card(built), ["run", "Writing the code"]);
  assert.equal(line(built, "decisions"), "An agent stopped early");
});

test("a workflow that the owner took away counts as none, unless it was merged", () => {
  const over = (reason: string) =>
    shown({
      run: run(
        { kind: "stopped", step: "review", reason, at },
        { dismissed: true },
      ),
    });
  const ended = over("You stopped it.");
  assert.deepEqual(card(ended), ["start", "Ready"]);
  assert.match(path(ended)!, /^code later/);
  // What it did can still be read.
  assert.match(line(ended, "steps")!, /^Workflow stopped/);
  assert.deepEqual(card(over("The pull request was merged.")), [
    "run",
    "Merged",
  ]);
});

test("work after a merge comes before the workflow that is over", () => {
  const over = { kind: "stopped", step: "final", reason: "Merged.", at };
  const merged = run(over as RunState, {
    checks: checked({}, { kind: "merged", at, by: "you" }),
    dismissed: true,
  });
  const next = {
    ...{ ...pull, number: 8, url: "https://github.com/example/tools/pull/8" },
  };
  const opened = shown({ run: merged, prs: [next] });
  assert.equal(opened.now.kind, "pull");
  assert.match(path(opened)!, /pull done, review now, merged later/);
  const later = shown({ run: merged, agents: [{ ...agent, id: "later" }] });
  assert.deepEqual(card(later), ["agents", "1 agent is working"]);
  assert.match(path(later)!, /^code now/);
  // Its own agent and its own pull request are not new.
  const assignments = [assigned()];
  assert.deepEqual(
    card(shown({ run: merged, prs: [pull], agents: [agent], assignments })),
    ["run", "Merged by you"],
  );
});

test("a workflow that the owner dismissed can still be answered", () => {
  const checks = checked({ kind: "ask", question: "Which one?" });
  const more = {
    run: run(ready, { checks, seen: true }),
    prs: [{ ...pull, ci: "failed" as const }],
  };
  const stage = shown(more);
  assert.deepEqual(card(stage), ["pull", "CI failed"]);
  assert.deepEqual(
    stage.others.map((o) => o.reason),
    ["Needs you"],
  );
  assert.match(path(stage)!, /final done/);
  const asked = shown(more, stage.others[0].id);
  assert.deepEqual(card(asked), ["run", "Needs you"]);
  // It is there once.
  assert.deepEqual(
    asked.others.map((o) => o.reason),
    ["CI failed"],
  );
  assert.deepEqual(shown({ ...more, prs: [pull] }).others, []);
  // One that ended for good asks nothing.
  const gone = { ...more, run: { ...more.run, dismissed: true as const } };
  assert.deepEqual(shown(gone).others, []);
});

test("nobody guesses what became of a pull request that is not open", () => {
  const left = { ...agent, status: "done" as const, progress: undefined };
  const alone = shown({ agents: [left] });
  assert.match(path(alone)!, /^code now/);
  const gone = shown({ agents: [{ ...left, prNumber: 7 }] });
  assert.equal(gone.now.kind, "agents");
  assert.equal(path(gone), undefined);
  // Nothing is left to read, so the card offers a new start.
  const progress = { kind: "finished" } as const;
  const over = shown({ agents: [{ ...left, prNumber: 7, progress }] });
  assert.equal(over.now.kind, "start");
  assert.equal(path(over), undefined);
});

test("a review in Ducky that did not end well is not called clean", () => {
  const local = { ...countFindings([]), sends: [], correcting: 0, queued: 0 };
  const said = (review: "done" | "failed" | "working") =>
    line(
      shown({
        run: run(
          { kind: "waiting", step: "review" },
          { local, steps: steps.map((s) => (s.review ? { ...s, review } : s)) },
        ),
      }),
      "comments",
    );
  assert.equal(said("done"), "Nothing found");
  assert.equal(said("failed"), "No review yet");
  assert.equal(said("working"), undefined);
});

test("a design to read, a planned agent and a silent source have a card", () => {
  const version = "a".repeat(64);
  const drawn = shown({
    designs: [design({ kind: "review", version, words: 9 })],
  });
  assert.deepEqual(card(drawn), ["design", "Design to review"]);
  assert.match(path(drawn)!, /^code you/);
  assert.equal(line(drawn, "design"), "Design to review");
  // It takes the place of the workflow that stopped before it.
  const reason = "The review did not end.";
  const stopped = run({ kind: "stopped", step: "review", reason, at });
  const redrawn = shown({
    ...{ run: stopped, agents: [agent], prs: [pull] },
    designs: [design({ kind: "review", version, words: 9 })],
  });
  assert.deepEqual(card(redrawn), ["design", "Design to review"]);
  assert.match(path(redrawn)!, /^code you, pull later/);
  assert.match(line(redrawn, "steps")!, /^Workflow stopped/);
  assert.equal(tone(redrawn, "steps"), undefined);
  const planned = shown({
    plans: { paused: false, list: [plan({ kind: "waiting" })] },
  });
  assert.deepEqual(card(planned), ["plan", "“Write the code” is planned"]);
  // The card says it, so no line repeats it.
  assert.ok(!lines(planned).includes("agents"));
  const failed = plan({ kind: "stopped", reason: "Its tool is off." });
  const refused = shown({ plans: { paused: false, list: [failed] } });
  assert.equal(refused.now.kind, "plan");
  assert.match(path(refused)!, /^code you/);
  const silent = shown({ errors: { paseo: "Paseo does not answer." } });
  assert.deepEqual(card(silent), ["unread", "Not known"]);
  assert.equal(silent.words.text, "Paseo does not answer.");
  // Ducky does not guess where it is.
  assert.equal(path(silent), undefined);
  const done = shown({ tasks: [{ ...task, completed: true }] });
  assert.deepEqual(
    [card(done), path(done)],
    [["completed", "Completed"], undefined],
  );
});

test("a task without a workflow is where its agents and its pull requests are", () => {
  const working = shown({ agents: [agent] });
  assert.deepEqual(card(working), ["agents", "1 agent is working"]);
  assert.match(path(working)!, /^code now, pull later/);
  const left = { ...agent, status: "done" as const };
  const forgotten = shown({
    agents: [{ ...left, progress: { kind: "not-pushed" } }],
  });
  assert.deepEqual(card(forgotten), ["agent", "Not pushed"]);
  assert.match(path(forgotten)!, /pull you/);
  const open = shown({ prs: [pull] });
  assert.equal(open.now.kind, "pull");
  assert.match(path(open)!, /pull done, review now, merged later/);
  for (const [more, label, place] of [
    [{ ci: "failed" }, "CI failed", /code done, pull you/],
    [{ conflicts: true }, "Has conflicts", /code done, pull you/],
    [{ review: "changes" }, "Changes requested", /pull done, review you/],
  ] as const) {
    const stage = shown({ prs: [{ ...pull, ...more }] });
    assert.deepEqual(card(stage), ["pull", label]);
    assert.match(path(stage)!, place, label);
  }
});

test("the path has only the steps of the workflow, in their order", () => {
  const [code, open, review, fix] = steps;
  const parts = (steps: ShownRun["steps"]) =>
    shown({
      run: run({ kind: "waiting", step: "code" }, { pull: undefined, steps }),
    }).path!.map((p) => p.id);
  assert.deepEqual(parts([code, open]), ["code", "pull", "merged"]);
  // A review in Ducky comes before the pull request.
  const commit = { id: "commit", by: "author" } as const;
  assert.deepEqual(parts([code, commit, review, fix, open]), [
    ...["code", "review", "pull", "merged"],
  ]);
  // Before the start, the workflow of the project says it.
  const saved = { sourceId: "/tools", on: true, openPR: true, final: other };
  const boss: Bot = {
    ...{ id: other, sourceId: "/tools", name: "Boss", picture: pictures[0] },
    ...{ kind: "chief", instructions: "", comments: false },
    settings: { orchestrator: "paseo", account: "", provider: "codex" },
  };
  const before = (on: boolean, more: Partial<Bot> = {}, also: More = {}) =>
    shown({
      bots: [{ ...boss, ...more }],
      workflows: { saved: [{ ...saved, on }], runs: [] },
      ...also,
    }).path;
  assert.deepEqual(
    before(true)?.map((p) => p.id),
    ["code", "pull", "final", "merged"],
  );
  // One that can no longer do it starts nothing.
  for (const more of [{ kind: "implementer" }, { deleted: true }] as const)
    assert.deepEqual(
      before(true, more)?.map((p) => p.id),
      ["code", "pull", "merged"],
    );
  const reviewed = { ...saved, review: [other], final: undefined };
  const workflows = { saved: [reviewed], runs: [] };
  for (const [kind, parts] of [
    ["reviewer", ["code", "pull", "review", "merged"]],
    ["implementer", ["code", "pull", "merged"]],
  ] as const)
    assert.deepEqual(
      before(true, { kind }, { workflows })?.map((p) => p.id),
      parts,
    );
  // A new design starts the workflow again, whatever an earlier agent did.
  const version = "a".repeat(64);
  const designs = [design({ kind: "review", version, words: 9 })];
  assert.deepEqual(
    before(true, {}, { agents: [agent], designs })?.map((p) => p.id),
    ["code", "pull", "final", "merged"],
  );
  assert.deepEqual(
    before(false)?.map((p) => p.id),
    ["code", "pull", "review", "merged"],
  );
});

test("the number of steps that are done is the one of their list", () => {
  const said = (state: RunState, more?: Partial<ShownRun>) =>
    line(shown({ run: run(state, more) }), "steps");
  const review = (review: "done" | "working" | "failed") => ({
    steps: steps.map((s) => (s.review ? { ...s, review } : s)),
  });
  const reason = "The pull request was merged.";
  const merged = { kind: "stopped", step: "review", reason, at } as const;
  // Merged on GitHub, before the end of the review.
  assert.equal(said(merged, review("working")), "Merged · 2 of 5 done");
  assert.equal(said(merged, review("failed")), "Merged · 2 of 5 done");
  assert.equal(said(merged, review("done")), "Merged · 3 of 5 done");
  // Nobody had to fix anything, and only the final check asks.
  const checks = checked({ kind: "ask", question: "Which one?" });
  assert.equal(said(ready, { checks }), "Needs you · 4 of 5 done");
  assert.match(said(ready, { checks, seen: true })!, /5 of 5 done$/);
  const over = { ...merged, step: "final" } as const;
  const byDucky = checked({}, { kind: "merged", at, by: "ducky" });
  assert.equal(
    said(over, { checks: byDucky }),
    "Merged by Ducky · 5 of 5 done",
  );
});

test("each step of a workflow has one state, wherever the page says it", () => {
  const became = (
    state: RunState,
    { review = "done", ...more }: Partial<ShownRun> & { review?: Review } = {},
  ) => {
    const all = steps.map((s) => (s.review ? { ...s, review } : s));
    const one = run(state, { steps: all, ...more });
    return one.steps.map((s) => stepOf(one, s)).join(", ");
  };
  const waiting = { kind: "waiting", step: "review" } as const;
  const stopped = { ...waiting, kind: "stopped", reason: "No.", at } as const;
  assert.equal(
    became(waiting, { review: "working" }),
    "done, done, review-working, next, next",
  );
  // The other one goes on, or it starts again after a stop.
  assert.match(became(waiting, { review: "waiting" }), /review-waiting/);
  assert.equal(
    became(stopped, { review: "waiting" }),
    "done, done, next, next, next",
  );
  assert.match(became(ready, { review: "skipped" }), /^done, done, skipped,/);
  // The work went back to an earlier step.
  const conflicts = { kind: "waiting", step: "conflicts" } as const;
  assert.match(became(conflicts), /^done, done, review-done, next/);
  const blocks: Block[] = [asking];
  const coding = { kind: "waiting", step: "open" } as const;
  assert.match(became(coding, { blocks, pull: undefined }), /^done, asks/);
});

test("the card says since when an agent works, only if Ducky knows it", () => {
  const since = (more: More) => shown(more).words.since;
  const [first, last] = [
    "2026-01-01T08:00:00.000Z",
    "2026-01-01T09:00:00.000Z",
  ];
  // The last activity is not the start.
  assert.equal(since({ agents: [agent] }), undefined);
  const again = [
    assigned({ createdAt: first }),
    assigned({ requestId: other, createdAt: last }),
    assigned({ createdAt: at, taskId: "43" }),
  ];
  assert.equal(since({ agents: [agent], assignments: again }), last);
  const second = { ...agent, id: "second" };
  const assignments = [
    assigned({ createdAt: last }),
    assigned({ agentId: "second", createdAt: first }),
  ];
  assert.equal(since({ agents: [agent, second], assignments }), first);
});

test("the card says that the tool of its work does not answer", () => {
  const errors = { paseo: "Timed out." };
  const said = /^Paseo does not answer now\.$/;
  const waiting = run({ kind: "waiting", step: "code" }, { pull: undefined });
  const asked: Agent = {
    ...{ ...agent, status: "done" },
    progress: { kind: "not-pushed" },
  };
  for (const more of [
    { agents: [agent] },
    { agents: [asked] },
    { agents: [agent], run: waiting },
    { designs: [design({ kind: "working" })] },
  ]) {
    assert.equal(shown(more).silence, undefined);
    assert.match(shown({ ...more, errors }).silence ?? "", said);
    // Another tool has no part in it.
    assert.equal(
      shown({ ...more, errors: { orca: "Timed out." } }).silence,
      undefined,
    );
  }
  // What the owner has to do does not depend on it.
  const checks = checked({});
  assert.equal(
    shown({ agents: [agent], run: run(ready, { checks }), errors }).silence,
    undefined,
  );
});

test("the color of a line says how much it matters", () => {
  const launch = (status: Assignment["status"]) =>
    tone(
      shown({
        agents: [agent],
        assignments: [assigned({ agentId: undefined, status })],
      }),
      "agents",
    );
  assert.equal(launch("failed"), "failed");
  assert.equal(launch("uncertain"), "waiting");
  assert.equal(launch("pending"), "running");
  const files = ["src/app.ts"];
  const against = (files: string[]) =>
    shown({
      prs: [pull],
      overlaps: {
        leftOut: {},
        list: [
          {
            ...{ projectId: id, at, outdated: false },
            sides: [
              { item: pull.url, taskIds: ["42"] },
              { item: "other", taskIds: ["43"] },
            ],
            result: { kind: "compared", files, skipped: ["go.sum"] },
          },
        ],
      },
    });
  assert.equal(line(against(files), "overlaps"), "Overlaps 1 task");
  assert.equal(tone(against(files), "overlaps"), "blue");
  assert.equal(tone(against([]), "overlaps"), undefined);
});

test("the conversation with the Chief of Staff is no agent of its task", () => {
  const talker: Agent = {
    ...{ ...agent, id: "talker", title: "Boss", taskId: undefined },
    ...{ progress: { kind: "chat" }, chat: id, talk: id },
  };
  const talk: ShownTalk = {
    ...{ id: other, work: id, projectId: id, taskId: "42", at },
    ...{ orchestrator: "paseo", agentId: talker.id, state: { kind: "open" } },
    actions: [{ at, do: "check" }],
  };
  // Its launch, and a check that is a message in it.
  const launches = [
    assigned(),
    assigned({ requestId: other, agentId: "talker", profile: "task-lead" }),
    assigned({
      requestId: "00000000-0000-4000-8000-000000000003",
      ...{ agentId: "talker", profile: "final-checker" },
    }),
  ];
  const shownAs = (status: Agent["status"]) =>
    shown({
      ...{ agents: [agent, { ...talker, status }], talks: [talk] },
      ...{ assignments: launches, run: run({ kind: "waiting", step: "code" }) },
    });
  const works = shownAs("running");
  assert.deepEqual(
    [works.subject.agents.length, works.subject.missing.length],
    [1, 0],
  );
  assert.equal(works.needed, false);
  assert.equal(
    works.lines.find((l) => l.id === "decisions")?.result,
    "1 request in the conversation",
  );
  // A permission that it waits for needs the owner, as the list says.
  const asks = shownAs("waiting");
  assert.equal(asks.needed, true);
  assert.equal(asks.now.kind === "agent" && asks.now.agent.id, "talker");
  assert.deepEqual(
    [asks.words.label, asks.words.tone],
    ["Waits for a permission", "waiting"],
  );
  assert.equal(asks.path?.[0].state, "you");
});

test("the conversation about work without a task is none of its agents", () => {
  const { taskId: _, ...repair } = run({ kind: "waiting", step: "final" });
  const check = assigned({ requestId: other, agentId: "talker" });
  const agents: Agent[] = [
    agent,
    { ...agent, id: "talker", chat: id, talk: id },
  ];
  const view = everything({
    ...{ agents, run: repair, assignments: [assigned(), check] },
  });
  const { agents: found } = subjectOf(
    { run: repair },
    { ...{ view, overview: view, project, pulls: [] }, busy: new Set() },
  );
  assert.deepEqual(
    found.map((a) => a.id),
    ["writer"],
  );
});

test("the first need is the card, and the owner can take another one", () => {
  const asking: Agent = {
    ...{ ...agent, id: "asking", status: "waiting" },
    progress: { kind: "answer" },
  };
  const more = {
    agents: [asking],
    run: run({ kind: "stopped", step: "review", reason: "No.", at }),
    prs: [{ ...pull, ci: "failed" as const }],
  };
  const all = queue(everything(more)).map((i) => i.reason);
  assert.deepEqual(all, ["Needs an answer", "Workflow stopped", "CI failed"]);
  const stage = shown(more);
  assert.deepEqual(
    [stage.words.label, ...stage.others.map((o) => o.reason)],
    all,
  );
  const [chosen] = stage.others;
  const next = shown(more, chosen.id);
  assert.equal(next.words.label, "Workflow stopped");
  assert.deepEqual(
    next.others.map((o) => o.reason),
    ["Needs an answer", "CI failed"],
  );
  // One that is settled gives its place back.
  assert.equal(
    shown({ agents: [asking] }, chosen.id).words.label,
    "Needs an answer",
  );
});

test("the same pull request is one thing to do, with all its reasons", () => {
  const stuck = { ...pull, conflicts: true };
  const { now, others, words } = shown({
    prs: [stuck],
    fixes: [{ url: pull.url, state: "remain" }],
  });
  assert.equal(now.kind, "pull");
  assert.equal(words.label, "Conflicts remain · Has conflicts");
  assert.deepEqual(others, []);
});

test("what matters first at a stage comes first, and an empty line is absent", () => {
  const images = {
    ...{ url: pull.url, commit, outdated: false, takenAt: at },
    pairs: [
      {
        ...{ title: "Home", size: "wide" as const },
        after: { src: "a.png", width: 1, height: 1 },
      },
    ],
  };
  const at4 = (state: RunState, more?: Partial<ShownRun>) =>
    lines(
      shown({
        ...{ agents: [agent], prs: [pull], screenshots: [images] },
        run: run(state, { checks: checked({}), ...more }),
      }),
    );
  const all = ["agents", "costs", "decisions", "history", "pulls", "screens"];
  const merged = checked({}, { kind: "merged", at, by: "you" });
  const orders = [
    at4({ kind: "waiting", step: "code" }),
    at4({ kind: "waiting", step: "open" }),
    at4({ kind: "waiting", step: "review" }),
    at4(ready, { checks: checked({ kind: "ask" }) }),
    at4(ready),
    at4(ready, { checks: merged }),
  ];
  for (const order of orders)
    assert.deepEqual(order.toSorted(), [...all, "steps"].toSorted());
  assert.deepEqual(
    orders.map((order) => order[0]),
    ["decisions", "decisions", "decisions", "decisions", "decisions", "costs"],
  );
  assert.deepEqual(
    orders.map((order) => order[1]),
    ["agents", "pulls", "pulls", "screens", "screens", "decisions"],
  );
  assert.equal(
    line(shown({ screenshots: [images], prs: [pull] }), "screens"),
    "1 image",
  );
});

test("a text that was not sent has a line, also without a check", () => {
  assert.equal(line(shown(), "decisions"), undefined);
  assert.deepEqual(shown({ unsent: true }).lines[0], {
    ...{ id: "decisions", result: "Text that was not sent" },
    tone: "waiting",
  });
});

test("a text of the owner belongs to one question", () => {
  const versions = [
    run(ready, { checks: checked({ kind: "ask" }) }),
    run(ready, { checks: checked({ kind: "ask" }, { kind: "outdated", at }) }),
    run({ kind: "waiting", step: "final" }),
    // Ducky could not send the answer, so the same question is back.
    ...[[], [{ kind: "asked", at, reason: "It was not sent." }]].map((events) =>
      run(
        { kind: "waiting", step: "open" },
        { blocks: [{ ...asking, events } as Block] },
      ),
    ),
  ].map((run) => versionOf({ kind: "run", run }));
  assert.equal(new Set(versions).size, 5);
});

test("a line that the owner reads does not move, and a new one finds its place", () => {
  const before: LineId[] = ["agents", "steps", "history"];
  const next: LineId[] = ["comments", "steps", "pulls", "agents"];
  assert.deepEqual(settle(before, next, new Set()), next);
  assert.deepEqual(settle(before, next, new Set<LineId>(["history"])), [
    ...["comments", "agents", "steps", "pulls", "history"],
  ]);
  // Only what is held stays without something to say.
  assert.deepEqual(settle(before, next, new Set<LineId>(["steps"])), [
    ...["comments", "agents", "steps", "pulls"],
  ]);
});

test("a task without a pull request goes from its work to its end", () => {
  const checking = {
    ...{ kind: "checking", at, requestId: other, digest: "" },
  } as const;
  const approved = { kind: "approved", at, comment: "" } as const;
  const later = "2999-01-01";
  for (const [events, label, expected] of [
    [
      [{ kind: "question", at, question: "Which?", recommend: "A." }],
      ...["Needs your answer", "work you, final later, completed later"],
    ],
    [
      [{ kind: "silent", at, reason: "It said nothing." }],
      ...["Needs your answer", "work you, final later, completed later"],
    ],
    [
      [result, checking],
      ...["Checking the result", "work done, final now, completed later"],
    ],
    [
      [result, judged("ask", { question: "Is it enough?" })],
      ...["Needs your answer", "work done, final you, completed later"],
    ],
    [
      [result, { kind: "asked", at, reason: "It is public." }],
      ...["Result ready", "work done, final you, completed later"],
    ],
    [
      [result, judged("keep", { until: later })],
      ...["Kept open", "work done, final done, completed later"],
    ],
    [
      [result, judged("keep", { until: "2020-01-01" })],
      ...["Kept open", "work done, final done, completed you"],
    ],
    [
      [result, judged("complete")],
      ...["Completing", "work done, final done, completed now"],
    ],
    [
      [result, approved],
      ...["Completing", "work done, final done, completed now"],
    ],
  ] as [CompletionEvent[], string, string][]) {
    const stage = shown({ completions: [completion(events)] });
    assert.deepEqual(card(stage), ["result", label]);
    assert.equal(path(stage), expected, label);
  }
  const over: CompletionEvent = { kind: "completed", at, by: "ducky" };
  const done = shown({
    tasks: [{ ...task, completed: true }],
    completions: [completion([result, judged("complete"), over])],
  });
  assert.deepEqual(card(done), ["completed", "Completed"]);
  assert.equal(path(done), "work done, final done, completed done");
  // It stays after its agent and its worktree.
  assert.equal(line(done, "decisions"), "1 result · 1 check of it");
});

test("the result of an agent takes the place of what its workflow says", () => {
  const stage = shown({
    run: run({ kind: "waiting", step: "code" }, { pull: undefined }),
    completions: [completion([result])],
  });
  assert.deepEqual(card(stage), ["result", "Checking the result"]);
  const old = completion([], { unread: true });
  assert.deepEqual(card(shown({ completions: [old] })), [
    "result",
    "Result to read",
  ]);
});

test("a workflow that still runs keeps its place beside another result", () => {
  const working = run(
    { kind: "waiting", step: "review" },
    { id: other, taskId: "42" },
  );
  const alone = shown({ run: working });
  for (const ended of [
    completion([result], { hold: { note: "It waits.", busy: true } }),
    completion([], { unread: true }),
  ]) {
    const both = shown({ run: working, completions: [ended] });
    assert.deepEqual(card(both), card(alone));
    assert.equal(path(both), path(alone));
  }
  // A question still needs the owner.
  const asks = completion([result, { kind: "asked", at, reason: "Read it." }]);
  assert.deepEqual(card(shown({ run: working, completions: [asks] })), [
    "result",
    "Result ready",
  ]);
});

test("the decisions keep the results before the last one", () => {
  const over = { kind: "over", at, reason: "Another agent began." } as const;
  const done = shown({
    completions: [
      completion([result, judged("keep"), over]),
      completion([result], { id: other }),
    ],
  });
  assert.equal(line(done, "decisions"), "2 results · 1 check of it");
});

test("every task of the demo says on its screen what the lists say", () => {
  const overview = read();
  const lists = [
    { view: overview, tasks: overview.tasks },
    ...(overview.projects ?? []).map((p) => {
      const tasks = overview.tasks.filter((t) =>
        overview.workflows?.runs.some(
          (r) => r.projectId === p.id && r.taskId === t.id,
        ),
      );
      const view = { ...overview, ...overviewOf(overview, tasks, p.id) };
      return { view: { ...view, tasks: overview.tasks }, tasks };
    }),
  ];
  const seen = new Set<string>();
  for (const { view, tasks } of lists) {
    const busy = busyTasks(overview, view);
    const needs = queue(view, overview);
    for (const task of tasks) {
      const from = { view, overview, busy, pulls: overview.prs };
      const subject = subjectOf({ task }, from);
      const { free, lines, now, others, path, words } = stageOf(subject);
      seen.add(now.kind);
      const texts = [
        ...[...onSplitCard(task.id, overview), ...(free ? ["Ready"] : [])],
        ...[words.label, ...others.map((o) => o.reason)],
        ...lines.map((l) => l.result),
      ].join(" · ");
      for (const text of taskNote(task, view, busy)?.text.split(" · ") ?? [])
        assert.ok(texts.includes(text), `${task.title}: ${text} in ${texts}`);
      // The first thing of the list about this task is the card.
      const own = needs.filter(
        ({ entry: { kind, value } }) =>
          (kind === "Workflow" || kind === "Design") &&
          value.taskId === task.id,
      );
      for (const { reason } of own)
        assert.ok(
          texts.includes(reason) || reason === "To try yourself",
          task.title,
        );
      if (own.length && !others.length)
        assert.ok(["run", "design"].includes(now.kind), task.title);
      assert.ok((path ?? []).filter((p) => p.state === "you").length <= 1);
      assert.equal(new Set(lines.map((l) => l.id)).size, lines.length);
    }
  }
  assert.ok(seen.size > 5, [...seen].join(", "));
});

test("the reports have one line after the decisions, once a bot ended", () => {
  const report = (n: number, state: ShownReport["state"]): ShownReport => ({
    ...{ id: "00000000-0000-4000-8000-00000000001" + n, state },
    use: "reviewer",
  });
  const having = (...states: ShownReport["state"][]) =>
    shown({
      ...{ agents: [agent], prs: [pull] },
      run: run(ready, {
        ...{ checks: checked({}), reports: states.map((s, i) => report(i, s)) },
      }),
    });
  assert.equal(line(having(), "reports"), undefined);
  assert.equal(line(having("checked"), "reports"), "1 report");
  assert.equal(
    line(having("checked", "partly", "unchecked", "missing"), "reports"),
    "3 reports · 1 not all checked · 1 with nothing checked · 1 without a report",
  );
  assert.equal(line(having("missing"), "reports"), "1 without a report");
  const order = lines(having("checked"));
  assert.equal(order.indexOf("reports"), order.indexOf("decisions") + 1);
});

test("the last commit is the one of the pull request, else the one in Ducky", () => {
  const url = pull.url;
  const lastOf = (more: Partial<ShownRun>, prs: PR[] = []) =>
    lastCommitOf({ prs, run: run(ready, more) } as unknown as Parameters<
      typeof lastCommitOf
    >[0]);
  const head = { ...pull, headRefOid: "b".repeat(40) };
  const local = { commit, sends: [] as string[] } as ShownRun["local"];
  assert.equal(lastOf({ local, pull: undefined }), commit);
  assert.equal(
    lastOf({ local, pull: { number: 7, url } }, [head]),
    "b".repeat(40),
  );
  // The page does not have the pull request, so it does not guess.
  assert.equal(lastOf({ local, pull: { number: 7, url } }), undefined);
  // The commit of the review does not move after a fix, but the check knows the new one.
  const fixing = { commit, sends: [agent.id] } as unknown as typeof local;
  assert.equal(lastOf({ local: fixing, pull: undefined }), undefined);
  const [check] = checked({});
  const after = (...kinds: string[]) =>
    [
      { ...check, events: kinds.map((kind) => ({ kind })) },
    ] as unknown as Check[];
  assert.equal(
    lastOf({ local: fixing, pull: undefined, checks: after() }),
    check.head,
  );
  // The pull request was merged, so it is not in the list any more.
  const merged = { local, pull: { number: 7, url } };
  assert.equal(
    lastOf({ ...merged, checks: after("merging", "merged") }),
    check.head,
  );
  for (const kind of ["sent", "outdated"])
    assert.equal(lastOf({ ...merged, checks: after(kind) }), undefined);
});
