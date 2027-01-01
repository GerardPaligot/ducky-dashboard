import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { linkOf } from "../shared/follow-sync.ts";
import { instructionLimit } from "../shared/schema/launch.ts";
import { type TeamLesson } from "../shared/schema/team-lessons.ts";
import { teamId, type TeamRef } from "../shared/schema/team.ts";
import { lessonsIn, withLessons } from "../shared/team-lessons.ts";
import { lessonsAt, lessonWords } from "./team-lessons.fixture.ts";
import {
  all,
  bot,
  change,
  copying,
  followed,
  join,
  post,
  refused,
  saving,
  send,
  start,
  twoTeams,
  withTeam,
  work,
} from "./team.fixture.ts";
import { uuid, type World } from "./workflows.fixture.ts";

const lesson = (more: Partial<TeamLesson> = {}): TeamLesson => ({
  ...{ id: crypto.randomUUID(), team: teamId, text: lessonWords },
  ...{ owner: "github:example", personal: true, state: "proposed" },
  at: new Date().toISOString(),
  sources: ["example/app", "example/poems"].map((repository, i) => ({
    ...{ repository, projectId: uuid(80 + i), rule: uuid(90 + i) },
  })),
  ...more,
});

// The bot of a team that writes code, with these lessons.
const builder = async (w: World, lessons: string[], team: TeamRef = teamId) => {
  const { bots = [] } = await w.read();
  const found = bots.find(
    (b) => b.sourceId === team && b.kind === "implementer" && !b.deleted,
  )!;
  const { text } = lessonsIn(found.instructions);
  return { ...found, instructions: withLessons(text, lessons) };
};

const give = async (w: World, lessons: string[], team?: TeamRef) =>
  change(w, all(saving(await builder(w, lessons, team))));

// My team has one lesson that waits, and both projects follow it.
async function waiting(t: TestContext, more: Partial<TeamLesson> = {}) {
  const made = await followed(t);
  const l = lessonsAt(made.w);
  l.save(lesson(more));
  return { ...made, l };
}

const linesIn = async (w: World, sourceId: string) =>
  lessonsIn(
    (await w.read()).bots!.find(
      (b) => b.sourceId === sourceId && b.kind === "implementer",
    )!.instructions,
  ).lessons;

test("A save makes the lesson accepted, and a removal counts as refused", async (t) => {
  const { l, other, w } = await waiting(t);
  await give(w, ["Another lesson."]);
  assert.equal(l.lessons()[0].state, "proposed");
  await give(w, [lessonWords]);
  assert.equal(l.lessons()[0].state, "accepted");
  for (const id of [w.root, other])
    assert.deepEqual(await linesIn(w, id), [lessonWords]);
  const saved = l.lessons();
  w.pass(1);
  await w.observe();
  assert.deepEqual(l.lessons(), saved);
  await give(w, []);
  const [{ refusedWith, state }] = l.lessons();
  assert.deepEqual(
    [state, refusedWith],
    ["refused", ["example/app", "example/poems"]],
  );
});

test("The form of a team that nobody follows does the same", async (t) => {
  const { w } = await withTeam(t);
  const l = lessonsAt(w);
  l.save(lesson());
  await post(w, "bots", {
    ...{ type: "save", bots: [await builder(w, [lessonWords])] },
  });
  assert.equal(l.lessons()[0].state, "accepted");
  const eleven = Array.from({ length: 11 }, (_, i) => `Check ${i}.`);
  const request = { type: "save", bots: [await builder(w, eleven)] };
  await refused(
    w,
    () => w.post("bots", request),
    409,
    /has 11 lessons, and 10 is the most/,
  );
  const { id } = await builder(w, []);
  await post(w, "bots", { type: "delete", id });
  assert.equal(l.lessons()[0].state, "refused");
});

test("An exception of a project stays, and work that began or waits keeps its instructions", async (t) => {
  const { l, other, w } = await waiting(t);
  const theirs = await builder(w, []);
  await change(w, {
    ...{ type: "set", sourceId: other, bot: theirs.id, as: "own" },
  });
  const request = await w.launch();
  const planned = await w.plan("before", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  await give(w, [lessonWords]);
  assert.deepEqual(await linesIn(w, other), []);
  assert.deepEqual(await linesIn(w, w.root), [lessonWords]);
  assert.equal(l.lessons()[0].state, "accepted");
  w.end("before");
  w.write(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  assert.ok(w.state.started.every((s) => !s.prompt.includes(lessonWords)));
  assert.ok(!planned.prompt.includes(lessonWords));
});

test("An eleventh lesson, or a text that is too long with the one of a project, changes nothing", async (t) => {
  const { l, other, w } = await waiting(t);
  const lines = Array.from({ length: 10 }, (_, i) => `Check ${i}.`);
  await give(w, lines);
  const more = saving(await builder(w, [...lines, lessonWords]));
  await refused(
    w,
    () => send(w, all(more)),
    409,
    /has 11 lessons, and 10 is the most/,
  );
  const { id } = await builder(w, []);
  const adds = "a".repeat(instructionLimit.project - 500);
  await change(w, { type: "more", sourceId: other, bot: id, more: adds });
  const long = Array.from({ length: 5 }, (_, i) => `${i} ` + "b".repeat(290));
  await refused(
    w,
    async () => send(w, all(saving(await builder(w, long)))),
    409,
    /characters too long together with those that .* adds/,
  );
  assert.equal(l.lessons()[0].state, "proposed");
});

test("A lesson never goes to another team with a copy of a bot", async (t) => {
  const { w } = await twoTeams(t);
  const l = lessonsAt(w);
  l.save(lesson());
  await give(w, [lessonWords]);
  const third = "team-00000000-0000-4000-8000-000000000003";
  // `originals` takes the lessons out, so this is what no form sends.
  const { bots = [] } = await w.read();
  const { request } = copying(
    await w.read(),
    w.root,
    ({ id }) => ({ instructions: bots.find((b) => b.id === id)!.instructions }),
    third,
  );
  const create = { type: "create", team: { id: third, name: "Tools" } };
  await refused(
    w,
    () => send(w, { ...create, copy: request }),
    409,
    /belongs to My team, and a lesson never goes to another team/,
  );
  const clean = copying(await w.read(), w.root, undefined, third).request;
  assert.ok(clean.bots.every((b) => !b.instructions.includes(lessonWords)));
  const { status } = await send(w, { ...create, copy: clean });
  assert.equal(status, 200);
  // The same words in the bot of the other team.
  const theirs = saving(await builder(w, [lessonWords], work));
  await refused(w, () => send(w, all(theirs)), 409, /belongs to My team/);
});

test("Only a project of the same owner joins a team with a lesson of an organization", async (t) => {
  const { other, w } = await withTeam(t);
  const l = lessonsAt(w);
  l.save(lesson({ owner: "github:club", personal: false }));
  await give(w, [lessonWords]);
  const joins = async (sourceId: string) => ({
    ...{ type: "follow", team: teamId },
    projects: [await start(w, sourceId)],
  });
  await refused(
    w,
    async () => send(w, await joins(other)),
    409,
    /comes from the repositories of club, and .* belongs to another owner/,
  );
  l.owners.set("example/app", Error("private"));
  await refused(
    w,
    async () => send(w, await joins(other)),
    502,
    /^Ducky could not read who owns example\/app\..* Nothing was changed\.$/,
  );
  // One without a code service is known at once.
  const { sourceId: path } = l.project("Notes", "");
  w.state.others.push(path);
  w.state.workspaces.push({ path, root: path, name: "Notes", handle: path });
  l.asked.length = 0;
  await refused(
    w,
    async () => send(w, await joins(path)),
    409,
    /and Notes belongs to another owner, or has none/,
  );
  assert.deepEqual(l.asked, []);
  // GitHub says that the repository is of the organization now.
  l.owners.set("example/app", { owner: "Club" });
  await join(w, teamId, other);
  assert.deepEqual(await linesIn(w, other), [lessonWords]);
  assert.equal(linkOf(await w.read(), other)!.team, teamId);
});

test("After an organization moved, each step that takes its lesson out is saved", async (t) => {
  const { other, w } = await followed(t);
  const l = lessonsAt(w);
  l.save(lesson({ personal: false }));
  const first = await builder(w, [lessonWords]);
  const second = (await w.read()).bots!.find(
    (b) => b.sourceId === teamId && b.id !== first.id && !b.deleted,
  )!;
  const both = [first, { ...second, instructions: first.instructions }];
  await change(w, all(saving(...both)));
  for (const repository of ["example/app", "example/poems"])
    l.owners.set(repository, { owner: "moved" });
  // Nothing more gets it, and what has it can lose it.
  await change(w, all(saving({ ...both[1], instructions: "Be kind." })));
  await refused(w, () => send(w, all(saving(both[1]))), 409, /another owner/);
  await change(w, { type: "stop", sourceId: other });
  await give(w, []);
  assert.equal(l.lessons()[0].state, "refused");
});

test("A project that is not in Ducky any more stops no save", async (t) => {
  const { other, w } = await followed(t);
  const l = lessonsAt(w);
  l.save(lesson({ owner: "github:example", personal: false }));
  // It has no owner, so it could not join the team now.
  w.sql(
    "INSERT INTO follows VALUES (?,?)",
    ...["/gone", JSON.stringify({ sourceId: "/gone", team: teamId, bots: [] })],
  );
  await give(w, [lessonWords]);
  assert.deepEqual(await linesIn(w, other), [lessonWords]);
});

test("A team that is deleted loses its lessons", async (t) => {
  const { other, w } = await twoTeams(t);
  const l = lessonsAt(w);
  l.save(lesson(), lesson({ team: work }));
  await change(w, { type: "stop", sourceId: other });
  await change(w, { type: "remove", team: work });
  assert.deepEqual([l.lessons(work).length, l.lessons().length], [0, 1]);
});

test("The bot of a team keeps its name in the lessons that it gets", async (t) => {
  const { w } = await waiting(t);
  await give(w, [lessonWords]);
  const { instructions } = await bot(w, w.root, "Bot 1");
  assert.ok(instructions.startsWith("Be brief.\n\nLessons of the team."));
});
