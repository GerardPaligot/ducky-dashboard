import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bot } from "./schema/bots.ts";
import { kindFor } from "./schema/kinds.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type DuckyProject } from "./schema/projects.ts";
import { type PR } from "./schema/pulls.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Task } from "./schema/tasks.ts";
import {
  askedStart,
  startDefaults,
  type StartAsk,
  type StartFacts,
} from "./start-defaults.ts";
import { writeStart } from "./start-build.ts";
import { firstWorkflow } from "./workflows-bots.ts";

const sourceId = "/app";
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const setup = {
  ...({ orchestrator: "paseo", provider: "codex" } as const),
  ...{ account: "codex", model: "m" },
};

const bot = (n: number, use: ProfileId): Bot => ({
  ...{ id: uuid(n), sourceId, name: "Bot " + n, picture: "cat" },
  ...{ kind: kindFor(use), settings: setup, instructions: "Be brief." },
  comments: false,
});
const [builder, reviewer, second, designer] = [
  ...[bot(1, "auto"), bot(2, "reviewer"), bot(3, "reviewer")],
  bot(4, "architect"),
];

const project = {
  ...{ id: uuid(90), sourceId, name: "App", repository: "example/app" },
  ...{ tasks: { service: "github" }, code: { service: "github" } },
} as unknown as DuckyProject;

const task = {
  ...{ id: "example/app#1", title: "One", completed: false },
} as unknown as Task;

function facts({
  bots = [builder, reviewer, second],
  workflow = {},
  ...more
}: {
  bots?: Bot[];
  workflow?: object;
} & Partial<StartFacts> = {}): StartFacts {
  const overview = {
    ...{ agents: [], assignments: [], errors: {}, prs: [], tasks: [task] },
    ...{ projects: [project], bots },
    workflows: {
      saved: [
        {
          ...firstWorkflow(sourceId),
          ...{ on: true, review: [reviewer.id, second.id], ...workflow },
        },
      ],
      runs: [],
    },
  } as unknown as Snapshot;
  return { project, overview, view: overview, prs: [], task, ...more };
}

const ids = {
  ...{ launch: uuid(50), design: uuid(51) },
  ...{ commit: uuid(52), open: uuid(53), fix: uuid(54) },
  conflicts: [uuid(55), uuid(56)],
  review: { [reviewer.id]: uuid(60), [second.id]: uuid(61) },
};

// The start that the form would send.
function start(
  ask: StartAsk = {},
  more: Parameters<typeof facts>[0] = {},
  awaited?: Parameters<typeof askedStart>[0]["awaited"],
) {
  const known = facts(more);
  const defaults = startDefaults(known, ask);
  const { designer, profile, refine, reason, team, undesigned } = defaults;
  assert.equal(reason, undefined);
  const asked = askedStart(
    {
      agent: {
        ...{ profile: profile!, bot: defaults.bot, setup },
        ...{ instructions: "Keep it small.", includeRelated: false },
      },
      design: designer && { bot: designer, direction: "Keep it small." },
      ...{ refine, team, undesigned, awaited },
    },
    known,
    ids,
  );
  return writeStart(asked, { ...known, base: "main" });
}

test("A start has the only bot, its usual work and every reviewer of the project", () => {
  const { bot, designer, profile, refine, team } = startDefaults(facts());
  assert.deepEqual(
    [bot, designer, profile, refine, team.byYou],
    [builder, undefined, "auto", false, false],
  );
  const { call, prompts } = start();
  assert.ok(call.kind === "launch");
  const { prompt, requestId, workflow } = call.request;
  assert.equal(requestId, ids.launch);
  assert.deepEqual(
    workflow?.review?.map((r) => [r.bot?.id, r.requestId]),
    [
      [reviewer.id, uuid(60)],
      [second.id, uuid(61)],
    ],
  );
  // What the owner reads is what the agent gets.
  assert.equal(prompts[0].text, prompt);
  assert.match(prompt, /Keep it small\./);
});

test("Each choice of the owner changes only its part", () => {
  const without = start({ without: [second.id] }).call;
  assert.ok(without.kind === "launch");
  assert.deepEqual(
    without.request.workflow?.review?.map((r) => r.bot?.id),
    [reviewer.id],
  );
  const added = start({ with: [second.id] }).call;
  assert.ok(added.kind === "launch");
  assert.deepEqual(added.request.byHand, [second.id]);

  const condition = { type: "task", id: "example/app#2" } as const;
  const later = start({ later: true }, {}, condition).call;
  assert.ok(later.kind === "plan");
  assert.deepEqual(later.request.condition, condition);
});

test("A design comes first with the designer of the project, unless the owner says no", () => {
  const bots = [builder, reviewer, second, designer];
  const usual = { bots, workflow: { design: designer.id } };
  const { call } = start({}, usual);
  assert.ok(call.kind === "design" && call.request.type === "start");
  const { build, request } = call.request;
  assert.deepEqual(
    [request.requestId, build.requestId],
    [ids.design, ids.launch],
  );
  // The designer gets what the owner says, and the builder gets the design.
  assert.match(request.prompt, /Keep it small\./);
  assert.doesNotMatch(build.prompt, /Keep it small\./);

  const none = start({ design: false }, usual).call;
  assert.ok(none.kind === "launch");
  assert.ok(none.request.undesigned);
  // Without one in the workflow, only the owner asks for it.
  assert.equal(start({}, { bots }).call.kind, "launch");
  assert.equal(start({ design: designer.id }, { bots }).call.kind, "design");
});

test("What the owner has to choose first has its reason", () => {
  const pr = {
    ...{ number: 7, url: "https://github.com/example/app/pull/7" },
    ...{ branch: "one", headRefOid: "a".repeat(40) },
  } as unknown as PR;
  for (const [ask, more, reason] of [
    [{}, { bots: [] }, /^Create a bot first/],
    [{}, { bots: [builder, bot(5, "auto")] }, /^Choose a teammate/],
    [{ use: "ci-fixer" }, { bots: [reviewer] }, /this project has none/],
    [{ design: reviewer.id }, {}, /writes no design/],
    [{ refine: true, later: true }, {}, /with a later start/],
    [{ refine: true }, {}, /^Create the bots of the split first/],
    [{ design: designer.id }, { pr }, /./],
  ] as [StartAsk, Parameters<typeof facts>[0], RegExp][])
    assert.match(
      startDefaults(facts(more), ask).reason ?? "",
      reason,
      JSON.stringify(ask),
    );
});
