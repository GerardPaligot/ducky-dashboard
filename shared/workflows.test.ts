import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBranch, launchPrompt } from "./launch.ts";
import { type Bot } from "./schema/bots.ts";
import { approvedLaunch, type LaunchRequest } from "./schema/launch.ts";
import { type ShownRun, type Workflow } from "./schema/workflows.ts";
import {
  botAt,
  canFollow,
  fillBlanks,
  firstWorkflow,
  followedAs,
  misfit,
  runLabel,
  stepsAfter,
  stepState,
} from "./workflows.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sourceId = "/repo";
const settings = {
  orchestrator: "paseo",
  account: "work",
  provider: "claude",
} as const;
const bot = (n: number, job: Bot["job"], extra: Partial<Bot> = {}): Bot => ({
  ...{ id: uuid(n), sourceId, name: "Bot " + n, picture: "cat", job, settings },
  ...{ instructions: "Be brief.", comments: job === "reviewer", ...extra },
});
const project = {
  ...{ id: uuid(1), name: "App", repository: "Example/App", sourceId },
  ...{ workspaceId: "w", workspaceName: "main" },
  tasks: { tracker: "github" as const, projectId: "example/app" },
} as unknown as Parameters<typeof stepsAfter>[1]["project"];
const request: LaunchRequest = {
  ...{ requestId: uuid(9), orchestrator: "orca", projectId: project.id },
  ...{ taskId: "example/app#12", profile: "auto", provider: "codex" },
  instructions: "",
};
const reviewer = bot(2, "reviewer");
const fixer = bot(3, "review-fixer");
const solver = bot(4, "conflict-fixer");
const ids = {
  ...{ open: uuid(21), review: uuid(22), fix: uuid(23) },
  conflicts: [uuid(24), uuid(25), uuid(26)],
};
const saved = (extra: Partial<Workflow> = {}): Workflow => ({
  ...firstWorkflow(sourceId),
  on: true,
  review: reviewer.id,
  ...extra,
});
const steps = (workflow: Workflow, bots = [reviewer, fixer, solver]) =>
  stepsAfter(request, {
    ...{ workflow, bots, project, base: "develop", ids },
    comments: { account: "robot", audience: "public" },
  });

test("Each step has the prompt of its launch, with only the unknown left blank", () => {
  const pr = {
    ...{
      number: 13,
      title: "Title",
      url: "https://github.com/Example/App/pull/13",
    },
    ...{ branch: launchBranch(request.requestId), baseRefName: "develop" },
    ...{ headRefOid: "a".repeat(40), review: "unknown" as const },
  };
  const data = {
    ...{ agents: [], errors: {}, issues: [], projects: [project], tasks: [] },
    findings: [{ url: pr.url, open: [5, 6], requestId: ids.fix }],
    prs: [pr],
  };
  const known = { prNumber: 13, revision: pr.headRefOid };
  for (const fix of ["author" as const, fixer.id]) {
    const next = steps(saved({ fix }));
    assert.match(next.review!.prompt, /<commit of the pull request>/);
    assert.match(
      next.fix!.prompt,
      fix === "author" ? /<IDs of the comments>/ : /<number of the pull/,
    );
    for (const { prompt, ...step } of [next.review!, next.fix!]) {
      assert.doesNotMatch(prompt, /90000000000\d|0{40}/);
      assert.equal(
        fillBlanks(prompt, { ...known, findings: [5, 6] }),
        launchPrompt({ ...step, ...known }, data),
      );
    }
  }
});

test("A fix of conflicts has one prompt for each time that it can start", () => {
  const pr = {
    ...{ number: 13, title: "Title", review: "unknown" as const },
    ...{
      url: "https://github.com/Example/App/pull/13",
      baseRefName: "develop",
    },
    ...{ branch: launchBranch(request.requestId), headRefOid: "a".repeat(40) },
  };
  const data = {
    ...{ agents: [], errors: {}, issues: [], projects: [project], tasks: [] },
    prs: [pr],
  };
  const known = { prNumber: 13, revision: pr.headRefOid };
  for (const conflicts of ["author", solver.id]) {
    const { prompt, requestIds, ...step } = steps(
      saved({ conflicts }),
    ).conflicts!;
    assert.deepEqual(requestIds, ids.conflicts);
    assert.equal(
      fillBlanks(prompt, known),
      launchPrompt(
        {
          ...{ ...step, ...known, requestId: requestIds[0] },
          // A message says "your own worktree", and a new agent gets a new one.
          existingAgentId: conflicts === "author" ? "agent" : undefined,
        },
        data,
      ),
    );
  }
  // Nobody has to review the pull request.
  const alone = steps(saved({ review: undefined, conflicts: "author" }));
  assert.ok(alone.conflicts);
  assert.equal(steps(saved()).conflicts, undefined);
  assert.equal(firstWorkflow(sourceId).conflicts, undefined);
});

test("The approved steps are valid in a launch", () => {
  const workflow = steps(saved({ openPR: true, conflicts: solver.id }));
  assert.ok(workflow.open);
  approvedLaunch.parse({ ...request, prompt: "Start", workflow });
});

test("An empty trigger starts nothing", () => {
  assert.deepEqual(
    Object.values(steps(saved({ review: undefined }))).filter(Boolean),
    [],
  );
  assert.equal(steps(saved({ fix: undefined })).fix, undefined);
  // A deleted bot, or one that got another job, leaves its trigger empty.
  for (const gone of [
    bot(2, "reviewer", { deleted: true }),
    bot(2, "auto"),
    bot(2, "reviewer", { sourceId: "/other" }),
  ])
    assert.equal(botAt("review", saved(), [gone]), undefined);
});

test("A reviewer that cannot post comments has nothing to send", () => {
  const next = steps(saved(), [bot(2, "reviewer", { comments: false })]);
  assert.ok(next.review);
  assert.equal(next.review.comments, undefined);
  assert.equal(next.fix, undefined);
});

test("A performance reviewer that posts sends its findings to the fix", () => {
  const measuring = bot(2, "perf-reviewer", { comments: true });
  const next = steps(saved(), [measuring]);
  assert.equal(next.review!.profile, "perf-reviewer");
  assert.equal(next.review!.comments!.account, "robot");
  // The pull request can have another base than the default branch.
  assert.match(
    next.review!.prompt,
    /base branch .* with gh[\s\S]*You may publish/,
  );
  assert.doesNotMatch(next.review!.prompt, /develop/);
  assert.equal(next.fix!.profile, "findings-fixer");
});

test("A trigger says why it refuses a bot", () => {
  assert.equal(misfit("review", reviewer), undefined);
  assert.equal(misfit("fix", fixer), undefined);
  assert.equal(misfit("conflicts", solver), undefined);
  assert.match(misfit("conflicts", fixer)!, /has conflicts.*“Fix conflicts”/);
  assert.match(misfit("fix", reviewer)!, /A review has findings.*Bot 2/);
  // Every job that can post its findings fits, so not Interrogate.
  assert.equal(misfit("review", bot(5, "perf-reviewer")), undefined);
  assert.equal(
    misfit("review", bot(5, "challenger")),
    "“A pull request opens” needs a bot with the job “Review a pull request” or “Review performance”. The job of Bot 5 is “Challenge a design or a change”.",
  );
});

test("Only a new agent that writes code from a task has next steps", () => {
  assert.ok(canFollow(request));
  assert.ok(canFollow({ ...request, profile: "perf-improver" }));
  for (const extra of [
    { taskId: undefined },
    { prNumber: 13 },
    { existingAgentId: "a" },
    { profile: "reviewer" as const },
    { profile: "perf-reviewer" as const },
  ])
    assert.equal(canFollow({ ...request, ...extra } as LaunchRequest), false);
});

const shown = (state: ShownRun["state"]): ShownRun => ({
  ...{ id: uuid(9), projectId: project.id, taskId: "42", title: "Task" },
  createdAt: "2026-01-01T00:00:00.000Z",
  state,
  steps: [
    { id: "code", requestId: uuid(9) },
    { id: "open", by: "you" },
    { id: "review", by: reviewer.id, requestId: ids.review },
    { id: "fix", by: "author", requestId: ids.fix },
  ],
});

test("An agent of a workflow leaves its result to the next step or to the task", () => {
  const assignments = [
    {
      ...{ requestId: uuid(9), projectId: project.id, agentId: "a" },
      ...{ profile: "auto", createdAt: "", status: "started" },
    },
  ] as unknown as Parameters<typeof followedAs>[2];
  const agent = { id: "a", updatedAt: "2026-01-02T00:00:00.000Z" };
  const as = (state: ShownRun["state"], who = agent) =>
    followedAs(who, [shown(state)], assignments);
  assert.equal(as({ kind: "waiting", step: "review" }), "next");
  assert.equal(as({ kind: "waiting", step: "open", you: true }), undefined);
  assert.equal(as({ kind: "stopped", step: "fix", reason: "No." }), undefined);
  assert.equal(as({ kind: "ready", at: agent.updatedAt }), "ready");
  assert.equal(
    followedAs(
      agent,
      [
        {
          ...shown({ kind: "waiting", step: "conflicts", you: true }),
          result: { open: 0 },
        },
      ],
      assignments,
    ),
    "ready",
  );
  const stopped = { kind: "stopped", step: "fix", reason: "No." } as const;
  assert.equal(as({ ...stopped, at: agent.updatedAt }), "ready");
  // Later work of the same agent is not in it.
  for (const end of [{ kind: "ready" } as const, stopped])
    assert.equal(as({ ...end, at: "2026-01-01T12:00:00.000Z" }), undefined);
  assert.equal(
    as({ kind: "waiting", step: "review" }, { ...agent, id: "b" }),
    undefined,
  );
});

test("A task shows what each step became", () => {
  const at = (state: ShownRun["state"]) => {
    const run = shown(state);
    return run.steps.map((s) => stepState(run, s.id)).join(" ");
  };
  assert.equal(at({ kind: "waiting", step: "review" }), "done done now next");
  assert.equal(
    at({ kind: "stopped", step: "open", reason: "No." }),
    "done stopped next next",
  );
  const conflicts = { kind: "waiting", step: "conflicts" } as const;
  assert.equal(at(conflicts), "done done next next");
  assert.equal(
    ["code", "open", "review", "fix"]
      .map((id) => stepState({ ...shown(conflicts), result: {} }, id as "code"))
      .join(" "),
    "done done done skipped",
  );
  assert.equal(runLabel(shown(conflicts)).label, "Fixing conflicts");
  const ready = { kind: "ready", at: "2026-01-01T00:00:00.000Z" } as const;
  assert.equal(
    runLabel(shown({ ...ready, open: 0, solved: true })).detail,
    "No finding is open. Conflicts were solved after the review.",
  );
  assert.equal(at({ ...ready, open: 0 }), "done done done skipped");
  assert.equal(at({ ...ready, open: 1, fixed: true }), "done done done done");
  assert.equal(
    runLabel(shown({ ...ready, open: 1, fixed: true })).detail,
    "1 finding stays open.",
  );
});
