import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { linkOf } from "../shared/follow-sync.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { teamId } from "../shared/schema/team.ts";
import { withLessons } from "../shared/team-lessons.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  all,
  at,
  bot,
  change,
  follow,
  followed,
  join,
  post,
  rowsOf,
  sameAsTeam,
  saving,
  shown,
  twoTeams,
  withTeam,
  work,
} from "./team.fixture.ts";
import { answersOf, setAnswerer } from "./unblock.fixture.ts";
import { type World } from "./workflows.fixture.ts";

// Each new start opens the real stores, so it repairs the teams and finds their bots again.

const copy = "copy.sqlite";

const answers = async (w: World, ...ids: string[]) => {
  const now = await w.read();
  return ids.map((id) => answersOf(now, id));
};

// The records of a table by project.
const recordsOf = (w: World, table: string) =>
  Object.fromEntries(
    rowsOf(w, table).map((row) => [
      row.sourceId,
      JSON.parse(String(row.record)),
    ]),
  );

const tables = ["teams", "bots", "follows", "teamFollows", "answering"];

const everything = (w: World) => tables.map((table) => rowsOf(w, table));

// What an older release makes of the new database: it reads only its own tables, and of a
// link only the fields that it knows.
function followsOf(w: World) {
  const { answering, follows } = {
    answering: recordsOf(w, "answering"),
    follows: recordsOf(w, "follows"),
  };
  const byTeam = answering[teamId]?.by ?? "you";
  return {
    follows: Object.keys(follows),
    by: (sourceId: string) => answering[sourceId]?.by ?? byTeam,
  };
}

// The older release changes a bot of My team, and the projects that it sees.
function changeThere(w: World, { id, name }: Bot, instructions: string) {
  const { follows } = followsOf(w);
  for (const row of rowsOf(w, "bots")) {
    const one: Bot = JSON.parse(String(row.record));
    if (one.id === id || (follows.includes(one.sourceId) && one.name === name))
      w.sql(
        "UPDATE bots SET record=? WHERE id=?",
        JSON.stringify({ ...one, instructions }),
        one.id,
      );
  }
}

// The older release puts a project on My team, with the bots that it has.
async function followThere(w: World, sourceId: string, team: Bot[]) {
  const own = (await at(w, sourceId)).bots;
  const bots = team.map((b) => ({
    from: b.id,
    id: own.find((o) => o.name === "Client " + b.name)!.id,
  }));
  const record = JSON.stringify({ sourceId, bots });
  return () => w.sql("INSERT INTO follows VALUES (?,?)", sourceId, record);
}

for (const lead of ["lead", "later", "you"] as const)
  test(`The update keeps the names, the links and the answers when My team says "${lead}"`, async (t) => {
    const { w, other } = await withTeam(t);
    await follow(w, w.root);
    // Without a team, but with a Chief of Staff of its own.
    const [first] = (await at(w, w.root)).bots;
    const chief: Bot = {
      ...{ ...first, id: crypto.randomUUID(), sourceId: other },
      ...{ name: "Own Chief", kind: "chief", createsIssues: undefined },
    };
    assert.equal(
      (await w.post("bots", { type: "save", bots: [chief] })).status,
      200,
    );
    await setAnswerer(w, lead, teamId);
    const before = shown(await w.read());
    // As the older release left it: no teams, no name of one in a link, and no row for a
    // project that does as My team.
    await w.restart(() => {
      w.sql("DROP TABLE teams");
      w.sql("DROP TABLE teamFollows");
      w.sql("UPDATE follows SET record=json_remove(record, '$.team')");
      w.sql("DELETE FROM answering WHERE sourceId <> ?", teamId);
    });
    const { answering: _, teams, ...rest } = shown(await w.read());
    const { answering: __, teams: ___, ...was } = before;
    assert.deepEqual(rest, was);
    assert.equal(teams.length, 1);
    assert.deepEqual((await w.read()).teams, [{ id: teamId, name: "My team" }]);
    assert.deepEqual(await answers(w, w.root, other), [lead, lead]);
    // The one that follows still does as My team, and the other one has its own answer now.
    await setAnswerer(w, lead === "you" ? "lead" : "you", teamId);
    const changed = lead === "you" ? "lead" : "you";
    assert.deepEqual(await answers(w, w.root, other), [changed, lead]);
    const saved = everything(w);
    await w.restart();
    assert.deepEqual(everything(w), saved);
  });

async function teams(t: TestContext) {
  const { w, other } = await twoTeams(t);
  await setAnswerer(w, "lead", teamId);
  return { w, other };
}

test("An older release finds no project of another team, and the owner answers there", async (t) => {
  const { w, other } = await teams(t);
  const mine = await bot(w, teamId, "Bot 1");
  const theirs = await at(w, other);
  // Also after a start, because the repair must not take the answer away.
  for (const again of [false, true]) {
    if (again) await w.restart();
    const older = followsOf(w);
    assert.deepEqual(older.follows, [w.root]);
    assert.deepEqual([w.root, other].map(older.by), ["lead", "you"]);
  }
  await w.restart(() => changeThere(w, mine, "Older."));
  assert.equal((await bot(w, w.root, "Bot 1")).instructions, "Older.");
  assert.deepEqual(await at(w, other), theirs);
  assert.equal(linkOf(await w.read(), other)!.team, work);
  assert.deepEqual(await answers(w, w.root, other), ["lead", "you"]);
  await sameAsTeam(w, w.root);
});

for (const replaced of [false, true])
  test(`A project that an older release put on My team stays there${replaced ? ", also when its bots are new" : ""}`, async (t) => {
    const { w, other } = await teams(t);
    const { bots } = await at(w, teamId);
    const write = await followThere(w, other, bots);
    const news = bots.map((b) => ({ ...b, id: crypto.randomUUID() }));
    await w.restart(() => {
      write();
      if (!replaced) return;
      // It names its bots there, and then My team gets new ones.
      for (const { kind, name } of bots) {
        const row = rowsOf(w, "bots")
          .map((r): Bot => JSON.parse(String(r.record)))
          .find((b) => b.sourceId === other && b.name === "Client " + name)!;
        w.sql(
          "UPDATE bots SET record=? WHERE id=?",
          JSON.stringify({ ...row, name, kind }),
          row.id,
        );
      }
      w.sql("DELETE FROM bots WHERE record ->> '$.sourceId' = ?", teamId);
      for (const one of news)
        w.sql("INSERT INTO bots VALUES (?,?)", one.id, JSON.stringify(one));
    });
    const now = await w.read();
    const link = linkOf(now, other)!;
    assert.equal(link.team, teamId);
    assert.deepEqual(Object.keys(recordsOf(w, "teamFollows")), []);
    assert.deepEqual(Object.keys(recordsOf(w, "follows")).sort(), [
      ...[w.root, other].sort(),
    ]);
    const ids = (replaced ? news : bots).map((b) => b.id);
    assert.deepEqual(
      new Set(link.bots.map((l) => l.from)),
      new Set(ids),
      "It has the bots of My team.",
    );
    const saved = everything(w);
    await w.restart();
    assert.deepEqual(everything(w), saved);
    await change(w, { type: "update", team: teamId });
    await sameAsTeam(w, other);
  });

// Client work says who answers. The project has only the first choice, so it does the same.
const says = (w: World, by: "lead" | "you", other: string) =>
  post(w, "workflows", {
    ...{ type: "answering", sourceId: work, by, named: [other] },
  });

test("A restored copy never gives back an answer that the owner took away in the team", async (t) => {
  const { w, other } = await twoTeams(t);
  await says(w, "lead", other);
  assert.deepEqual(await answers(w, w.root, other), ["you", "lead"]);
  backUp(w.dbPath, copy);
  const back = async () => {
    await w.restart(() => void restore(w.dbPath, copy));
    return answers(w, w.root, other);
  };
  // Nothing changed since.
  assert.deepEqual(await back(), ["you", "lead"]);
  await says(w, "you", other);
  assert.deepEqual(await back(), ["you", "you"]);
});

test("A restored copy never gives back an answer of a team that the project left", async (t) => {
  const { w, other } = await twoTeams(t);
  await says(w, "lead", other);
  backUp(w.dbPath, copy);
  await join(w, teamId, other);
  assert.deepEqual(await answers(w, other), ["you"]);
  await w.restart(() => void restore(w.dbPath, copy));
  assert.equal(linkOf(await w.read(), other)!.team, work);
  assert.deepEqual(await answers(w, other), ["you"]);
  // A later change of the team does not give it back either.
  const [first] = (await at(w, work)).bots;
  await change(w, all(saving({ ...first, name: "New" })));
  await says(w, "lead", other);
  assert.deepEqual(await answers(w, other), ["you"]);
});

test("An older release has no table of lessons, and the bots keep their instructions", async (t) => {
  const { w, other } = await followed(t);
  const [first] = (await at(w, teamId)).bots;
  const instructions = withLessons("Be kind.", ["Test an empty field."]);
  await change(w, all(saving({ ...first, instructions })));
  const saved = everything(w);
  await w.restart(() => w.sql("DROP TABLE teamLessons"));
  assert.deepEqual(everything(w), saved);
  const [now] = (await at(w, teamId)).bots;
  assert.equal(now.instructions, instructions);
  await sameAsTeam(w, other);
});
