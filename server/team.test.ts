import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { answererOf, choiceOf } from "../shared/blocked.ts";
import { chatPrompt } from "../shared/chat.ts";
import { mergingOf } from "../shared/final.ts";
import { changedMeanwhile, linkOf, standing } from "../shared/follow.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  teamAnswer,
  teamId,
  type TeamEdit,
  type TeamRequest,
} from "../shared/schema/team.ts";
import { author, type Workflow } from "../shared/schema/workflows.ts";
import { teamAt } from "../shared/team.ts";
import { link } from "./prepared.fixture.ts";
import { leadWorld } from "./roadmaps.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  all,
  architect,
  assistant,
  at,
  bot,
  change,
  clicked,
  copy,
  copying,
  deleting,
  factsOf,
  follow,
  followed,
  names,
  paseo,
  post,
  preview,
  refused,
  reviewers,
  sameAsTeam,
  saving,
  send,
  shown,
  start,
  teamWorld,
  together,
  withTeam,
  without,
} from "./team.fixture.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { lead, uuid, type World, unfilled } from "./workflows.fixture.ts";

const failure =
  "Ducky could not save this, and changed nothing in any project. Try again.";

const confirmOf = async (w: World, request: TeamRequest) => {
  const { body, status } = await send(w, request);
  assert.equal(status, 200, JSON.stringify(body));
  const answer = teamAnswer.parse(body);
  assert.ok("confirm" in answer, "It was saved.");
  return answer.confirm;
};

const saves = (workflow: Workflow): TeamEdit => ({
  on: "workflow",
  request: { type: "save", workflow },
});

const withSettings = (
  bot: Bot,
  settings: Partial<Bot["settings"]>,
  more: Partial<Bot> = {},
): Bot => ({ ...bot, ...more, settings: { ...bot.settings, ...settings } });

test("A project becomes My team, with every choice except those of the project", async (t) => {
  const w = await teamWorld(t);
  const project = await at(w, w.root);
  // Without a project that follows, there is nothing to confirm.
  const { body } = await send(w, all(copying(await w.read(), w.root)));
  assert.ok(body.saved);
  const { bots, ...rest } = await at(w, teamId);
  const idOf = (id: string) =>
    bots.find((b) => b.name === w.bots.find((o) => o.id === id)!.name)!.id;
  assert.deepEqual(
    bots,
    w.bots.map((b) => ({ ...b, id: idOf(b.id), sourceId: teamId })),
  );
  assert.ok(bots.every((b) => !w.bots.some((o) => o.id === b.id)));
  assert.deepEqual(rest, {
    workflow: {
      ...{ sourceId: teamId, on: true, openPR: true },
      review: [2, 5, 6].map((n) => idOf(uuid(n))),
      ...{ fix: idOf(uuid(3)), final: idOf(lead) },
      ...{ ci: idOf(uuid(4)), conflicts: idOf(uuid(4)), design: undefined },
    },
    reviewers: 4,
    rules: [
      { sourceId: teamId, botId: idOf(uuid(5)), files: ["src/"], lines: 20 },
    ],
    place: project.place && { ...project.place, sourceId: teamId },
  });
  const { limits, workflows } = await w.read();
  assert.ok(!workflows!.merging!.some((m) => m.sourceId === teamId));
  assert.deepEqual(
    limits!.projects.find((p) => p.sourceId === teamId),
    { sourceId: teamId, reviewers: 4 },
  );
  assert.deepEqual(await at(w, w.root), project);
  await w.observe();
  assert.deepEqual([w.state.started, w.state.sent], [[], []]);
});

test("A new My team replaces the old one for good, and its names are free", async (t) => {
  const { w } = await withTeam(t);
  const old = await at(w, teamId);
  // Also one that was deleted since.
  await post(w, "bots", { type: "delete", id: old.bots[0].id });
  const twice = copying(await w.read(), w.root, ({ id }) =>
    id === uuid(1) ? { name: "Bot 2" } : {},
  );
  await refused(
    w,
    () => send(w, all(twice)),
    409,
    /^Another bot of My team is called Bot 2\. /,
  );
  // More of them than the owner can save at once.
  const more = Array.from({ length: 6 }, (_, i) => ({
    ...{ ...w.bots[0], id: uuid(70 + i), name: "More " + i },
  }));
  await post(w, "bots", { type: "save", bots: more });
  await copy(w, without(uuid(5)));
  const { bots } = await w.read();
  const kept = bots!.filter((b) => b.sourceId === teamId);
  assert.deepEqual(
    kept.map((b) => b.name).sort(),
    [...w.bots, ...more]
      .filter((b) => b.id !== uuid(5))
      .map((b) => b.name)
      .sort(),
  );
  // The rule went away with its bot.
  assert.deepEqual((await at(w, teamId)).rules, []);
});

test("Projects start to follow, and their bots of the same kind keep their IDs", async (t) => {
  const { w, other } = await withTeam(t);
  const own: Bot[] = [
    { ...w.bots[1], id: uuid(50), sourceId: other, name: "First" },
    { ...w.bots[1], id: uuid(51), sourceId: other, name: "Second" },
  ];
  await post(w, "bots", { type: "save", bots: own });
  const request: TeamRequest = {
    type: "follow",
    projects: [await start(w, w.root), await start(w, other)],
  };
  const before = shown(await w.read());
  const { changed, projects, seen } = await confirmOf(w, request);
  assert.equal(changed, undefined);
  assert.deepEqual(shown(await w.read()), before);
  assert.deepEqual(
    projects.map((p) => [p.sourceId, p.bots.length]),
    // My team comes from the first one.
    [
      [w.root, 0],
      [other, w.bots.length],
    ],
  );
  // My team has three reviewers, and the owner chooses which one is the second bot.
  const reviewer = (await bot(w, teamId, "Bot 5")).id;
  const chosen = await start(w, other, ({ from, id }) => ({
    id: from === reviewer ? uuid(51) : id === uuid(51) ? undefined : id,
  }));
  assert.equal(
    (await confirmOf(w, { type: "follow", projects: [chosen], seen })).changed,
    true,
  );
  await change(w, { type: "follow", projects: [chosen] });
  assert.equal((await bot(w, other, "Bot 5")).id, uuid(51));
  assert.equal((await bot(w, other, "Bot 2")).id, uuid(50));
  await sameAsTeam(w, other);
});

test("A project keeps its own bot, its own workflow and goes without another bot", async (t) => {
  const { w, inTeam, other } = await withTeam(t);
  const own = { ...w.bots[0], id: uuid(50), sourceId: other, name: "Own" };
  const extra = { ...own, id: uuid(51), name: "Extra", kind: "tester" };
  await post(w, "bots", { type: "save", bots: [own, extra] });
  const { workflow } = await at(w, other);
  const first = await start(w, other, ({ from }) =>
    from === inTeam(uuid(1))
      ? { id: own.id, keep: true }
      : from === inTeam(uuid(2))
        ? { keep: true }
        : {},
  );
  await change(w, {
    ...{ type: "follow", projects: [{ ...first, ownWorkflow: true }] },
  });
  const now = await at(w, other);
  assert.deepEqual(now.bots.slice(0, 2), [own, extra]);
  assert.ok(!now.bots.some((b) => ["Bot 1", "Bot 2"].includes(b.name)));
  assert.deepEqual(now.workflow, workflow);
});

const kinds: [string, (w: World) => Promise<TeamEdit>][] = [
  [
    "name, picture and instructions",
    async (w) =>
      saving({
        ...(await bot(w, teamId, "Bot 1")),
        ...{ name: "Rex", picture: "duck", instructions: "Be quick." },
      }),
  ],
  [
    "kind and its options",
    async (w) =>
      saving(
        { ...(await bot(w, teamId, "Bot 2")), comments: false },
        { ...(await bot(w, teamId, "Planner")), format: "# Other" },
        { ...(await bot(w, teamId, "Guide")), createsIssues: undefined },
        {
          ...(await bot(w, teamId, "Bot 1")),
          ...{ kind: "chief", name: "Head" },
        },
      ),
  ],
  [
    "tool, account, model and reasoning",
    async (w) => {
      w.state.otherAccounts = ["second"];
      return saving(
        withSettings(await bot(w, teamId, "Bot 1"), {
          ...{ orchestrator: "orca", account: "second" },
          ...{ model: "other-model", reasoning: "high" },
        }),
      );
    },
  ],
  [
    "workflow",
    async (w) => {
      const { workflow } = await at(w, teamId);
      const [first, second] = workflow.review!;
      return saves({
        ...{ ...workflow, on: false, openPR: false, fix: author },
        ...{ final: undefined, review: [second, first] },
      });
    },
  ],
  [
    "rule of a reviewer",
    async (w) => ({
      on: "workflow",
      request: {
        ...{ type: "rule", sourceId: teamId },
        ...{ botId: (await bot(w, teamId, "Bot 6")).id, rule: { lines: 9 } },
      },
    }),
  ],
  [
    "place of the reviews",
    async () => ({
      on: "workflow",
      request: { type: "place", sourceId: teamId, in: "ducky", summary: true },
    }),
  ],
  [
    "number of reviewers",
    async () => ({
      on: "reviewers",
      request: { type: "reviewers", sourceId: teamId, reviewers: 9 },
    }),
  ],
  [
    "whole team",
    async (w) =>
      copying(await w.read(), w.root, ({ id }) =>
        id === uuid(1) ? { instructions: "New." } : {},
      ),
  ],
];

for (const [name, edit] of kinds)
  test(`One click changes the ${name} of My team and of the projects that follow`, async (t) => {
    const { w, other } = await followed(t);
    const request = all(await edit(w));
    const before = shown(await w.read());
    const { projects } = await confirmOf(w, request);
    assert.deepEqual(
      projects.map((p) => p.sourceId),
      [w.root, other],
    );
    // The project that gives its bots does not change.
    const isCopy = "edit" in request && request.edit.on === "copy";
    const changed = isCopy ? [other] : [w.root, other];
    assert.deepEqual(
      projects
        .filter((p) => p.bots.length || p.workflow.length)
        .map((p) => p.sourceId),
      changed,
    );
    assert.deepEqual(shown(await w.read()), before);
    const { limits, workflows } = await w.read();
    await change(w, request);
    await sameAsTeam(w, ...changed);
    assert.notDeepEqual(shown(await w.read()), before);
    // What stays in each project.
    const after = await w.read();
    assert.deepEqual(after.workflows!.merging, workflows!.merging);
    const running = ({ projects }: typeof limits & {}) =>
      projects.find((p) => p.sourceId === w.root)!.running;
    assert.equal(running(after.limits!), 2);
    assert.equal(running(limits!), 2);
  });

test("A bot that comes to My team gets its steps in the projects, and leaves them again", async (t) => {
  const { w, other } = await followed(t);
  const late = { ...w.bots[1], id: uuid(60), sourceId: teamId, name: "Late" };
  await change(w, all(saving(late)));
  const { workflow } = await at(w, teamId);
  const review = [late.id, workflow.review![0]];
  await change(w, all(saves({ ...workflow, review })));
  for (const sourceId of [w.root, other])
    assert.deepEqual(await reviewers(w, sourceId), ["Late", "Bot 2"]);
  await change(w, all(deleting(late.id)));
  for (const sourceId of [w.root, other]) {
    assert.deepEqual(await reviewers(w, sourceId), ["Bot 2"]);
    // Its older agents still have its name.
    const gone = (await w.read()).bots!.find(
      (b) => b.sourceId === sourceId && b.name === "Late",
    );
    assert.equal(gone?.deleted, true);
  }
  // The answer was lost.
  const { body, status } = await send(w, all(deleting(late.id)));
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(body.saved);
});

test("What a project has of its own stays until it uses My team again", async (t) => {
  const { w, inTeam, other } = await followed(t);
  const own = { ...(await bot(w, other, "Bot 1")), name: "Ours" };
  await change(w, { type: "here", edit: saving(own) });
  const { workflow } = await at(w, other);
  await change(w, {
    type: "here",
    edit: saves({ ...workflow, openPR: false }),
  });
  await change(w, {
    type: "here",
    edit: deleting((await bot(w, other, "Planner")).id),
  });
  const left = await at(w, other);
  const theirs = await bot(w, teamId, "Bot 1");
  const planner = await bot(w, teamId, "Planner");
  const { projects } = preview(
    await w.read(),
    all(saving({ ...theirs, instructions: "New." })),
  );
  assert.deepEqual(projects[1].keeps, [{ name: "Bot 1", as: "own" }]);
  await change(
    w,
    all(
      saving(
        { ...theirs, instructions: "New." },
        { ...planner, format: "# New" },
      ),
    ),
  );
  const team = await at(w, teamId);
  await change(w, all(saves({ ...team.workflow, on: false })));
  assert.deepEqual(await at(w, other), left);
  await sameAsTeam(w, w.root);
  // The bots and the workflow come back one by one, with their history.
  await change(w, {
    ...{ type: "set", sourceId: other, bot: theirs.id, as: "team" },
  });
  assert.equal((await bot(w, other, "Bot 1")).id, own.id);
  assert.equal((await at(w, other)).workflow.on, true);
  await change(w, { type: "set", sourceId: other, as: "team" });
  await change(w, {
    ...{ type: "set", sourceId: other, bot: inTeam(architect), as: "team" },
  });
  await sameAsTeam(w, other);
});

test("What a project adds to the instructions stays after a change of My team", async (t) => {
  const { w, inTeam, other } = await followed(t);
  const more = {
    ...{ sourceId: other, bot: inTeam(uuid(1)) },
    type: "more",
  } as const;
  await change(w, { ...more, more: "Read `docs`." });
  const theirs = await bot(w, teamId, "Bot 1");
  await change(w, all(saving({ ...theirs, instructions: "New." })));
  assert.equal(
    (await bot(w, other, "Bot 1")).instructions,
    "New.\n\nRead `docs`.",
  );
  assert.equal((await bot(w, w.root, "Bot 1")).instructions, "New.");
  await refused(
    w,
    () => send(w, { ...more, more: "a".repeat(4096) }),
    409,
    /6 characters too long together with those of My team/,
  );
});

test("A project stops with the bots and the workflow that it has", async (t) => {
  const { w, other } = await followed(t);
  const before = await at(w, other);
  await change(w, { type: "stop", sourceId: other });
  await change(w, all(deleting((await bot(w, teamId, "Bot 2")).id)));
  assert.deepEqual(await at(w, other), before);
  assert.ok(!(await names(w, w.root)).includes("Bot 2"));
});

test("A name that a project already has is refused, and changes nothing anywhere", async (t) => {
  const { w, other } = await followed(t);
  const own = { ...w.bots[1], id: uuid(50), sourceId: other, name: "Rat" };
  // It is not a bot of My team, so the usual request saves it.
  await post(w, "bots", { type: "save", bots: [own] });
  const theirs = await bot(w, teamId, "Bot 1");
  await refused(
    w,
    () => send(w, all(saving({ ...theirs, name: "rat" }))),
    409,
    /^app has two bots with the name rat\./,
  );
});

test("Two projects in the same folder follow together, and stop when it is removed", async (t) => {
  const { w, other } = await followed(t);
  const [, first] = (await w.read()).projects!;
  link(w.dbPath, [
    {
      ...{ name: "Board", repository: "example/app", sourceId: other },
      ...{ workspaceId: other + "/board", workspaceName: "Board" },
      tasks: { tracker: "asana", kind: "project", id: "7" },
    },
  ]);
  const theirs = await bot(w, teamId, "Bot 1");
  const { projects } = await change(
    w,
    all(saving({ ...theirs, instructions: "New." })),
  );
  assert.deepEqual(
    projects.map((p) => p.sourceId),
    [w.root, other],
  );
  assert.equal((await bot(w, other, "Bot 1")).instructions, "New.");
  // One of the two still uses this tool.
  await post(w, "projects/services", {
    ...{ projectId: first.id, tools: ["orca"], tasks: { tracker: "github" } },
  });
  const model = withSettings(theirs, { model: "sample-model" });
  await change(w, all(saving(model)));
  assert.equal((await bot(w, other, "Bot 1")).settings.model, "sample-model");
  await post(w, "projects/remove", { sourceId: other });
  assert.deepEqual(
    (await w.read()).follows!.map((f) => f.sourceId),
    [w.root],
  );
});

const unusable: [
  string,
  Partial<Bot["settings"]>,
  (w: World) => void,
  (w: World) => void,
  string,
][] = [
  [
    "a tool that does not have the project",
    { orchestrator: "orca" },
    (w) => (w.state.hiding = ["orca"]),
    (w) => (w.state.hiding = []),
    "Bot 1 uses Orca, which does not have this project. Add the project to Orca, or choose another tool for Bot 1.",
  ],
  [
    "an account that is missing",
    { account: "second" },
    () => {},
    (w) => (w.state.otherAccounts = ["second"]),
    "The Codex account of Bot 1 is signed out or not in Paseo any more. Sign in there, or choose another account for Bot 1.",
  ],
  [
    "a model that is missing",
    { model: "new-model" },
    () => {},
    (w) =>
      w.state.models.push({
        ...{ id: "new-model", model: "new-model", thinkingOptionIds: [] },
      }),
    "The model or the reasoning level of Bot 1 is not in Paseo any more. Choose another one for Bot 1.",
  ],
  [
    "a reasoning level that is missing",
    { model: "sample-model", reasoning: "max" },
    () => {},
    (w) => (w.state.models[0].thinkingOptionIds = ["high", "max"]),
    "The model or the reasoning level of Bot 1 is not in Paseo any more. Choose another one for Bot 1.",
  ],
];

for (const [name, settings, breaks, repairs, why] of unusable)
  test(`A bot with ${name} keeps its last setup, and says why`, async (t) => {
    const { w, other } = await followed(t);
    breaks(w);
    const theirs = await bot(w, teamId, "Bot 1");
    const next = withSettings(theirs, settings, { instructions: "New." });
    const fresh = { ...next, id: uuid(60), name: "Late", kind: "tester" };
    const request = all(saving(next, fresh as Bot));
    // The page cannot know it, so the owner looks once more.
    const first = await send(w, clicked(await w.read(), request));
    const answer = teamAnswer.parse(first.body);
    assert.ok("confirm" in answer, "It was saved.");
    const { changed, projects, seen } = answer.confirm;
    assert.equal(changed, true);
    assert.deepEqual(
      projects.map((p) => p.held.map((h) => h.why)),
      [w.root, other].map(() => [why, why.replaceAll("Bot 1", "Late")]),
    );
    assert.ok(!JSON.stringify(first.body).includes("second"));
    await post(w, "team", { ...request, seen });
    for (const sourceId of [w.root, other]) {
      const kept = await bot(w, sourceId, "Bot 1");
      assert.deepEqual(kept.settings, theirs.settings);
      assert.equal(kept.instructions, "New.");
      assert.ok(!(await names(w, sourceId)).includes("Late"));
    }
    assert.deepEqual((await bot(w, teamId, "Bot 1")).settings, next.settings);
    // Another change goes on while its tools are silent, and the reason stays.
    w.state.down = ["paseo", "orca"];
    const other5 = await bot(w, teamId, "Bot 5");
    await change(w, all(saving({ ...other5, instructions: "Look." })));
    const [{ bots }] = (await w.read()).follows!;
    assert.deepEqual(
      bots.flatMap((l) => l.held ?? []),
      [why, why.replaceAll("Bot 1", "Late")],
    );
    w.state.down = [];
    repairs(w);
    const again = await confirmOf(w, { type: "update" });
    await post(w, "team", { type: "update", seen: again.seen });
    await sameAsTeam(w, w.root, other);
  });

test("A tool that a project does not use is not for its bots", async (t) => {
  const { w, other } = await followed(t);
  await post(w, "projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo"] },
    tasks: { tracker: "github" },
  });
  const theirs = await bot(w, teamId, "Bot 1");
  const edit = saving(withSettings(theirs, { orchestrator: "orca" }));
  const { projects, seen } = await confirmOf(w, all(edit));
  assert.deepEqual(
    projects.map((p) => p.held.map((h) => h.why)),
    [
      [
        "Bot 1 uses Orca, and this project does not. Turn it on in the services of the project, or choose another tool for Bot 1.",
      ],
      [],
    ],
  );
  await post(w, "team", { ...all(edit), seen });
  const tools = [w.root, other].map(
    async (id) => (await bot(w, id, "Bot 1")).settings.orchestrator,
  );
  assert.deepEqual(await Promise.all(tools), ["paseo", "orca"]);
});

test("Each project is checked, also after one where the name of the bot is taken", async (t) => {
  const { w } = await followed(t);
  await post(w, "projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo"] },
    tasks: { tracker: "github" },
  });
  const own = { ...w.bots[1], id: uuid(50), name: "Late" };
  await post(w, "bots", { type: "save", bots: [own] });
  const late = { ...own, id: uuid(60), sourceId: teamId };
  const setup = { orchestrator: "orca", account: "second" } as const;
  const { projects } = await confirmOf(
    w,
    all(saving(withSettings(late, setup))),
  );
  assert.deepEqual(
    projects.map((p) => p.held.map((h) => h.why.split(". ")[0])),
    [
      ["app already has another bot with the name Late"],
      ["The Codex account of Late is signed out or not in Orca any more"],
    ],
  );
});

test("A tool that does not answer refuses the whole change, without its words", async (t) => {
  const { w } = await followed(t);
  const tool = paseo(w);
  const { accounts, models } = tool;
  const theirs = await bot(w, teamId, "Bot 1");
  const next = withSettings(theirs, { model: "sample-model" });
  const none = " Nothing was changed in any project.";
  const fails = (problem: RegExp | string) =>
    refused(w, () => send(w, all(saving(next))), 502, problem);
  w.state.down = ["paseo"];
  await fails(/^Bot 1: Paseo answered with an error\..* Nothing was changed/);
  w.state.down = [];
  tool.accounts = () => Promise.reject(Error("private"));
  await fails(
    "Bot 1: Ducky could not read the Codex accounts in Paseo. Check that it is running." +
      none,
  );
  const row = { id: "codex", name: "someone@example.com", usable: false };
  tool.accounts = async () => [{ ...row, unread: true }];
  await fails(
    "Paseo could not check the Codex account of Bot 1. Try again." + none,
  );
  // An account that is signed out cannot be used, which is an answer.
  tool.accounts = async () => [row];
  const { projects } = await confirmOf(w, all(saving(next)));
  assert.match(
    projects[0].held[0].why,
    /^The Codex account of Bot 1 is signed/,
  );
  tool.accounts = accounts;
  const unlisted =
    "Paseo could not list the models for Bot 1. Try again." + none;
  tool.models = async () => [];
  await fails(unlisted);
  tool.models = () => Promise.reject(Error("private"));
  await fails(unlisted);
  // Each list is read once, for two bots in two projects.
  const reads: string[] = [];
  tool.accounts = (provider) => {
    reads.push("accounts");
    return accounts(provider);
  };
  tool.models = (...asked) => {
    reads.push("models");
    return models(...asked);
  };
  const five = await bot(w, teamId, "Bot 5");
  const both = saving(next, withSettings(five, { model: "other-model" }));
  await change(w, all(both));
  assert.deepEqual(reads, ["accounts", "models"]);
  // Nothing that changes no setup asks a tool.
  w.state.down = ["paseo", "orca"];
  await change(w, all(saving({ ...next, instructions: "New." })));
  await change(w, all(deleting(five.id)));
  assert.equal(reads.length, 2);
});

test("A running task and a planned agent keep what they had, and the next start uses the change", async (t) => {
  const { w } = await followed(t);
  const request = await w.launch();
  const planned = await w.plan("before", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  const [one, two, six] = await Promise.all(
    [1, 2, 6].map((n) => bot(w, teamId, "Bot " + n)),
  );
  const changed = { instructions: "New." };
  await change(
    w,
    all(
      saving(withSettings(one, { model: "other-model" }, changed), {
        ...{ ...six, ...changed, name: "Six" },
      }),
    ),
  );
  await change(w, all(deleting(two.id)));
  await w.limit({ type: "mac", running: "none" });
  await w.limit({ type: "project", sourceId: w.root, running: "same" });
  w.end("before");
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, { conflicts: false });
  await w.observe();
  // The deleted one reviews too. The rule of the fifth one skips it.
  assert.deepEqual(
    w.state.started.map((s) => s.name.split(" · ")[0]),
    ["#1", "#2", "#1", "#1"],
  );
  for (const { model, prompt } of w.state.started) {
    assert.ok(prompt.includes("Be brief.") && !prompt.includes("New."));
    assert.equal(model, undefined);
  }
  assert.equal(unfilled(w.state.started[1].prompt), planned.prompt);
  // The page now has the change, and an older form is refused.
  const old = {
    ...w.approved({ taskId: "example/app#3" }),
    workflow: undefined,
  };
  assert.match((await w.post("launch", old)).body.error, /^This bot changed/);
  const next = w.approved({
    ...{ taskId: "example/app#3", model: "other-model" },
    bot: { id: uuid(1), instructions: "New." },
  });
  await post(w, "launch", { ...next, workflow: undefined });
  assert.partialDeepStrictEqual(w.state.started.at(-1), {
    ...{ requestId: next.requestId, model: "other-model" },
  });
});

test("An open conversation goes on after the start, and takes the new name of its bot", async (t) => {
  const { w } = await withTeam(t);
  const talk = {
    ...{ type: "start" as const, id: crypto.randomUUID() },
    ...{ projectId: w.project.id, orchestrator: "paseo" as const },
    ...{ provider: "codex" as const, instructions: "What is next?" },
    bot: { id: assistant, instructions: "" },
  };
  const prompt = chatPrompt(w.project, talk, true);
  await post(w, "chats", { ...talk, prompt });
  const agentId = w.agent(talk.id);
  w.set(agentId, { title: w.state.names[agentId] });
  await follow(w, w.root);
  const theirs = await bot(w, teamId, "Guide");
  await change(w, all(saving({ ...theirs, name: "Helper" })));
  const [chat] = (await w.read()).chats!;
  assert.deepEqual(
    [chat.botId, chat.agentId, chat.state.kind],
    [assistant, agentId, "open"],
  );
  assert.equal((await bot(w, w.root, "Helper")).id, assistant);
  assert.equal(w.state.names[agentId], "Helper");
});

// The last table of a start, and the second project of a change.
for (const [name, trigger] of [
  ["start", "INSERT ON follows"],
  ["change", "UPDATE ON bots WHEN NEW.record ->> '$.sourceId' <> 'my-team'"],
] as const)
  test(`A ${name} that fails half way writes nothing, and the same request then works`, async (t) => {
    const { w, other } = await withTeam(t);
    const sql = (command: string) => {
      const db = new DatabaseSync(w.dbPath);
      db.exec(command);
      db.close();
    };
    if (name === "change") await follow(w, w.root, other);
    const theirs = await bot(w, teamId, "Bot 1");
    const request = clicked(
      await w.read(),
      name === "change"
        ? all(saving({ ...theirs, instructions: "New." }))
        : { type: "follow", projects: [await start(w, other)] },
    );
    const fails = (event: string) =>
      sql(
        `CREATE TRIGGER full BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'private'); END`,
      );
    fails(trigger);
    await refused(w, () => send(w, request), 502, failure);
    sql("DROP TRIGGER full");
    // Nor does it write a bot that does not change.
    fails("UPDATE ON bots WHEN NEW.record ->> '$.name' <> 'Bot 1'");
    await post(w, "team", request);
    await sameAsTeam(w, other);
  });

test("Of two different changes at the same time one wins, and the other shows what changed", async (t) => {
  const { w, other } = await followed(t);
  const theirs = await bot(w, teamId, "Bot 1");
  const now = await w.read();
  const requests = ["sample-model", "other-model"].map((model) =>
    clicked(now, all(saving(withSettings(theirs, { model })))),
  );
  together(w);
  const answers = await Promise.all(requests.map((r) => send(w, r)));
  const won = answers.findIndex((a) => "saved" in a.body);
  assert.deepEqual(
    answers.map((a) => a.status),
    [200, 200],
  );
  assert.equal(answers[1 - won].body.confirm.changed, true);
  const model = ["sample-model", "other-model"][won];
  for (const sourceId of [teamId, w.root, other])
    assert.equal((await bot(w, sourceId, "Bot 1")).settings.model, model);
  // Of what it now shows, the owner can still choose it.
  const { seen } = answers[1 - won].body.confirm;
  await post(w, "team", { ...requests[1 - won], seen });
  await sameAsTeam(w, w.root, other);
});

test("The same request twice changes everything once", async (t) => {
  const { w, other } = await followed(t);
  const theirs = await bot(w, teamId, "Bot 1");
  const now = await w.read();
  const next = withSettings(theirs, { model: "sample-model" });
  const added = { ...next, id: uuid(60), name: "Late" };
  const request = clicked(now, all(saving(next, added)));
  together(w);
  const answers = await Promise.all([send(w, request), send(w, request)]);
  for (const { body, status } of answers) {
    assert.equal(status, 200);
    assert.ok(body.saved, JSON.stringify(body));
  }
  const after = shown(await w.read());
  assert.equal(
    (await names(w, other)).filter((name) => name === "Late").length,
    1,
  );
  // The answer was lost, and no tool is needed to give it again.
  w.state.down = ["paseo", "orca"];
  await post(w, "team", request);
  assert.deepEqual(shown(await w.read()), after);
});

test("A click is asked again when a project changed since", async (t) => {
  const { w, other } = await followed(t);
  const theirs = await bot(w, teamId, "Bot 1");
  const request = clicked(
    await w.read(),
    all(saving({ ...theirs, instructions: "New." })),
  );
  // What does not follow changes nothing for the owner.
  await w.limit({ type: "project", sourceId: other, running: 1 });
  await change(w, { type: "stop", sourceId: other });
  const { changed, projects } = await confirmOf(w, request);
  assert.equal(changed, true);
  assert.deepEqual(
    projects.map((p) => p.sourceId),
    [w.root],
  );
});

test("The usual requests refuse what follows, and save the rest", async (t) => {
  const { w, inTeam, other } = await followed(t);
  for (const sourceId of [teamId, other]) {
    const why =
      sourceId === teamId
        ? "Projects follow My team now. Refresh the page, then make this change again."
        : "This project follows My team now. Refresh the page, then make this change again.";
    const { bots, workflow } = await at(w, sourceId);
    const [first] = bots;
    const botId = workflow.review![1];
    for (const [path, body] of [
      ["bots", { type: "save", bots: [{ ...first, name: "New" }] }],
      ["bots", { type: "delete", id: first.id }],
      ["workflows", { type: "save", workflow: { ...workflow, on: false } }],
      ["workflows", { type: "rule", sourceId, botId }],
      ["workflows", { type: "place", sourceId, in: "ducky", summary: true }],
      ["limits", { type: "reviewers", sourceId, reviewers: 9 }],
    ] as const)
      await refused(w, () => w.post(path, body), 409, why);
  }
  // What is the project's own.
  await change(w, {
    type: "here",
    edit: saving({ ...(await bot(w, other, "Bot 1")), name: "Ours" }),
  });
  const own = await bot(w, other, "Ours");
  const alone = { ...own, id: uuid(50), name: "Alone" };
  await post(w, "bots", {
    ...{ type: "save", bots: [{ ...own, instructions: "Mine." }, alone] },
  });
  assert.equal((await bot(w, other, "Ours")).instructions, "Mine.");
  await post(w, "bots", { type: "delete", id: alone.id });
  await post(w, "bots", { type: "delete", id: own.id });
  // It was the one of My team, so the project now goes without it.
  assert.ok(
    !(await names(w, other)).some((n) => ["Ours", "Bot 1"].includes(n)),
  );
  const line = linkOf(await w.read(), other)!.bots.find((l) => l.id === own.id);
  assert.deepEqual(line, { from: inTeam(uuid(1)), id: own.id, as: "left" });
  const { workflow } = await at(w, other);
  await change(w, { type: "here", edit: saves({ ...workflow, on: false }) });
  await post(w, "workflows", { type: "save", workflow });
  await post(w, "workflows", {
    ...{ type: "place", sourceId: other, in: "ducky", summary: true },
  });
  await w.limit({ type: "reviewers", sourceId: other, reviewers: 7 });
  assert.equal((await at(w, other)).reviewers, 7);
});

test("My team keeps bots, a workflow, its place, rules and a number of reviewers, and refuses the rest", async (t) => {
  const { w } = await withTeam(t);
  const own = { ...w.bots[1], id: uuid(60), sourceId: teamId, name: "Late" };
  await post(w, "bots", { type: "save", bots: [own] });
  const { workflow } = await at(w, teamId);
  const review = [workflow.review![0], own.id];
  await post(w, "workflows", {
    ...{ type: "save", workflow: { ...workflow, review } },
  });
  const rule = { lines: 5 };
  const sourceId = teamId;
  await post(w, "workflows", { type: "rule", sourceId, botId: own.id, rule });
  const place = { sourceId, in: "ducky", summary: true };
  await post(w, "workflows", { type: "place", ...place });
  await w.limit({ type: "reviewers", sourceId, reviewers: 2 });
  const before = await at(w, teamId);
  assert.deepEqual(before.workflow.review, review);
  assert.equal(before.reviewers, 2);
  assert.deepEqual(before.rules.at(-1), { sourceId, botId: own.id, lines: 5 });
  assert.deepEqual(before.place, place);
  for (const [path, body] of [
    ["workflows", { type: "merging", sourceId, by: "lead" }],
    ["workflows", { type: "answering", sourceId, by: "team" }],
    ["workflows", { type: "guard", sourceId, guarded: ["deploy/"] }],
    ["limits", { type: "project", sourceId, running: 1 }],
    [
      "accounts",
      {
        ...{ sourceId, orchestrator: "paseo", provider: "codex" },
        account: "codex",
      },
    ],
  ] as const)
    assert.equal((await w.post(path, body)).status, 403, JSON.stringify(body));
  assert.deepEqual(await at(w, teamId), before);
});

test("A project without bots that starts to follow does not let Ducky merge or answer", async (t) => {
  const { w } = await withTeam(t);
  await post(w, "workflows", {
    ...{ type: "answering", sourceId: w.root, by: "lead" },
  });
  const by = async () => {
    const { answering, merging } = (await w.read()).workflows!;
    const { by, guarded } = mergingOf(merging, w.root);
    return [by, guarded, answererOf(answering, w.root)];
  };
  await follow(w, w.root);
  assert.deepEqual(await by(), ["lead", ["deploy/"], "lead"]);
  await change(w, { type: "stop", sourceId: w.root });
  for (const { id } of w.bots) await post(w, "bots", { type: "delete", id });
  await follow(w, w.root);
  assert.ok((await at(w, w.root)).workflow.final);
  // The guarded files belong to the repository.
  assert.deepEqual(await by(), ["you", ["deploy/"], "you"]);
});

test("A project that gets a copy of My team does as My team, and a new My team keeps the setting", async (t) => {
  const { w } = await withTeam(t);
  const now = async () => {
    const { answering } = (await w.read()).workflows!;
    return [teamId, w.root].map((id) => choiceOf(answering, id));
  };
  await setAnswerer(w, "lead", teamId);
  await follow(w, w.root);
  assert.deepEqual(await now(), ["lead", undefined]);
  await setAnswerer(w, "you");
  await change(w, all(copying(await w.read(), w.root)));
  assert.deepEqual(await now(), ["lead", "you"]);
});

test("A project without bots that starts to follow forgets who approved its designs", async (t) => {
  const { w } = await withTeam(t);
  const chosen = async () =>
    (await w.read()).workflows!.approving!.some((a) => a.sourceId === w.root);
  await post(w, "workflows", {
    ...{ type: "approving", sourceId: w.root, by: "you" },
  });
  for (const { id } of w.bots) await post(w, "bots", { type: "delete", id });
  assert.equal(await chosen(), true);
  await follow(w, w.root);
  assert.equal(await chosen(), false);
  await w.restart();
  assert.equal(await chosen(), false);
});

test("A project that is removed keeps its bots, and does not follow when it comes back", async (t) => {
  const { w, other } = await followed(t);
  const before = await at(w, other);
  await post(w, "projects/remove", { sourceId: other });
  const theirs = await bot(w, teamId, "Bot 1");
  const edit = saving({ ...theirs, instructions: "New." });
  await change(w, all(edit));
  await refused(
    w,
    () => send(w, { type: "stop", sourceId: other }),
    403,
    "Add this project to Ducky first.",
  );
  await post(w, "projects", {
    ...{ sourceId: other, workspaceId: other, tasks: { tracker: "github" } },
  });
  await change(w, all(saving({ ...theirs, instructions: "Newer." })));
  assert.deepEqual(await at(w, other), before);
});

test("A project that is removed while Ducky asks the tools gets nothing", async (t) => {
  const { w, other } = await withTeam(t);
  const request = clicked(await w.read(), {
    type: "follow",
    projects: [await start(w, other)],
  });
  const { accounts } = paseo(w);
  paseo(w).accounts = async (provider) => {
    await post(w, "projects/remove", { sourceId: other });
    return accounts(provider);
  };
  assert.equal((await send(w, request)).status, 403);
  assert.deepEqual((await at(w, other)).bots, []);
  assert.deepEqual((await w.read()).follows, []);
});

test("What follows lasts after a restart, and comes back with a backup", async (t) => {
  const { w, other } = await followed(t);
  const before = shown(await w.read());
  await w.restart();
  assert.deepEqual(shown(await w.read()), before);
  backUp(w.dbPath, "copy.sqlite");
  await change(w, { type: "stop", sourceId: other });
  await change(w, all(deleting((await bot(w, teamId, "Bot 2")).id)));
  await w.restart(() => void restore(w.dbPath, "copy.sqlite"));
  assert.deepEqual(shown(await w.read()), before);
});

test("An older release changes the bots, and the owner repairs the difference after it", async (t) => {
  const { w, other } = await followed(t);
  const theirs = await bot(w, teamId, "Bot 1");
  const gone = await bot(w, other, "Bot 2");
  // It knows the usual tables, and nothing of what follows.
  await w.restart(() => {
    for (const row of [
      { ...theirs, instructions: "Older." },
      { ...gone, instructions: "", deleted: true },
    ])
      w.sql("UPDATE bots SET record=? WHERE id=?", JSON.stringify(row), row.id);
  });
  const now = await w.read();
  assert.equal((await bot(w, other, "Bot 1")).instructions, "Be brief.");
  const { behind } = standing(other, now, factsOf(now))!;
  assert.deepEqual(
    behind!.bots.map((b) => [b.name, b.how]),
    [
      ["Bot 1", "changed"],
      ["Bot 2", "added"],
    ],
  );
  await change(w, { type: "update" });
  await sameAsTeam(w, w.root, other);
  // It has its history again.
  assert.equal((await bot(w, other, "Bot 2")).id, gone.id);
});

test("My team changes again after an older release replaced its bots", async (t) => {
  const { w, other } = await followed(t);
  const { bots } = await at(w, teamId);
  await w.restart(() => {
    w.sql("DELETE FROM bots WHERE record ->> '$.sourceId' = ?", teamId);
    for (const bot of bots) {
      const id = crypto.randomUUID();
      w.sql(
        "INSERT INTO bots VALUES (?,?)",
        id,
        JSON.stringify({ ...bot, id }),
      );
    }
  });
  const next = { ...(await bot(w, teamId, "Bot 1")), instructions: "New." };
  await change(w, all(saving(next)));
  for (const sourceId of [w.root, other])
    assert.equal((await bot(w, sourceId, "Bot 1")).instructions, "New.");
});

test("A request that no form sends is refused", async (t) => {
  const { w, other } = await followed(t);
  const theirs = await bot(w, teamId, "Bot 1");
  const merging = { type: "merging", sourceId: other, by: "lead" };
  const running = { type: "project", sourceId: other, running: 1 };
  for (const wrong of [
    {},
    { ...all(saving(theirs)), extra: true },
    { type: "all", edit: { on: "workflow", request: merging } },
    { type: "all", edit: { on: "reviewers", request: running } },
    { type: "here", edit: saving(theirs), seen: "a" },
    { type: "follow", projects: [] },
    { type: "set", sourceId: other, as: "mine" },
  ])
    await refused(w, () => send(w, wrong), 400, /^Check your choices/);
  const { projects } = clicked(await w.read(), {
    type: "follow",
    projects: [await start(w, other)],
  }) as Extract<TeamRequest, { type: "follow" }>;
  const [{ bots, ...rest }] = projects;
  await refused(
    w,
    () =>
      send(w, {
        type: "follow",
        projects: [{ ...rest, bots: bots.slice(1) }],
      }),
    409,
    changedMeanwhile,
  );
});

test("A bot of My team starts nothing in a project and gets no conversation", async (t) => {
  const { w, inTeam } = await followed(t);
  const [first] = (await at(w, teamId)).bots;
  const launched = { id: first.id, instructions: first.instructions };
  const launch = { ...w.approved({ bot: launched }), workflow: undefined };
  const gone = "This bot is no longer in this project. Choose another one.";
  assert.deepEqual(await w.post("launch", launch), {
    status: 409,
    body: { error: gone },
  });
  const condition = { type: "pr", number: 7 };
  const plan = { type: "create", request: launch, condition };
  assert.deepEqual(await w.post("plans", plan), {
    status: 409,
    body: { error: gone },
  });
  const linking = await w.post("chats", {
    ...{ type: "link", id: crypto.randomUUID(), projectId: w.project.id },
    ...{ agentId: "sample", botId: inTeam(assistant) },
  });
  assert.equal(linking.status, 409);
  assert.match(linking.body.error, /cannot talk about this project/);
  // Nor can the workflow of a project name it.
  await change(w, { type: "stop", sourceId: w.root });
  const workflow = { ...w.workflow, review: [inTeam(uuid(2))] };
  assert.deepEqual(await w.post("workflows", { type: "save", workflow }), {
    status: 409,
    body: { error: gone },
  });
  assert.deepEqual(w.state.started, []);
});

test("The agent that leads a project reads nothing of My team, and cannot plan its bots", async (t) => {
  const l = await leadWorld(t);
  await copy(l.w);
  await follow(l.w, l.w.root);
  const now = await l.w.read();
  assert.equal(now.follows!.length, 1);
  const { bots } = teamAt(teamId, now);
  // Neither does the page of the project, which gives the agent its state.
  const page = await l.w.get("projects/" + l.w.project.id);
  const { body, status } = await l.ask("GET");
  assert.deepEqual([page.status, status], [200, 200]);
  for (const read of [page.body, body]) {
    const text = JSON.stringify(read);
    assert.ok(!text.includes(teamId) && !text.includes("follows"));
    assert.ok(!bots.some((b) => text.includes(b.id)));
  }
  assert.ok(JSON.stringify(body).includes("Bot 1"));
  const step = { key: "one", taskId: "example/app#1", direction: "" };
  const botId = bots.find((b) => b.kind === "implementer")!.id;
  assert.deepEqual(
    await l.problems([{ ...step, botId, reason: "First.", after: [] }]),
    ["one: This teammate is not in the project."],
  );
});
