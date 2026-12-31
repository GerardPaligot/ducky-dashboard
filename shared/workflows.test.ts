import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ProfileId, profiles } from "./schema/profiles.ts";
import { kindFor } from "./schema/kinds.ts";
import { partsIn } from "./parts.ts";
import { allParts } from "./schema/parts.ts";
import {
  fillWorktree,
  launchBranch,
  launchPrompt,
  worktreeBlank,
} from "./launch.ts";
import { type Bot } from "./schema/bots.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import {
  approvedLaunch,
  type LaunchRequest,
  type NextSteps,
} from "./schema/launch.ts";
import {
  workflow as workflowSchema,
  type ShownRun,
  type Workflow,
} from "./schema/workflows.ts";
import {
  apartFrom,
  botsAt,
  designerAt,
  firstWorkflow,
  misfit,
  noPlace,
  onlyWithDesign,
} from "./workflows-bots.ts";
import { conflictsNote, solvesConflicts } from "./workflows-conflicts.ts";
import { approverOf } from "./workflows-deciders.ts";
import { followedAs, settledSteps, startsNext } from "./workflows-runs.ts";
import {
  canFollow,
  canShare,
  fillBlanks,
  fillBranch,
  stepsAfter,
} from "./workflows-steps.ts";
import { runLabel, stepState } from "./workflows-words.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sourceId = "/repo";
const settings = {
  orchestrator: "paseo",
  account: "work",
  provider: "claude",
} as const;
const bot = (n: number, use: ProfileId, extra: Partial<Bot> = {}): Bot => ({
  ...{ id: uuid(n), sourceId, name: "Bot " + n, picture: "cat", settings },
  kind: kindFor(use),
  ...{ instructions: "Be brief.", comments: use === "reviewer", ...extra },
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
  ...{ open: uuid(21), fix: uuid(23) },
  review: { [uuid(2)]: uuid(22), [uuid(5)]: uuid(27) },
  conflicts: [uuid(24), uuid(25), uuid(26)],
};
const saved = (extra: Partial<Workflow> = {}): Workflow => ({
  ...firstWorkflow(sourceId),
  on: true,
  review: [reviewer.id],
  ...extra,
});
const steps = (workflow: Workflow, bots = [reviewer, fixer, solver]) =>
  stepsAfter(request, {
    ...{ workflow, bots, project, base: "develop", ids },
    comments: { account: "robot", audience: "public" },
  });

// Both names are the same without a rule of the project.
const named = (prompt: string) =>
  fillBranch(prompt, request.requestId, launchBranch(request.requestId));

test("Each step has the prompt of its launch, with only the unknown left blank", () => {
  const pr = {
    ...{
      number: 13,
      title: "Title",
      url: "https://github.com/Example/App/pull/13",
    },
    ...{ branch: launchBranch(request.requestId), baseRefName: "develop" },
    ...{ headRefOid: "a".repeat(40), review: "unknown" as const },
    isCrossRepository: false,
  };
  const data = {
    ...{ agents: [], errors: {}, projects: [project], tasks: [] },
    findings: [{ url: pr.url, open: [5, 6], requestId: ids.fix }],
    prs: [pr],
  };
  const known = { prNumber: 13, revision: pr.headRefOid };
  for (const fix of ["author" as const, fixer.id]) {
    const next = steps(saved({ fix }));
    assert.match(next.review![0].prompt, /<commit of the pull request>/);
    assert.match(
      next.fix!.prompt,
      fix === "author" ? /<IDs of the comments>/ : /<number of the pull/,
    );
    for (const { prompt, ...step } of [next.review![0], next.fix!]) {
      assert.doesNotMatch(prompt, /90000000000\d|0{40}/);
      assert.equal(
        named(fillBlanks(prompt, { ...known, findings: [5, 6] })),
        launchPrompt({ ...step, ...known }, data, step.profile === "reviewer"),
      );
    }
  }
});

test("The prompt of a reviewer that only reads covers a shared worktree and a new one", () => {
  const uses = profiles.filter((p) => p.review === "posts").map((p) => p.id);
  const shares = uses.filter((use) => {
    const [step] = steps(saved(), [bot(2, use)]).review!;
    if (!canShare(step)) {
      assert.match(step.prompt, /This isolated worktree starts at origin/);
      assert.ok(!step.prompt.includes(worktreeBlank));
      return false;
    }
    assert.match(step.prompt, /This worktree is <new or shared>\.\n/);
    assert.match(
      step.prompt,
      /- If it is shared, .* latest commit\..* Do not change its branch, commit or files\. .* temporary copy outside it, and delete the copy/,
    );
    assert.match(
      step.prompt,
      /- If it is new, .* Check out the PR head detached/,
    );
    for (const kind of ["new", "shared"] as const)
      assert.equal(
        fillWorktree(step.prompt, kind),
        step.prompt.replace(worktreeBlank, kind),
      );
    return true;
  });
  assert.deepEqual(shares, [
    "reviewer",
    "perf-reviewer",
    "architecture-reviewer",
    "docs-reviewer",
    "security-reviewer",
  ]);
  // One that was approved before says only what to do in a new worktree.
  assert.equal(canShare({ profile: "reviewer", prompt: "Review it." }), false);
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
    ...{ agents: [], errors: {}, projects: [project], tasks: [] },
    prs: [pr],
  };
  const known = { prNumber: 13, revision: pr.headRefOid };
  for (const conflicts of ["author", solver.id]) {
    const { prompt, requestIds, ...step } = steps(
      saved({ conflicts }),
    ).conflicts!;
    assert.deepEqual(requestIds, ids.conflicts);
    assert.equal(
      named(fillBlanks(prompt, known)),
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
  // A deleted bot, or one that got another kind, leaves its trigger empty.
  for (const gone of [
    bot(2, "reviewer", { deleted: true }),
    bot(2, "auto"),
    bot(2, "reviewer", { sourceId: "/other" }),
  ])
    assert.deepEqual(botsAt("review", saved(), [gone]), []);
});

test("Tasks start with the Architect of the workflow while it is on", () => {
  const architect = bot(6, "architect");
  const bots = [architect, reviewer];
  const workflow = saved({ design: architect.id });
  assert.equal(designerAt(workflow, bots)?.id, architect.id);
  assert.equal(designerAt({ ...workflow, on: false }, bots), undefined);
  assert.equal(designerAt(saved(), bots), undefined);
  const gone = { ...architect, deleted: true as const };
  assert.equal(designerAt(workflow, [gone, reviewer]), undefined);
  assert.match(misfit("design", reviewer)!, /needs an Architect/);
});

test("The Architect and the bot that writes the code need the same tool", () => {
  const architect = bot(6, "architect");
  const writer = bot(7, "auto", {
    settings: { ...settings, orchestrator: "orca" },
  });
  const workflow = saved({ design: architect.id });
  assert.match(
    apartFrom(workflow, [architect, writer])!,
    /^Bot 6 uses Paseo and Bot 7 uses Orca\. .* both need the same tool\.$/,
  );
  assert.equal(apartFrom(workflow, [architect, bot(7, "auto")]), undefined);
  // A reviewer works in its own worktree.
  const other = { ...reviewer, settings: writer.settings };
  assert.equal(apartFrom(workflow, [architect, other]), undefined);
  assert.equal(apartFrom(saved(), [architect, writer]), undefined);
});

test("The Chief of Staff approves the designs, unless the owner chose or it is not there", () => {
  const chief = bot(8, "final-checker");
  const by = (
    chosen?: "you" | "later" | "lead",
    bots: Bot[] = [chief],
    more: Partial<Workflow> = {},
  ) =>
    approverOf(sourceId, {
      bots,
      workflows: {
        ...{ runs: [], saved: [saved(more)] },
        approving: chosen && [{ sourceId, by: chosen }],
      },
    });
  assert.equal(by().by, "lead");
  assert.equal(by("you").by, "you");
  assert.deepEqual(by("later"), {
    ...{ by: "later", chosen: "later" },
    why: "You approve each design. After 4 hours without an answer, Bot 8 decides.",
  });
  for (const chosen of [undefined, "later", "lead"] as const) {
    assert.match(by(chosen, []).why, /no Chief of Staff/);
    assert.equal(by(chosen, []).by, "you");
    assert.equal(by(chosen, [{ ...chief, deleted: true }]).by, "you");
    assert.equal(by(chosen, [chief], { on: false }).by, "you");
  }
});

test("A reviewer that cannot post comments has nothing to send", () => {
  const next = steps(saved(), [bot(2, "reviewer", { comments: false })]);
  assert.ok(next.review);
  assert.equal(next.review[0].comments, undefined);
  assert.equal(next.fix, undefined);
});

test("Each reviewer has its own launch, in the order of the workflow", () => {
  const second = bot(5, "reviewer", {
    ...{ instructions: "Be fast.", comments: false },
  });
  const workflow = saved({ review: [second.id, reviewer.id] });
  const next = steps(workflow, [reviewer, second]);
  assert.deepEqual(
    next.review!.map((r) => [r.bot!.id, r.requestId, !!r.comments]),
    [
      [second.id, uuid(27), false],
      [reviewer.id, uuid(22), true],
    ],
  );
  assert.match(next.review![0].prompt, /Be fast\./);
  // One that can post is enough to have something to send.
  assert.ok(next.fix);
});

test("The owner can leave reviewers out for one task", () => {
  const second = bot(5, "reviewer");
  const workflow = saved({ review: [reviewer.id, second.id] });
  const of = (review: Record<string, string>) =>
    stepsAfter(request, {
      ...{ workflow, bots: [reviewer, second], project, base: "develop" },
      ids: { ...ids, review },
      comments: { account: "robot", audience: "public" },
    });
  assert.deepEqual(
    of({ [second.id]: uuid(27) }).review!.map((r) => r.bot!.id),
    [second.id],
  );
  assert.equal(of({}).review, undefined);
  assert.equal(of({}).fix, undefined);
});

test("What was saved with one reviewer still has it", () => {
  const one = saved();
  const old = { ...one, review: reviewer.id };
  assert.deepEqual(workflowSchema.parse(old), one);
  const { review, ...others } = steps(one);
  const launched = { ...request, prompt: "Start" };
  assert.deepEqual(
    approvedLaunch.parse({
      ...launched,
      workflow: { ...others, review: review![0] },
    }).workflow!.review,
    review,
  );
  assert.equal(
    workflowSchema.parse(saved({ review: undefined })).review,
    undefined,
  );
});

test("A trigger takes as many reviewers as its project allows, each one once", () => {
  const bots = Array.from({ length: 11 }, (_, n) => bot(n + 2, "reviewer"));
  const why = (n: number, chosen: number, most: number) =>
    noPlace("review", bots[n], bots.slice(0, chosen), most);
  assert.equal(why(2, 2, 3), undefined);
  assert.match(why(1, 2, 3)!, /already in/);
  assert.match(
    why(3, 3, 3)!,
    /is full, because “Reviewers for one task” is 3\./,
  );
  assert.match(why(3, 3, 3)!, /choose a higher number/);
  // There is no higher number.
  assert.match(why(10, 10, 10)!, /Remove a bot first\.$/);
  assert.equal(why(3, 3, 4), undefined);
  const review = bots.map((b) => b.id);
  const accepts = (value: string[]) =>
    workflowSchema.safeParse(saved({ review: value })).success;
  assert.ok(accepts(review.slice(0, 10)));
  assert.equal(accepts(review), false);
  assert.equal(accepts([review[0], review[0]]), false);
});

test("The reviewers of a workflow need the owner once", () => {
  const assignments = [9, 22, 27].map((n) => ({
    ...{ requestId: uuid(n), agentId: "agent-" + n },
  })) as unknown as Parameters<typeof followedAs>[2];
  const run = (
    state: ShownRun["state"],
    ...reviews: Partial<ShownRun["steps"][number]>[]
  ): ShownRun => ({
    ...shown(state),
    steps: [
      { id: "code", requestId: uuid(9) },
      { id: "review", requestId: uuid(22), ...reviews[0] },
      { id: "review", requestId: uuid(27), ...reviews[1] },
    ],
  });
  const early = "2026-01-01T12:00:00.000Z";
  const late = "2026-01-02T00:00:00.000Z";
  const as = (r: ShownRun, updatedAt = late) =>
    [9, 22, 27].map((n) =>
      followedAs({ id: "agent-" + n, updatedAt }, [r], assignments),
    );
  const unsure = { review: "unsure" } as const;
  const asks = { kind: "waiting", step: "review", you: true } as const;
  assert.deepEqual(as(run(asks, { review: "done" }, unsure)), [
    ...["next", "next", undefined],
  ]);
  assert.deepEqual(as(run(asks, unsure, unsure)), ["next", undefined, "next"]);

  // One failed, and the other one goes on after the stop.
  const stopped = { kind: "stopped", step: "review", reason: "No." } as const;
  const failed = { review: "failed", endedAt: early } as const;
  const end = { ...stopped, at: early };
  const working = run(end, failed, { review: "working" });
  assert.deepEqual(as(working), [undefined, undefined, "next"]);
  const ended = run(end, failed, { review: "done", endedAt: late });
  assert.deepEqual(as(ended), [undefined, undefined, "ready"]);
  assert.equal(as({ ...ended, dismissed: true })[2], "ready");
  // What it does later is other work.
  assert.equal(as(ended, "2026-01-03T00:00:00.000Z")[2], undefined);
  assert.equal(as({ ...working, dismissed: true })[2], undefined);
});

test("A performance reviewer that posts sends its findings to the fix", () => {
  const measuring = bot(2, "perf-reviewer", { comments: true });
  const next = steps(saved(), [measuring]);
  assert.equal(next.review![0].profile, "perf-reviewer");
  assert.equal(next.review![0].comments!.account, "robot");
  // The pull request can have another base than the default branch.
  assert.match(
    next.review![0].prompt,
    /base branch .* with gh[\s\S]*You may publish/,
  );
  assert.doesNotMatch(next.review![0].prompt, /develop/);
  assert.equal(next.fix!.profile, "findings-fixer");
});

test("A tester works next to a reviewer, and its findings go to the fix", () => {
  const testing = bot(5, "tester", { comments: true });
  const next = steps(saved({ review: [reviewer.id, testing.id] }), [
    reviewer,
    testing,
  ]);
  assert.deepEqual(
    next.review!.map((r) => r.profile),
    ["reviewer", "tester"],
  );
  assert.match(
    next.review![1].prompt,
    /success criteria from the task[\s\S]*You may publish[\s\S]*criteria were not tested/,
  );
  assert.equal(next.fix!.profile, "findings-fixer");
});

test("A Designer reviews next to the others, also for a task without a design", () => {
  const looking = bot(5, "interface-reviewer", { comments: true });
  const next = steps(saved({ review: [reviewer.id, looking.id] }), [
    reviewer,
    looking,
  ]);
  assert.deepEqual(
    next.review!.map((r) => [r.profile, r.withDesign]),
    [
      ["reviewer", undefined],
      ["interface-reviewer", undefined],
    ],
  );
  assert.match(
    next.review![1].prompt,
    /each changed screen[\s\S]*You may publish[\s\S]*a changed screen was not seen/,
  );
  assert.equal(next.fix!.profile, "findings-fixer");
});

test("A trigger says why it refuses a bot", () => {
  assert.equal(misfit("review", reviewer), undefined);
  assert.equal(misfit("fix", fixer), undefined);
  assert.equal(misfit("conflicts", solver), undefined);
  assert.match(
    misfit("conflicts", reviewer)!,
    /Conflicts.*an Implementer.*Bot 2 is a Reviewer/,
  );
  assert.match(misfit("fix", reviewer)!, /Findings.*Bot 2/);
  // Every kind that can post its findings fits, so not Interrogate.
  assert.equal(misfit("review", bot(5, "perf-reviewer")), undefined);
  assert.equal(misfit("review", bot(5, "simplifier")), undefined);
  assert.equal(misfit("review", bot(5, "tester")), undefined);
  assert.equal(misfit("review", bot(5, "interface-reviewer")), undefined);
  assert.equal(misfit("review", bot(5, "docs-reviewer")), undefined);
  assert.equal(misfit("review", bot(5, "security-reviewer")), undefined);
  assert.equal(
    misfit("review", bot(5, "challenger")),
    "“Review” needs an Architect, Optimizer, Simplifier, Reviewer, Tester, Designer, Documenter or Guardian. Bot 5 is a Challenger.",
  );
});

test("Only a new agent that writes code from a task, or a repair, has next steps", () => {
  assert.ok(canFollow(request));
  assert.ok(canFollow({ ...request, profile: "perf-improver" }));
  const repair = { taskId: undefined, repair: "c".repeat(40) };
  assert.ok(canFollow({ ...request, ...repair }));
  for (const extra of [
    { taskId: undefined },
    { ...repair, prNumber: 13 },
    { ...repair, existingAgentId: "a" },
    { ...repair, profile: "reviewer" as const },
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
    { id: "review", by: reviewer.id, requestId: uuid(22), review: "working" },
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

test("A reviewer that only the design starts leaves without one, and the fix with the last that posts", () => {
  const architect = bot(5, "architecture-reviewer", { comments: true });
  const both = [reviewer, architect];
  const after = (reviewers: Bot[], more: Partial<LaunchRequest> = {}) =>
    stepsAfter(
      { ...request, design: { kind: "follow" }, ...more },
      {
        ...{ project, base: "main", bots: [...both, fixer] },
        comments: { account: "robot", audience: "public" },
        workflow: saved({ review: reviewers.map((b) => b.id) }),
        ids: {
          ...ids,
          review: Object.fromEntries(reviewers.map((b) => [b.id, b.id])),
          // Only one of them can wait for a design.
          withDesign: both.map((b) => b.id),
        },
      },
    );
  const marks = ({ review }: NextSteps) =>
    review?.map((step) => [step.bot!.id, step.withDesign]);
  const steps = after(both);
  assert.deepEqual(marks(steps), [
    [reviewer.id, undefined],
    [architect.id, true],
  ]);
  assert.deepEqual(marks(after(both, { design: undefined })), [
    [reviewer.id, undefined],
    [architect.id, undefined],
  ]);
  assert.deepEqual(marks(settledSteps(steps, true)), [
    [reviewer.id, undefined],
    [architect.id, undefined],
  ]);
  assert.deepEqual(marks(settledSteps(steps, false)), [
    [reviewer.id, undefined],
  ]);
  assert.ok(settledSteps(steps, false).fix);
  const only = after([architect]);
  assert.ok(only.fix);
  const left = settledSteps(only, false);
  assert.deepEqual([left.review, left.fix], [undefined, undefined]);
  assert.ok(settledSteps(only, true).fix);
});

test("An Architect reviews what no other reviewer of the task does", () => {
  const architect = bot(5, "architecture-reviewer", { comments: true });
  const simplifier = bot(6, "simplifier", { comments: true });
  const documenter = bot(7, "docs-reviewer", { comments: true });
  const team = [architect, simplifier, documenter];
  const partsWith = (...chosen: Bot[]) =>
    partsIn(
      stepsAfter(request, {
        ...{ project, base: "main", bots: [...team, fixer] },
        comments: { account: "robot", audience: "public" },
        workflow: saved({ review: team.map((b) => b.id) }),
        ids: {
          ...ids,
          review: Object.fromEntries(chosen.map((b) => [b.id, b.id])),
        },
      }).review!.find((step) => step.bot!.id === architect.id)!.prompt,
    );
  assert.deepEqual(partsWith(...team), ["architecture"]);
  // The owner left one or both out for this task.
  assert.deepEqual(partsWith(architect, simplifier), [
    ...["architecture", "documentation"],
  ]);
  assert.deepEqual(partsWith(architect, documenter), [
    ...["architecture", "simplicity"],
  ]);
  assert.deepEqual(partsWith(architect), allParts);
  // Only without another part, it has nothing to do without a design.
  const onlyDesign = (...uses: ProfileId[]) =>
    onlyWithDesign(architect.kind, uses);
  assert.ok(onlyDesign("simplifier", "docs-reviewer"));
  assert.ok(!onlyDesign("simplifier"));
  assert.ok(!onlyDesign());
  assert.ok(!onlyWithDesign(reviewer.kind, ["simplifier", "docs-reviewer"]));
});

test("A task knows the step that starts next without the owner", () => {
  const next = (state: ShownRun["state"], more: Partial<ShownRun> = {}) =>
    startsNext({ ...shown(state), ...more });
  const reviewing = { kind: "waiting", step: "review" } as const;
  assert.equal(next(reviewing), "fix");
  // Conflicts are solved before the review.
  assert.equal(next({ kind: "waiting", step: "conflicts" }), "review");
  // One reviewer works, and the other one waits for its turn.
  const { steps } = shown(reviewing);
  const waits = {
    ...steps[2],
    requestId: uuid(27),
    review: "waiting" as const,
  };
  const both = [...steps.slice(0, 3), waits];
  assert.equal(next(reviewing, { steps: both }), "review");
  assert.equal(next(reviewing, { steps: steps.slice(0, 3) }), undefined);

  // The owner opens the pull request, unless Ducky asks for it.
  const coding = { kind: "waiting", step: "code" } as const;
  assert.equal(next(coding), undefined);
  const asked = steps.map((s) =>
    s.id === "open" ? { ...s, by: "author" as const } : s,
  );
  assert.equal(next(coding, { steps: asked }), "open");

  // Nothing is left, or nothing goes on.
  assert.equal(next({ kind: "waiting", step: "fix" }), undefined);
  assert.equal(next(reviewing, { result: { open: 0 } }), undefined);
  assert.equal(next({ ...reviewing, you: true }), undefined);
  assert.equal(next({ ...reviewing, project: "missing" }), undefined);
  assert.equal(
    next({ kind: "stopped", step: "review", reason: "No." }),
    undefined,
  );
  assert.equal(
    next({ kind: "ready", at: "2026-01-01T00:00:00.000Z" }),
    undefined,
  );
});

test("A task says who solves the conflicts that come during its review or its fix", () => {
  const url = "https://github.com/example/app/pull/13";
  const pr: PR = {
    ...{ number: 13, title: "Title", url, branch: "topic" },
    ...{ review: "unknown", conflicts: true },
  };
  const fixing = { kind: "waiting", step: "fix" } as const;
  const reviewing = { kind: "waiting", step: "review" } as const;
  const { steps } = shown(reviewing);
  const run: ShownRun = {
    ...shown(fixing),
    pull: { number: 13, url },
    conflicts: { by: solver.id, requestIds: [] },
  };
  const note = (
    more: Partial<ShownRun> = {},
    data: Partial<Snapshot> = {},
    pull: Partial<PR> = {},
  ) => {
    const mine = { ...run, ...more };
    const all: Snapshot = {
      ...{ agents: [], errors: {}, tasks: [], projects: [project] },
      prs: [{ ...pr, ...pull }],
      workflows: { saved: [saved()], runs: [mine] },
      ...data,
    };
    const said = conflictsNote(mine, all);
    // The button that fixes them says the same.
    if (said) assert.equal(said.you, !solvesConflicts(all.prs[0], all));
    return said;
  };
  const ducky = {
    text: "The pull request also has conflicts. Ducky fixes them after this step.",
    you: false,
  };
  const owner = {
    text: "The pull request also has conflicts. No bot fixes them now, so you have to do it.",
    you: true,
  };
  assert.deepEqual(note(), ducky);
  const byAuthor = { by: "author" as const, requestIds: [uuid(24), uuid(25)] };
  assert.deepEqual(note({ conflicts: byAuthor }), ducky);
  // GitHub and Ducky can write the address in another way.
  assert.deepEqual(note({}, {}, { url: url.toUpperCase() }), ducky);

  // Nobody else does it.
  const limit = { by: solver.id, requestIds: ids.conflicts };
  const off = { saved: [saved({ on: false })], runs: [run] };
  for (const said of [
    note({ conflicts: undefined }),
    note({ conflicts: limit }),
    note({}, { workflows: off }),
    note({}, { plans: { paused: true, list: [] } }),
    note({}, {}, { draft: true }),
    note({ state: { ...fixing, you: true } }),
  ])
    assert.deepEqual(said, owner);

  // A review counts once one of its reviewers started.
  assert.deepEqual(note({ state: reviewing }), ducky);
  const review = (...states: ShownRun["steps"][number]["review"][]) =>
    note({
      state: reviewing,
      steps: states.map((review) => ({ ...steps[2], review })),
    });
  assert.equal(review("waiting", "waiting"), undefined);
  assert.deepEqual(review("waiting", "done"), ducky);

  // They are solved, GitHub has not decided, or an agent solves them already.
  assert.equal(note({}, {}, { conflicts: false }), undefined);
  assert.equal(note({}, {}, { conflicts: undefined }), undefined);
  assert.equal(note({}, {}, { conflictsUnsure: true }), undefined);
  assert.equal(note({}, { prs: [] }), undefined);
  assert.equal(note({ pull: undefined }), undefined);
  const fix = { url, agentId: "a" };
  assert.equal(note({}, { fixes: [{ ...fix, state: "fixing" }] }), undefined);
  assert.ok(note({}, { fixes: [{ ...fix, state: "remain" }] }));

  // The other steps and states have their own text.
  for (const state of [
    { kind: "waiting", step: "open" },
    { kind: "waiting", step: "conflicts" },
    { kind: "stopped", step: "fix", reason: "No." },
    { kind: "ready", at: "2026-01-01T00:00:00.000Z" },
  ] as const)
    assert.equal(note({ state }), undefined);
});
