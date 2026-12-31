import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeOf } from "./follow.ts";
import { firstStart } from "./follow-start.ts";
import { type Facts } from "./follow-sync.ts";
import { type Bot } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { teamId, type TeamRequest } from "./schema/team.ts";
import { workflow as schema, type Workflow } from "./schema/workflows.ts";
import { teamAt, withWork, type Places } from "./team.ts";
import { firstWorkflow, reviewUse, usesIn } from "./workflows-bots.ts";
import { stepsAfter } from "./workflows-steps.ts";

// What a reviewer does, for a kind that has several reviews.
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const app = "/ducky-test/app";

const bot = (n: number, kind: KindId, sourceId = app): Bot => ({
  ...{ id: id(n), name: "Bot " + n, kind, sourceId, picture: "cat" },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "", comments: true },
});

const [tester, checker, reader] = [bot(1, "tester"), bot(2, "tester")].concat(
  bot(3, "reviewer"),
);

const flow = (more: Partial<Workflow>): Workflow => ({
  ...{ ...firstWorkflow(app), on: true, ...more },
});

const checks = { [checker.id]: "test-checker" as const };

const profiles = (workflow: Workflow) => {
  const request: LaunchRequest = {
    ...{ requestId: id(9), orchestrator: "paseo", projectId: id(8) },
    ...{ taskId: "example/app#12", profile: "auto", provider: "codex" },
    instructions: "",
  };
  return stepsAfter(request, {
    ...{ workflow, bots: [tester, checker, reader], base: "main" },
    project: {
      ...{ id: id(8), name: "App", repository: "example/app", sourceId: app },
      ...{ workspaceId: app, workspaceName: "Main" },
      tasks: { tracker: "github", projectId: "example/app" },
    } as unknown as Parameters<typeof stepsAfter>[1]["project"],
    comments: { account: "robot", audience: "public" },
    ids: {
      ...{ open: id(21), fix: id(22), conflicts: [id(23)] },
      review: Object.fromEntries([1, 2, 3].map((n) => [id(n), id(30 + n)])),
    },
  });
};

test("A workflow can have both uses of the Tester, and either one alone", () => {
  const review = [tester.id, checker.id];
  const both = profiles(flow({ review, uses: checks }));
  assert.deepEqual(
    both.review!.map((r) => [r.bot!.id, r.profile]),
    [
      [tester.id, "tester"],
      [checker.id, "test-checker"],
    ],
  );
  assert.match(both.review![1].prompt, /You may publish[\s\S]*not checked/);
  assert.equal(both.fix!.profile, "findings-fixer");
  const alone = profiles(flow({ review: [checker.id], uses: checks }));
  assert.deepEqual(
    alone.review!.map((r) => r.profile),
    ["test-checker"],
  );
});

test("Without this choice, a Tester tests the change and a saved workflow stays the same", () => {
  const saved = flow({ review: [tester.id, reader.id] });
  assert.deepEqual(
    profiles(saved).review!.map((r) => r.profile),
    ["tester", "reviewer"],
  );
  assert.deepEqual(schema.parse(saved), saved);
  assert.ok(
    !("uses" in teamAt(app, { bots: [tester, reader], ...of(saved) }).workflow),
  );
});

const of = (saved: Workflow) => ({ workflows: { saved: [saved], runs: [] } });

test("A bot of another kind does the usual review of that kind", () => {
  assert.equal(reviewUse({ uses: checks }, checker), "test-checker");
  const now = { ...checker, kind: "reviewer" as const };
  assert.equal(reviewUse({ uses: checks }, now), "reviewer");
  assert.equal(usesIn({ uses: checks }, [now]), undefined);
  // The usual one is not kept, and a bot that left takes its choice with it.
  const usual = { uses: { [tester.id]: "tester" as const, ...checks } };
  assert.deepEqual(usesIn(usual, [tester, checker]), checks);
  assert.equal(usesIn(usual, [tester]), undefined);
});

const facts: Facts = {
  isHere: () => true,
  nameOf: () => "app",
  repositoryOf: () => "example/app",
  unusable: () => undefined,
};

const done = (request: TeamRequest, places: Places) => {
  const outcome = outcomeOf(request, places, facts);
  assert.ok(!("problem" in outcome), JSON.stringify(outcome));
  return outcome;
};

test("A project that follows My team takes this choice, and can change it there", () => {
  const theirs = bot(5, "tester", teamId);
  const first: Places = withWork(
    { bots: [theirs] },
    {
      workflow: {
        ...{ ...firstWorkflow(teamId), on: true, review: [theirs.id] },
        uses: { [theirs.id]: "test-checker" },
      },
      ...{ reviewers: 3, rules: [] },
      place: { sourceId: teamId, in: "github", summary: true },
    },
  );
  const start = firstStart(app, teamId, first);
  const { after } = done(
    { type: "follow", team: teamId, projects: [start] },
    first,
  );
  const here = teamAt(app, after);
  const [mine] = here.bots;
  assert.notEqual(mine.id, theirs.id);
  assert.deepEqual(here.workflow.uses, { [mine.id]: "test-checker" });
  // The change goes to My team, and says what changes.
  const back = (uses: Workflow["uses"]) =>
    ({
      type: "all",
      edit: {
        on: "workflow",
        request: { type: "save", workflow: { ...here.workflow, uses } },
      },
    }) as TeamRequest;
  const changed = done(back(undefined), after);
  assert.equal(teamAt(teamId, changed.after).workflow.uses, undefined);
  assert.equal(teamAt(app, changed.after).workflow.uses, undefined);
  assert.match(
    JSON.stringify(changed.projects),
    /\(Check the tests\)/,
    JSON.stringify(changed.projects),
  );
  // A project that has its own choice changes only what it edits in My team.
  const edit = (more: Partial<Workflow>, type: "all" | "here", at: Places) =>
    done(
      {
        type,
        edit: {
          on: "workflow",
          request: {
            type: "save",
            workflow: { ...teamAt(app, at).workflow, ...more },
          },
        },
      } as TeamRequest,
      at,
    ).after;
  const own = edit({ uses: undefined }, "here", after);
  assert.equal(teamAt(app, own).workflow.uses, undefined);
  const { openPR, uses: kept } = teamAt(
    teamId,
    edit({ openPR: false }, "all", own),
  ).workflow;
  assert.deepEqual([openPR, kept], [false, { [theirs.id]: "test-checker" }]);
  const again = done(back({ [mine.id]: "test-checker" }), changed.after);
  assert.deepEqual(teamAt(teamId, again.after).workflow.uses, {
    [theirs.id]: "test-checker",
  });
});
