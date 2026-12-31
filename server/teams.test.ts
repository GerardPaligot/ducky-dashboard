import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkOf } from "../shared/follow-sync.ts";
import {
  teamId,
  type TeamEdit,
  type TeamRef,
  type TeamRequest,
} from "../shared/schema/team.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { teamAt } from "../shared/team.ts";
import { link } from "./prepared.fixture.ts";
import { leadWorld, after as laterThan, step } from "./roadmaps.fixture.ts";
import {
  all,
  at,
  bot,
  change,
  clicked,
  copy,
  copying,
  deleting,
  follow,
  join,
  paseo,
  post,
  refused,
  rowsOf,
  sameAsTeam,
  savedOf,
  saving,
  send,
  start,
  together,
  twoTeams,
  withTeam,
  work,
} from "./team.fixture.ts";
import { answersOf, setAnswerer } from "./unblock.fixture.ts";
import { uuid, type World } from "./workflows.fixture.ts";

// The team that changes, and the project that follows it.
type Side = { w: World; team: TeamRef; source: string };
type Make<T> = (side: Side) => T | Promise<T>;

const third = "team-00000000-0000-4000-8000-000000000003";

// One line for each change that a team can have. Without a line for a new one, this does
// not compile.
const edits: Record<TeamEdit["on"], Make<TeamEdit>> = {
  bots: async ({ w, team }) => {
    const [first] = (await at(w, team)).bots;
    return saving({ ...first, name: "Renamed", instructions: "New." });
  },
  workflow: async ({ w, team }) => ({
    on: "workflow",
    request: {
      type: "save",
      workflow: { ...(await at(w, team)).workflow, openPR: false },
    },
  }),
  reviewers: ({ team }) => ({
    on: "reviewers",
    request: { type: "reviewers", sourceId: team, reviewers: 9 },
  }),
  // From the project that follows the team, with new words.
  copy: async ({ w, source, team }) =>
    copying(
      await w.read(),
      source,
      ({ kind }) => (kind === "tester" ? undefined : { instructions: "New." }),
      team,
    ),
};

// The same for each request about a team.
const requests: Record<TeamRequest["type"], Make<TeamRequest>> = {
  create: async ({ w, source }) => ({
    ...{ type: "create", team: { id: third, name: "Tools" } },
    copy: copying(await w.read(), source, undefined, third).request,
  }),
  rename: ({ team }) => ({ type: "rename", team, name: "Another name" }),
  remove: async ({ w, source, team }) => {
    await change(w, { type: "stop", sourceId: source });
    return { type: "remove", team };
  },
  all: async (side) => all(await edits.bots(side)),
  here: async ({ w, source }) => {
    const [first] = (await at(w, source)).bots;
    return {
      type: "here",
      edit: saving({ ...first, instructions: "Only here." }),
    };
  },
  // It goes to a third team.
  follow: async (side) => {
    const { w, source } = side;
    await change(w, await requests.create(side));
    return {
      ...{ type: "follow", team: third },
      projects: [await start(w, source, undefined, third)],
    };
  },
  set: async ({ w, source, team }) => {
    const [first] = (await at(w, team)).bots;
    return { type: "set", sourceId: source, bot: first.id, as: "left" };
  },
  more: async ({ w, source, team }) => {
    const [first] = (await at(w, team)).bots;
    return { type: "more", sourceId: source, bot: first.id, more: "Here too." };
  },
  stop: ({ source }) => ({ type: "stop", sourceId: source }),
  update: async ({ w, team }) => {
    // An older release changed it, and the projects do not have that yet.
    const [first] = (await at(w, team)).bots;
    w.sql(
      "UPDATE bots SET record=json_set(record, '$.instructions', 'Older.') WHERE id=?",
      first.id,
    );
    return { type: "update", team };
  },
};

// The usual requests of the forms, about a project that has its own workflow and one bot
// more. They are the ones that can write what a team is about.
const usual: Record<string, Make<[string, unknown]>> = {
  "a bot": async ({ w, source }) => {
    const alone = await bot(w, source, "Alone");
    const next = { ...alone, instructions: "New." };
    return ["bots", { type: "save", bots: [next] }];
  },
  "a bot that goes": async ({ w, source }) => [
    ...(["bots"] as const),
    { type: "delete", id: (await bot(w, source, "Alone")).id },
  ],
  "the workflow": async ({ w, source }) => {
    const { workflow } = await at(w, source);
    const next: Workflow = { ...workflow, on: false };
    return ["workflows", { type: "save", workflow: next }];
  },
  "when a bot reviews": async ({ w, source }) => {
    const [, second] = (await at(w, source)).workflow.review!;
    return [
      "workflows",
      {
        ...{ type: "rule", sourceId: source, botId: second },
        rule: { lines: 7 },
      },
    ];
  },
  "where they review": ({ source }) => [
    ...(["workflows"] as const),
    { type: "place", sourceId: source, in: "ducky", summary: true },
  ],
  "who merges": ({ source }) => [
    ...(["workflows"] as const),
    { type: "guard", sourceId: source, guarded: ["other/"] },
  ],
  "who approves": ({ source }) => [
    ...(["workflows"] as const),
    { type: "approving", sourceId: source, by: "you" },
  ],
  "who answers in the project": ({ source }) => [
    ...(["workflows"] as const),
    { type: "answering", sourceId: source, by: "lead" },
  ],
  "who answers in the team": ({ source, team }) => [
    ...(["workflows"] as const),
    { type: "answering", sourceId: team, by: "lead", named: [source] },
  ],
  "the number of reviewers": ({ source }) => [
    ...(["limits"] as const),
    { type: "reviewers", sourceId: source, reviewers: 8 },
  ],
  "the agents at the same time": ({ source }) => [
    ...(["limits"] as const),
    { type: "project", sourceId: source, running: 3 },
  ],
};

for (const team of [teamId, work]) {
  const of = team === teamId ? "My team" : "another team";

  // The side that changes, and the places of the other one.
  const sides = (w: World, other: string): [Side, string[]] =>
    team === teamId
      ? [{ w, team, source: w.root }, [work, other]]
      : [{ w, team: work, source: other }, [teamId, w.root]];

  for (const [name, make] of [
    ...Object.entries(requests),
    ...Object.entries(edits).map(
      ([on, make]) =>
        [
          "all with " + on,
          async (side: Side) => all(await make(side)),
        ] as const,
    ),
  ])
    test(`The request "${name}" for ${of} changes nothing in the other team and its project`, async (t) => {
      const { w, other } = await twoTeams(t);
      const [side, others] = sides(w, other);
      const request = await make(side);
      const before = savedOf(w, ...others);
      const everything = JSON.stringify([
        savedOf(w, team, side.source, third),
        rowsOf(w, "teams"),
      ]);
      await change(w, request);
      assert.deepEqual(savedOf(w, ...others), before);
      assert.notEqual(
        JSON.stringify([
          savedOf(w, team, side.source, third),
          rowsOf(w, "teams"),
        ]),
        everything,
        "The request did nothing.",
      );
    });

  test(`The usual requests for ${of} change nothing in the other team and its project`, async (t) => {
    const { w, other } = await twoTeams(t);
    const [side, others] = sides(w, other);
    const { source } = side;
    await change(w, { type: "set", sourceId: source, as: "own" });
    const [first] = (await at(w, source)).bots;
    let n = 90;
    const before = savedOf(w, ...others);
    for (const [name, make] of Object.entries(usual)) {
      if (!(await at(w, source)).bots.some((b) => b.name === "Alone"))
        await post(w, "bots", {
          ...{
            type: "save",
            bots: [{ ...first, id: uuid(n++), name: "Alone" }],
          },
        });
      const own = JSON.stringify(savedOf(w, team, source));
      await post(w, ...(await make(side)));
      assert.deepEqual(savedOf(w, ...others), before, name);
      assert.notEqual(JSON.stringify(savedOf(w, team, source)), own, name);
    }
  });
}

test("A project of another team never does as My team, whatever changes", async (t) => {
  const { w, other } = await twoTeams(t);
  const side: Side = { w, team: work, source: other };
  await setAnswerer(w, "lead", teamId);
  const row = () =>
    rowsOf(w, "answering")
      .filter((r) => r.sourceId === other)
      .map((r) => JSON.parse(String(r.record)));
  const none = { sourceId: other, by: "you", first: true };
  assert.deepEqual(row(), [none]);
  const again = async () => {
    const { bots } = await at(w, work);
    for (const as of ["left", "team"] as const)
      await change(w, { type: "set", sourceId: other, bot: bots[0].id, as });
    await change(w, { type: "set", sourceId: other, as: "own" });
    await change(w, { type: "set", sourceId: other, as: "team" });
  };
  const changes: Make<unknown>[] = [
    () => join(w, work, other),
    ...Object.values(edits).map(
      (make) => async () => change(w, all(await make(side))),
    ),
    async () => change(w, await requests.update(side)),
    again,
  ];
  for (const make of changes) {
    await make(side);
    assert.deepEqual(row(), [none]);
    assert.equal(answersOf(await w.read(), other), "you");
  }
  // What the owner chose there stays too.
  await setAnswerer(w, "lead", other);
  for (const make of changes) {
    await make(side);
    assert.deepEqual(row(), [{ sourceId: other, by: "lead" }]);
  }
});

test("A project goes to another team with its new account, and only that project changes", async (t) => {
  const { w, other } = await twoTeams(t);
  const before = savedOf(w, other, work, teamId);
  const { projects } = await join(w, work, w.root);
  assert.ok(
    projects[0].bots.every(
      (b) =>
        b.how === "changed" && b.what.some(({ what }) => what === "Account"),
    ),
  );
  assert.deepEqual(savedOf(w, other, work, teamId), before);
  const now = await w.read();
  assert.equal(linkOf(now, w.root)!.team, work);
  assert.ok(
    teamAt(w.root, now).bots.every(
      ({ name, settings }) =>
        name.startsWith("Client ") && settings.account === "second",
    ),
  );
});

test("A task, a planned agent and its plan keep what they had when the project changes its team", async (t) => {
  const { w } = await twoTeams(t);
  const request = await w.launch();
  await w.plan("before", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  const kept = () =>
    ["workflowRuns", "plans", "assignments"].map((table) => rowsOf(w, table));
  const before = kept();
  assert.ok(before.every((rows) => rows.length > 0));
  await join(w, work, w.root);
  assert.deepEqual(kept(), before);
  await w.limit({ type: "mac", running: "none" });
  await w.limit({ type: "project", sourceId: w.root, running: "same" });
  w.end("before");
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, { conflicts: false });
  await w.observe();
  assert.deepEqual(
    w.state.started.map((s) => [s.name.split(" · ")[0], s.account]),
    [
      ["#1", "codex"],
      ["#2", "codex"],
      ["#1", "codex"],
      ["#1", "codex"],
    ],
  );
});

test("An approved plan goes on as it was when the project changes its team", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  await copy(w);
  await follow(w, w.root);
  const { request } = copying(await w.read(), teamId, undefined, work);
  const team = { id: work, name: "Client work" } as const;
  await change(w, { type: "create", team, copy: request });
  await l.run([step(1), step(2, { after: laterThan("step-1") })]);
  assert.equal(await l.states(), "1 working, 2 waiting");
  const before = rowsOf(w, "roadmaps");
  assert.ok(before.length > 0);
  await join(w, work, w.root);
  assert.deepEqual(rowsOf(w, "roadmaps"), before);
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 working");
});

test("Two projects in one folder go to another team together", async (t) => {
  const { w, other } = await twoTeams(t);
  link(w.dbPath, [
    {
      ...{ name: "Board", repository: "example/app", sourceId: other },
      ...{ workspaceId: other + "/board", workspaceName: "Board" },
      tasks: { tracker: "asana", kind: "project", id: "7" },
    },
  ]);
  const { projects } = await join(w, teamId, other);
  assert.deepEqual(
    projects.map((p) => p.sourceId),
    [other],
  );
  await sameAsTeam(w, w.root, other);
});

test("Two devices change the same team, and one is asked again", async (t) => {
  const { w, other } = await twoTeams(t);
  const theirs = await bot(w, work, "Client Bot 1");
  const now = await w.read();
  const requests = ["sample-model", "other-model"].map((model) =>
    clicked(
      now,
      all(saving({ ...theirs, settings: { ...theirs.settings, model } })),
    ),
  );
  together(w);
  const answers = await Promise.all(requests.map((r) => send(w, r)));
  const won = answers.findIndex((a) => "saved" in a.body);
  assert.equal(answers[1 - won].body.confirm.changed, true);
  const model = ["sample-model", "other-model"][won];
  for (const sourceId of [work, other])
    assert.equal(
      (await bot(w, sourceId, "Client Bot 1")).settings.model,
      model,
    );
  // A change of the other team meanwhile asks nothing.
  const [mine] = (await at(w, teamId)).bots;
  const request = clicked(await w.read(), all(deleting(theirs.id)));
  await change(w, all(saving({ ...mine, instructions: "New." })));
  assert.ok((await send(w, request)).body.saved);
});

test("The owner is asked again when the project got another team since", async (t) => {
  const { w } = await twoTeams(t);
  const request = clicked(await w.read(), {
    ...{ type: "follow", team: work },
    projects: [await start(w, w.root, undefined, work)],
  });
  await change(w, { type: "stop", sourceId: w.root });
  const { body } = await send(w, request);
  assert.equal(body.confirm.changed, true);
  assert.equal(linkOf(await w.read(), w.root), undefined);
});

test("A change of team needs each account, and a tool that answers", async (t) => {
  const { w } = await twoTeams(t);
  const request = clicked(await w.read(), {
    ...{ type: "follow", team: work },
    projects: [await start(w, w.root, undefined, work)],
  });
  w.state.otherAccounts = [];
  await refused(
    w,
    () => send(w, request),
    409,
    "The Codex account of Client Bot 1 is signed out or not in Paseo any more. Sign in there, or choose another account for Client Bot 1. Nothing was changed.",
  );
  w.state.otherAccounts = ["second"];
  w.state.down = ["paseo"];
  await refused(
    w,
    () => send(w, request),
    502,
    /Nothing was changed in any project\.$/,
  );
  w.state.down = [];
  assert.ok((await send(w, request)).body.saved);
});

for (const account of ["codex", "second"])
  test(`A bot goes to the other team with the account "${account}", and its projects get it`, async (t) => {
    const { w, other } = await twoTeams(t);
    const mine = await bot(w, teamId, "Bot 2");
    const before = savedOf(w, teamId, w.root);
    const add = {
      ...{ ...mine, id: uuid(91), sourceId: work, name: "Copied" },
      settings: { ...mine.settings, account },
    };
    await change(w, all(saving(add)));
    assert.deepEqual(savedOf(w, teamId, w.root), before);
    for (const place of [work, other]) {
      const { instructions, kind, settings } = await bot(w, place, "Copied");
      assert.deepEqual(
        [kind, instructions, settings.account],
        [mine.kind, mine.instructions, account],
      );
    }
    // In the place of a bot of the same kind, the one of the project keeps its ID.
    const replaced = await bot(w, work, "Client Bot 5");
    const known = await bot(w, other, "Client Bot 5");
    const { settings } = add;
    const next = { ...mine, id: replaced.id, sourceId: work, settings };
    await change(w, all(saving(next)));
    assert.equal((await bot(w, other, mine.name)).id, known.id);
  });

test("A team with a project stays, and one that is gone takes nothing any more", async (t) => {
  const { w, other } = await twoTeams(t);
  const theirs = await bot(w, work, "Client Bot 1");
  await refused(
    w,
    () => send(w, { type: "remove", team: work }),
    409,
    /follows Client work\. Choose another team there/,
  );
  await setAnswerer(w, "you", work);
  await join(w, teamId, other);
  await change(w, { type: "remove", team: work });
  assert.ok(savedOf(w, work).every(([, rows]) => !rows!.length));
  assert.ok(!(await w.read()).teams!.some((t) => t.id === work));
  const late = { type: "save", bots: [theirs] };
  assert.equal((await w.post("bots", late)).status, 403);
  assert.equal((await send(w, all(saving(theirs)))).status, 409);
  await sameAsTeam(w, w.root, other);
});

test("The owner of a repository is known for the team that was chosen last", async (t) => {
  const { w } = await twoTeams(t);
  const owners = async () =>
    (await w.read()).teams!.map(({ name, owners }) => [name, owners]);
  assert.deepEqual(await owners(), [
    ["My team", undefined],
    ["Client work", ["example"]],
  ]);
  const { after } = await join(w, teamId, w.root);
  assert.deepEqual(after.teams![0].owners, ["example"]);
  await w.restart();
  assert.deepEqual(await owners(), [
    ["My team", ["example"]],
    ["Client work", undefined],
  ]);
});

test("A project that is removed while Ducky asks the tools gets nothing", async (t) => {
  const { w, other } = await withTeam(t);
  const request = clicked(await w.read(), {
    type: "follow",
    team: teamId,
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

for (const by of ["lead", "you"] as const)
  test(`A project without bots goes to another team with the answers on "${by}"`, async (t) => {
    const { w } = await twoTeams(t);
    await setAnswerer(w, by, w.root);
    await change(w, { type: "stop", sourceId: w.root });
    for (const { id } of (await at(w, w.root)).bots)
      await post(w, "bots", { type: "delete", id });
    const row = () =>
      rowsOf(w, "answering")
        .filter((r) => r.sourceId === w.root)
        .map((r) => JSON.parse(String(r.record)));
    assert.deepEqual(row(), [{ sourceId: w.root, by }]);
    await join(w, work, w.root);
    // Only the choice of the owner for themselves stays. Else it does as its new team.
    assert.deepEqual(row(), [
      { sourceId: w.root, by: "you", ...(by === "lead" && { first: true }) },
    ]);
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
