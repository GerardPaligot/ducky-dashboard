import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { freeName, newNames, type Rename } from "../shared/bot-names.ts";
import { botsOf } from "../shared/bots.ts";
import { chatPrompt } from "../shared/chat.ts";
import { changedMeanwhile } from "../shared/follow-sync.ts";
import { kindOf } from "../shared/schema/kinds.ts";
import { teamId, type TeamEdit } from "../shared/schema/team.ts";
import {
  all,
  assistant,
  at,
  bot,
  change,
  clicked,
  copy,
  factsOf,
  names,
  post,
  refused,
  sameAsTeam,
  saving,
  send,
  start,
  teamWorld,
} from "./team.fixture.ts";
import { type World } from "./workflows.fixture.ts";

const outside = "/ducky-test/nowhere";

// The bots of the project have the names that Ducky gave before.
async function earlier(w: World) {
  const taken: string[] = [];
  const bots = botsOf((await w.read()).bots, w.root).map((b) => {
    const name = freeName(kindOf(b.kind).name, taken);
    taken.push(name);
    return { ...b, name };
  });
  await post(w, "bots", { type: "save", bots });
}

const offer = async (w: World, sourceId: string) => {
  const now = await w.read();
  return newNames(sourceId, now, factsOf(now).isHere);
};

const renaming = (sourceId: string, names: Rename[]) => ({
  ...{ type: "rename" as const, sourceId, names },
});

const forTeam = (names: Rename[]): TeamEdit => ({
  on: "bots",
  request: renaming(teamId, names),
});

// A teammate with an open conversation, whose title is its name.
async function talking(w: World) {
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
  assert.equal(w.state.names[agentId], "Assistant");
}

test("The bots of a project get the new names, and nothing else changes", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  await talking(w);
  await w.launch({ ...w.approved(), workflow: undefined });
  const titles = { ...w.state.names };
  assert.ok(Object.keys(titles).length > 1);
  const before = await w.read();
  const list = await offer(w, w.root);
  assert.ok(list.length > 3);
  const request = renaming(w.root, list);
  // The answer can be lost, and two clicks send it twice.
  for (const _ of [1, 2]) {
    await post(w, "bots", request);
    const after = await w.read();
    assert.deepEqual(
      after.bots,
      before.bots!.map((b) => ({
        ...b,
        name: list.find((n) => n.id === b.id)?.to ?? b.name,
      })),
    );
    assert.deepEqual(after.assignments, before.assignments);
    assert.deepEqual(after.workflows!.saved, before.workflows!.saved);
    // The agents keep their titles in their tool, also the conversation.
    assert.deepEqual(w.state.names, titles);
  }
  assert.ok((await names(w, w.root)).includes("Researcher"));
  assert.deepEqual(await offer(w, w.root), []);
});

test("A name that changed since refuses all of them", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  const list = await offer(w, w.root);
  const mine = await bot(w, w.root, list[0].from);
  await post(w, "bots", { type: "save", bots: [{ ...mine, name: "Mine" }] });
  const ask = () => w.post("bots", renaming(w.root, list));
  await refused(w, ask, 409, /^These names changed/);
});

test("My team gives the new names to the projects that follow, and not to their exceptions", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  await copy(w);
  const other = (await w.addProject()).sourceId;
  const [own, left] = [
    await bot(w, teamId, "Reviewer"),
    await bot(w, teamId, "Architect"),
  ];
  await change(w, {
    type: "follow",
    team: teamId,
    projects: [
      await start(w, w.root, ({ from }) =>
        from === own.id ? { keep: true } : {},
      ),
      await start(w, other, ({ from }) =>
        from === left.id ? { keep: true } : {},
      ),
    ],
  });
  await talking(w);
  const titles = { ...w.state.names };
  const list = await offer(w, teamId);
  // The version of the first project has this name, and the new one is still free.
  assert.equal(list.find((n) => n.id === own.id)?.to, "Bug Hunter");
  const edit = forTeam(list);
  // Nothing changes before the owner confirms.
  await refused(w, () => w.post("bots", edit.request), 409, /^Projects follow/);
  const { body } = await send(w, all(edit));
  assert.equal(body.confirm.projects.length, 2);
  const request = clicked(await w.read(), all(edit));
  await change(w, all(edit));
  const now = (await w.read()).bots;
  assert.equal((await send(w, request)).status, 200);
  assert.deepEqual((await w.read()).bots, now);

  const [team, first, second] = await Promise.all(
    [teamId, w.root, other].map((id) => names(w, id)),
  );
  assert.ok(team.includes("Bug Hunter") && team.includes("Formalizer"));
  assert.ok(first.includes("Reviewer") && !first.includes("Bug Hunter"));
  assert.ok(first.includes("Formalizer") && first.includes("Researcher"));
  assert.ok(second.includes("Bug Hunter") && !second.includes("Formalizer"));
  assert.deepEqual(w.state.names, titles);
  // The exceptions are still exceptions, and end as before.
  const set = { type: "set", as: "team" } as const;
  await change(w, { ...set, sourceId: w.root, bot: own.id });
  await change(w, { ...set, sourceId: other, bot: left.id });
  await sameAsTeam(w, w.root, other);
});

test("A project that follows cannot rename its bots by itself", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  const list = await offer(w, w.root);
  await copy(w);
  await change(w, {
    type: "follow",
    team: teamId,
    projects: [await start(w, w.root)],
  });
  const request = renaming(w.root, list);
  const edit: TeamEdit = { on: "bots", request };
  // A page from before the project followed.
  await refused(w, () => w.post("bots", request), 409, /follows My team now/);
  for (const type of ["all", "here"])
    await refused(w, () => send(w, { type, edit }), 409, changedMeanwhile);
});

test("The bot of a project that has the new name does not block My team", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  await copy(w);
  await change(w, {
    type: "follow",
    team: teamId,
    projects: [await start(w, w.root)],
  });
  const guest = { ...w.bots[0], id: crypto.randomUUID(), name: "Bug Hunter" };
  await post(w, "bots", { type: "save", bots: [guest] });
  await change(w, all(forTeam(await offer(w, teamId))));
  assert.ok((await names(w, teamId)).includes("Bug Hunter 2"));
  assert.ok((await names(w, w.root)).includes("Bug Hunter 2"));
  assert.equal((await bot(w, w.root, "Bug Hunter")).id, guest.id);
});

test("Each bot follows its own copy, also when a taken name moved the numbers", async (t) => {
  const w = await teamWorld(t);
  await earlier(w);
  const guest = { ...w.bots[0], id: crypto.randomUUID(), name: "Bug Hunter" };
  await post(w, "bots", { type: "save", bots: [guest] });
  const { bots } = await copy(w);
  await change(w, all(forTeam(await offer(w, teamId))));
  assert.ok((await names(w, teamId)).includes("Bug Hunter 3"));
  const lines = (await start(w, w.root)).bots;
  for (const { from, id } of bots)
    assert.equal(lines.find((l) => l.from === id)?.id, from);
});

test("The owner refuses once in each place, also after a restart", async (t) => {
  const w = await teamWorld(t);
  const keep = (sourceId: string) =>
    w.post("bots", { type: "keepNames", sourceId });
  const { bots } = await at(w, w.root);
  assert.deepEqual((await w.read()).keptNames, []);
  for (const _ of [1, 2]) assert.equal((await keep(w.root)).status, 200);
  await w.restart();
  assert.deepEqual((await w.read()).keptNames, [w.root]);
  assert.equal((await keep(teamId)).status, 200);
  assert.deepEqual((await w.read()).keptNames, [w.root, teamId]);
  assert.equal((await keep(outside)).status, 403);
  assert.deepEqual((await w.read()).keptNames, [w.root, teamId]);
  assert.deepEqual((await at(w, w.root)).bots, bots);
});

test("A rename that no form sends is refused", async (t) => {
  const w = await teamWorld(t);
  const { id, name } = await bot(w, w.root, "Guide");
  const line = { id, from: name, to: "Researcher" };
  for (const wrong of [
    renaming(w.root, []),
    renaming(w.root, [{ ...line, to: " " }]),
    renaming(w.root, [{ ...line, to: "x".repeat(61) }]),
  ])
    await refused(w, () => w.post("bots", wrong), 400, /^Check the choices/);
  const elsewhere = () => w.post("bots", renaming(outside, [line]));
  await refused(w, elsewhere, 403, /./);
  // The usual change of a bot still works after it.
  await post(w, "bots", renaming(w.root, [line]));
  const renamed = await bot(w, w.root, "Researcher");
  const { request } = saving({ ...renamed, name: "Guide" });
  await post(w, "bots", request);
});
