import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { answeringOf } from "../shared/blocked.ts";
import { changedTeam, copyOf, withCopy } from "../shared/team.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { teamId } from "../shared/schema/team.ts";
import { author } from "../shared/schema/workflows.ts";
import { leadWorld } from "./roadmaps.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  architect,
  assistant,
  asked,
  at,
  copy,
  paseo,
  placeIn,
  post,
  requestFor,
  send,
  teamWorld,
  together,
  withTeam,
  without,
} from "./team.fixture.ts";
import { lead, uuid, type World } from "./workflows.fixture.ts";

const names = (bots: Pick<Bot, "name">[]) => bots.map((b) => b.name);

const refused = async (
  w: World,
  request: unknown,
  status: number,
  error: RegExp | string,
) => {
  const before = await w.read();
  const answer = await send(w, request);
  assert.equal(answer.status, status, JSON.stringify(answer.body));
  if (typeof error === "string") assert.equal(answer.body.error, error);
  else assert.match(answer.body.error, error);
  const after = await w.read();
  for (const key of ["bots", "limits", "workflows"] as const)
    assert.deepEqual(after[key], before[key]);
};

test("A project becomes My team, and My team starts another project, with every choice", async (t) => {
  const w = await teamWorld(t);
  const project = await at(w, w.root);
  const { bots: first } = await copy(w, w.root, teamId);
  const team = await at(w, teamId);
  const other = (await w.addProject()).sourceId;
  const { bots: second } = await copy(w, teamId, other);
  const known = new Set(w.bots.map((b) => b.id));
  for (const [sourceId, idOf] of [
    [teamId, (id: string) => first.find((b) => b.from === id)!.id],
    [
      other,
      (id: string) =>
        second.find((b) => b.from === first.find((f) => f.from === id)!.id)!.id,
    ],
  ] as const) {
    const [r1, r2, r3, fixer, solver] = [2, 5, 6, 3, 4].map((n) =>
      idOf(uuid(n)),
    );
    const place = await at(w, sourceId);
    assert.deepEqual(
      place.bots,
      w.bots.map((bot) => ({ ...bot, id: idOf(bot.id), sourceId })),
    );
    assert.ok(place.bots.every((b) => !known.has(b.id)));
    place.bots.forEach((b) => known.add(b.id));
    assert.deepEqual(place.workflow, {
      ...{ sourceId, on: true, openPR: true, review: [r1, r2, r3] },
      ...{ fix: fixer, final: idOf(lead), ci: solver, conflicts: solver },
    });
    assert.deepEqual(place.rules, [
      { sourceId, botId: r2, files: ["src/"], lines: 20 },
    ]);
    // Neither the limit of agents nor who merges.
    assert.deepEqual(place.limits, { sourceId, reviewers: 4 });
    assert.equal(place.merging, undefined);
  }
  assert.deepEqual(await at(w, w.root), project);
  assert.deepEqual(await at(w, teamId), team);
  await w.observe();
  assert.deepEqual([w.state.started, w.state.sent], [[], []]);
});

test("The copy has the name, the instructions and the setup that the owner chose in the form", async (t) => {
  const w = await teamWorld(t);
  await copy(w, w.root, teamId, ({ id, settings }) =>
    id === uuid(1)
      ? {
          ...{ name: " Rex ", instructions: "For all projects." },
          settings: { ...settings, model: "other-model" },
        }
      : {},
  );
  const [rex, next] = (await at(w, teamId)).bots;
  const { id: _, sourceId: __, ...first } = w.bots[0];
  assert.partialDeepStrictEqual(rex, {
    ...{ ...first, name: "Rex", instructions: "For all projects." },
    settings: { ...first.settings, model: "other-model" },
  });
  assert.equal(next.instructions, "Be brief.");
});

test("A bot that is left out leaves its steps, and a step can become empty", async (t) => {
  const { w, other, inTeam } = await withTeam(t);
  const { bots } = await copy(
    w,
    teamId,
    other,
    without(...[5, 3, 4].map((n) => inTeam(uuid(n)))),
  );
  const idOf = (id: string) => bots.find((b) => b.from === inTeam(id))!.id;
  const { rules, workflow } = await at(w, other);
  assert.deepEqual(workflow, {
    ...{ sourceId: other, on: true, openPR: true },
    review: [idOf(uuid(2)), idOf(uuid(6))],
    final: idOf(lead),
  });
  assert.deepEqual(rules, []);
});

test("Without its reviewers, the first step is empty, and the bot that wrote the code stays", async (t) => {
  const w = await teamWorld(t);
  const workflow = { ...w.workflow, fix: author, conflicts: author };
  await post(w, "workflows", { type: "save", workflow });
  await copy(w, w.root, teamId, without(...[2, 5, 6].map(uuid), lead));
  const team = await at(w, teamId);
  const ci = team.bots.find((b) => b.name === "Bot 4")!.id;
  assert.deepEqual(team.workflow, {
    ...{ sourceId: teamId, on: true, openPR: true },
    ...{ fix: author, ci, conflicts: author },
  });
});

test("A project that has bots gets only the kinds that it lacks, and keeps its workflow", async (t) => {
  const { w, other } = await withTeam(t);
  const own: Bot[] = [
    { ...w.bots[1], id: uuid(50), sourceId: other, name: "Own reviewer" },
    { ...w.bots[0], id: uuid(51), sourceId: other, name: "Own writer" },
  ];
  await post(w, "bots", { type: "save", bots: own });
  const workflow = {
    ...{ sourceId: other, on: false, openPR: false },
    review: [uuid(50)],
  };
  await post(w, "workflows", { type: "save", workflow });
  await w.limit({ type: "reviewers", sourceId: other, reviewers: 2 });
  await post(w, "workflows", {
    ...{ type: "merging", sourceId: other, by: "lead" },
  });
  const before = await at(w, other);
  const request = await asked(w, teamId, other);
  assert.deepEqual(names(request.bots), ["Bot 30", "Planner", "Guide"]);
  // The kind of this one is there already.
  const { bots: team } = await at(w, teamId);
  const reviewer = team.find((b) => b.name === "Bot 2")!;
  const { instructions, name, settings } = reviewer;
  const extra = { id: crypto.randomUUID(), instructions, name, settings };
  await refused(
    w,
    { ...request, bots: [{ ...extra, from: reviewer.id }] },
    409,
    changedTeam,
  );
  await post(w, "team/copy", request);
  const { bots, ...rest } = await at(w, other);
  const { bots: kept, ...same } = before;
  assert.deepEqual(rest, same);
  assert.deepEqual(bots.slice(0, 2), kept);
  assert.deepEqual(names(bots.slice(2)), ["Bot 30", "Planner", "Guide"]);
});

test("A name that is taken is refused, also between two copies", async (t) => {
  const { w, other, inTeam } = await withTeam(t);
  const twice = (name: string, id: string) =>
    asked(w, teamId, other, (bot) => (bot.id === inTeam(id) ? { name } : {}));
  await refused(
    w,
    await twice("bot 3", uuid(2)),
    409,
    /^Another bot of this project is called bot 3\. Choose another name\.$/,
  );
  const own = { ...w.bots[1], id: uuid(50), sourceId: other, name: "Planner" };
  await post(w, "bots", { type: "save", bots: [own] });
  await refused(
    w,
    await asked(w, teamId, other),
    409,
    /^Another bot of this project is called Planner\. /,
  );
  await post(w, "team/copy", await twice("Drafter", architect));
  assert.ok(names((await at(w, other)).bots).includes("Drafter"));
});

test("A new My team replaces the old one for good, and its names are free", async (t) => {
  const { w } = await withTeam(t);
  const old = await at(w, teamId);
  // Also one that was deleted since.
  await post(w, "bots", { type: "delete", id: old.bots[0].id });
  await refused(
    w,
    await asked(w, w.root, teamId, ({ id }) =>
      id === uuid(1) ? { name: "Bot 2" } : {},
    ),
    409,
    /^Another bot of My team is called Bot 2\. /,
  );
  await copy(w, w.root, teamId, without(uuid(5)));
  const { bots } = await w.read();
  const kept = bots!.filter((b) => b.sourceId === teamId);
  assert.deepEqual(names(kept), names(w.bots.filter((b) => b.id !== uuid(5))));
  assert.ok(!kept.some((b) => old.bots.some((o) => o.id === b.id)));
  // The rule went away with its bot.
  assert.deepEqual((await at(w, teamId)).rules, []);
});

test("A tool that does not have the project is refused with the name of the bot", async (t) => {
  const { w, other, inTeam } = await withTeam(t);
  const inOrca = await asked(w, teamId, other, ({ id, settings }) =>
    id === inTeam(uuid(3))
      ? { settings: { ...settings, orchestrator: "orca" } }
      : {},
  );
  w.state.hiding = ["orca"];
  await refused(
    w,
    inOrca,
    409,
    "Bot 3 uses Orca, which does not have this project. Choose another tool for Bot 3, or leave it out.",
  );
  w.state.hiding = [];
  w.state.down = ["orca"];
  await refused(w, inOrca, 502, /^Bot 3: Orca answered with an error\./);
  // Nothing of the copy needs this tool.
  await copy(w, teamId, other);
  // My team can hold a bot of any tool.
  w.state.down = ["orca", "paseo"];
  await copy(w, w.root, teamId);
});

test("An account that is signed out, missing or not read is refused without its ID", async (t) => {
  const { w, other } = await withTeam(t);
  const tool = paseo(w);
  const { accounts } = tool;
  const request = await asked(w, teamId, other);
  w.state.accounts = false;
  const gone =
    "The Codex account of Bot 1 is signed out or not in Paseo any more. Choose another account for Bot 1, or leave it out.";
  await refused(w, request, 409, gone);
  w.state.accounts = true;
  await refused(
    w,
    await asked(w, teamId, other, ({ name, settings }) =>
      name === "Bot 1" ? { settings: { ...settings, account: "someone" } } : {},
    ),
    409,
    gone,
  );
  const row = { id: "codex", name: "someone@example.com", usable: false };
  tool.accounts = async () => [{ ...row, unread: true }];
  await refused(
    w,
    request,
    502,
    "Paseo could not check the Codex account of Bot 1. Try again.",
  );
  tool.accounts = () => Promise.reject(Error("private"));
  await refused(
    w,
    request,
    502,
    "Bot 1: Ducky could not read the Codex accounts in Paseo. Check that it is running.",
  );
  let reads = 0;
  tool.accounts = (provider) => {
    reads++;
    return accounts(provider);
  };
  await post(w, "team/copy", request);
  assert.equal(reads, 1);
});

test("Who merges is never copied, and a project without bots goes back to You", async (t) => {
  const { w } = await withTeam(t);
  const merging = { sourceId: w.root, guarded: ["deploy/"] };
  const before = (await at(w, w.root)).merging!;
  assert.equal(before.by, "lead");
  assert.ok(before.since);
  assert.equal((await at(w, teamId)).merging, undefined);
  for (const { id } of w.bots) await post(w, "bots", { type: "delete", id });
  assert.deepEqual((await at(w, w.root)).merging, before);
  await copy(w, teamId, w.root);
  const after = await at(w, w.root);
  assert.ok(after.workflow!.final);
  assert.deepEqual(after.merging, { ...merging, by: "you" });
  // The limit of agents of this project stays too.
  assert.deepEqual(after.limits, {
    ...{ sourceId: w.root, running: 2, reviewers: 4 },
  });
});

test("Who answers a blocked agent is never copied, and a project without bots goes back to You", async (t) => {
  const { w } = await withTeam(t);
  const by = async (sourceId: string) =>
    answeringOf((await w.read()).workflows!.answering ?? [], sourceId).by;
  await post(w, "workflows", {
    ...{ type: "answering", sourceId: w.root, by: "lead" },
  });
  await copy(w, w.root, teamId);
  assert.equal(await by(teamId), "you");
  assert.equal(await by(w.root), "lead");
  for (const { id } of w.bots) await post(w, "bots", { type: "delete", id });
  await copy(w, teamId, w.root);
  assert.equal(await by(w.root), "you");
});

test("My team keeps bots, a workflow, rules and a number of reviewers, and refuses the rest", async (t) => {
  const { w } = await withTeam(t);
  const own = { ...w.bots[1], id: uuid(60), sourceId: teamId, name: "Late" };
  await post(w, "bots", { type: "save", bots: [own] });
  const { workflow } = await at(w, teamId);
  const review = [workflow!.review![0], own.id];
  await post(w, "workflows", {
    ...{ type: "save", workflow: { ...workflow!, review } },
  });
  const rule = { lines: 5 };
  await post(w, "workflows", {
    ...{ type: "rule", sourceId: teamId, botId: own.id, rule },
  });
  await w.limit({ type: "reviewers", sourceId: teamId, reviewers: 2 });
  const before = await at(w, teamId);
  assert.deepEqual(before.workflow!.review, review);
  assert.deepEqual(before.limits!.reviewers, 2);
  assert.deepEqual(before.rules.at(-1), {
    ...{ sourceId: teamId, botId: own.id, lines: 5 },
  });
  const sourceId = teamId;
  for (const [path, body] of [
    ["workflows", { type: "merging", sourceId, by: "lead" }],
    ["workflows", { type: "answering", sourceId, by: "lead" }],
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

for (const [name, direction] of [
  ["to a project", "project"],
  ["to My team", "team"],
] as const) {
  test(`The same request ${name} makes one copy, at the same time and later`, async (t) => {
    const { w, other } = await withTeam(t);
    const [from, to] =
      direction === "team" ? [w.root, teamId] : [teamId, other];
    const request = await asked(w, from, to);
    if (direction === "project") together(w);
    const answers = await Promise.all([send(w, request), send(w, request)]);
    assert.deepEqual(
      answers.map((a) => a.status),
      [200, 200],
    );
    const place = await at(w, to);
    assert.deepEqual(
      place.bots.map((b) => b.id),
      request.bots.map((b) => b.id),
    );
    // What the owner changed since stays.
    const [first] = place.bots;
    const bots = [{ ...first, name: "Renamed" }];
    await post(w, "bots", { type: "save", bots });
    const changed = await at(w, to);
    // The answer was lost, and no tool is needed to give it again.
    w.state.down = ["paseo", "orca"];
    await post(w, "team/copy", request);
    assert.deepEqual(await at(w, to), changed);
  });

  test(`Of two different requests ${name} at the same time, one wins`, async (t) => {
    const { w, other } = await withTeam(t);
    const [from, to] =
      direction === "team" ? [w.root, teamId] : [teamId, other];
    const requests = [await asked(w, from, to), await asked(w, from, to)];
    if (direction === "project") together(w);
    const answers = await Promise.all(requests.map((r) => send(w, r)));
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
    const won = answers.findIndex((a) => a.status === 200);
    assert.deepEqual(answers[1 - won].body, { error: changedTeam });
    assert.deepEqual(
      (await at(w, to)).bots.map((b) => b.id),
      requests[won].bots.map((b) => b.id),
    );
  });
}

test("A copy is refused once My team or the project changed since the form opened", async (t) => {
  const { w, other } = await withTeam(t);
  const request = await asked(w, teamId, other);
  const [bot] = (await at(w, teamId)).bots;
  const bots = [{ ...bot, instructions: "Be longer." }];
  await post(w, "bots", { type: "save", bots });
  await refused(w, request, 409, changedTeam);
  const again = await asked(w, teamId, other);
  await w.limit({ type: "reviewers", sourceId: other, reviewers: 5 });
  await refused(w, again, 409, changedTeam);
  const back = await asked(w, w.root, teamId);
  await w.limit({ type: "reviewers", sourceId: w.root, reviewers: 5 });
  await refused(w, back, 409, changedTeam);
  // What is not copied changes nothing for the form.
  const last = await asked(w, teamId, other);
  await w.limit({ type: "project", sourceId: other, running: 1 });
  await post(w, "team/copy", last);
});

test("A copy that fails half way writes nothing, and the same request then works", async (t) => {
  const { w, other } = await withTeam(t);
  await post(w, "workflows", {
    ...{ type: "guard", sourceId: other, guarded: ["deploy/"] },
  });
  // One of the last tables of a copy.
  const sql = (command: string) => {
    const db = new DatabaseSync(w.dbPath);
    db.exec(command);
    db.close();
  };
  for (const [from, to] of [
    [teamId, other],
    [w.root, teamId],
  ]) {
    const request = await asked(w, from, to);
    sql(
      "CREATE TRIGGER full BEFORE INSERT ON projectLimits BEGIN SELECT RAISE(ABORT, 'private'); END",
    );
    await refused(
      w,
      request,
      502,
      "Ducky could not copy these bots, and changed nothing. Try again.",
    );
    sql("DROP TRIGGER full");
    await post(w, "team/copy", request);
    assert.equal((await at(w, to)).bots.length, w.bots.length);
  }
});

test("A project stays when its copy fails, and gets the bots with a second request", async (t) => {
  const { w, other } = await withTeam(t);
  const request = await asked(w, teamId, other);
  w.state.down = ["paseo"];
  await refused(w, request, 502, /^Bot 1: Paseo answered with an error\./);
  w.state.down = [];
  const { projects } = await w.read();
  assert.ok(projects!.some((p) => p.sourceId === other));
  await post(w, "team/copy", request);
  assert.equal((await at(w, other)).bots.length, w.bots.length);
});

test("A project that is not in Ducky is refused in both directions", async (t) => {
  const { w, other } = await withTeam(t);
  const requests = [
    await asked(w, teamId, other),
    await asked(w, w.root, teamId),
  ];
  for (const sourceId of [other, w.root])
    await post(w, "projects/remove", { sourceId });
  for (const request of requests)
    await refused(w, request, 403, "Add this project to Ducky first.");
});

test("A project that is removed while Ducky asks the tools gets nothing", async (t) => {
  const { w, other } = await withTeam(t);
  const request = await asked(w, teamId, other);
  const { accounts } = paseo(w);
  paseo(w).accounts = async (provider) => {
    await post(w, "projects/remove", { sourceId: other });
    return accounts(provider);
  };
  assert.equal((await send(w, request)).status, 403);
  assert.deepEqual((await at(w, other)).bots, []);
});

test("A request that no form sends is refused", async (t) => {
  const { w, other } = await withTeam(t);
  const request = await asked(w, teamId, other);
  const [first, second] = request.bots;
  for (const wrong of [
    {},
    { ...request, from: w.root },
    { ...request, to: teamId },
    { ...request, bots: [] },
    { ...request, bots: [first, { ...second, id: first.id }] },
    { ...request, bots: [first, { ...second, from: first.from }] },
    { ...request, bots: [{ ...first, kind: "chief" }] },
    { ...request, more: true },
  ])
    await refused(w, wrong, 400, /^Check the choices of these bots/);
});

test("A change of My team changes no project, and the reverse", async (t) => {
  const { w, other } = await withTeam(t);
  await copy(w, teamId, other);
  const change = async (sourceId: string) => {
    const { bots, workflow } = await at(w, sourceId);
    const [first, second] = bots;
    const saved = [{ ...first, name: "New", instructions: "New." }];
    await post(w, "bots", { type: "save", bots: saved });
    await post(w, "workflows", {
      ...{ type: "save", workflow: { ...workflow!, on: false, fix: author } },
    });
    await post(w, "workflows", {
      ...{ type: "rule", sourceId, botId: workflow!.review![1] },
    });
    await post(w, "bots", { type: "delete", id: second.id });
    await w.limit({ type: "reviewers", sourceId, reviewers: 9 });
  };
  const places = [w.root, teamId, other];
  for (const changed of [teamId, other]) {
    const before = await Promise.all(places.map((id) => at(w, id)));
    await change(changed);
    const after = await Promise.all(places.map((id) => at(w, id)));
    places.forEach((id, i) =>
      id === changed
        ? assert.notDeepEqual(after[i], before[i])
        : assert.deepEqual(after[i], before[i]),
    );
  }
});

test("My team lasts after a restart, and comes back with a backup", async (t) => {
  const { w } = await withTeam(t);
  const team = await at(w, teamId);
  assert.equal(team.bots.length, w.bots.length);
  await w.restart();
  assert.deepEqual(await at(w, teamId), team);
  backUp(w.dbPath, "copy.sqlite");
  await copy(w, w.root, teamId, without(uuid(2)));
  assert.notDeepEqual(await at(w, teamId), team);
  await w.restart(() => void restore(w.dbPath, "copy.sqlite"));
  assert.deepEqual(await at(w, teamId), team);
});

test("One copy holds more bots than the owner can save at once", async (t) => {
  const { w } = await withTeam(t);
  const more = Array.from({ length: 6 }, (_, i) => ({
    ...{ ...w.bots[0], id: uuid(70 + i), name: "More " + i },
  }));
  await post(w, "bots", { type: "save", bots: more });
  const { bots } = await copy(w, w.root, teamId);
  assert.equal(bots.length, w.bots.length + 6);
  assert.deepEqual(names((await at(w, teamId)).bots), names(bots));
});

// Without the order of the places, which nothing shows.
const shown = (data: Pick<Snapshot, "bots" | "limits" | "workflows">) => {
  const list = <T extends { sourceId: string }>(all: T[] = []) =>
    all.toSorted((a, b) => (a.sourceId < b.sourceId ? -1 : 1));
  return JSON.parse(
    JSON.stringify({
      bots: list(data.bots),
      limits: { ...data.limits, projects: list(data.limits!.projects) },
      saved: list(data.workflows!.saved),
      rules: list(data.workflows!.rules),
      merging: list(data.workflows!.merging),
    }),
  );
};

test("The page and the demo compute what the server saves", async (t) => {
  const { w, other } = await withTeam(t);
  const check = async (from: string, to: string) => {
    const before = await w.read();
    const request = requestFor(before, from, to);
    await post(w, "team/copy", request);
    const expected = withCopy(before, copyOf(request, before), to);
    assert.notDeepEqual(shown(expected), shown(before));
    assert.deepEqual(shown(await w.read()), shown(expected));
  };
  await check(teamId, other);
  await check(w.root, teamId);
  // Only a missing kind.
  const planner = (await at(w, other)).bots.find((b) => b.name === "Planner")!;
  await post(w, "bots", { type: "delete", id: planner.id });
  await check(teamId, other);
  // A project that lets Ducky merge, and has no bot any more.
  for (const { id } of w.bots) await post(w, "bots", { type: "delete", id });
  await check(teamId, w.root);
  assert.equal(placeIn(await w.read(), w.root).merging!.by, "you");
});

test("A bot of My team starts nothing in a project and gets no conversation", async (t) => {
  const { w, inTeam } = await withTeam(t);
  const [first] = (await at(w, teamId)).bots;
  const bot = { id: first.id, instructions: first.instructions };
  const launch = { ...w.approved({ bot }), workflow: undefined };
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
  const workflow = { ...w.workflow, review: [inTeam(uuid(2))] };
  assert.deepEqual(await w.post("workflows", { type: "save", workflow }), {
    status: 409,
    body: { error: gone },
  });
  assert.deepEqual(w.state.started, []);
});

test("The agent that leads a project reads nothing of My team, and cannot plan its bots", async (t) => {
  const l = await leadWorld(t);
  await copy(l.w, l.w.root, teamId, ({ name }) => ({ name: "Hidden " + name }));
  const { bots } = await at(l.w, teamId);
  const { body, status } = await l.ask("GET");
  assert.equal(status, 200);
  const text = JSON.stringify(body);
  assert.ok(text.includes("Bot 1"));
  assert.ok(!text.includes("Hidden") && !text.includes(teamId));
  const step = { key: "one", taskId: "example/app#1", direction: "" };
  const botId = bots.find((b) => b.kind === "implementer")!.id;
  assert.deepEqual(
    await l.problems([{ ...step, botId, reason: "First.", after: [] }]),
    ["one: This teammate is not in the project."],
  );
});
