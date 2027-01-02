import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, first, id } from "../../shared/follow.fixture.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { botsOf } from "../../shared/bots.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { teamId } from "../../shared/schema/team.ts";
import { checkLeaks, fileOf, leakOf, readFile } from "./file.ts";
import { invented, placeIn } from "./setup.fixture.ts";

const file = (sourceId: string = teamId) => fileOf(placeIn(sourceId));

const withBot = (change: object) => {
  const { bots, ...rest } = file();
  return { ...rest, bots: [{ ...bots[0], ...change }, ...bots.slice(1)] };
};

const refuses = (value: unknown, reason: RegExp) =>
  assert.throws(() => readFile(value), { message: reason });

test("An export has names, and nothing of this computer", () => {
  for (const place of [teamId, app]) {
    const own = file(place);
    assert.deepEqual(readFile(JSON.parse(JSON.stringify(own))), own);
    const text = JSON.stringify(own);
    for (const part of [app, "account", "example/app", teamId, id(1), id(11)])
      assert.ok(!text.includes(part), part);
    assert.equal(leakOf(own, []), undefined);
  }
  const { bots, kind, settings } = file();
  assert.equal(kind, "team");
  assert.deepEqual(settings["workflow.review"], ["Reader"]);
  assert.equal(settings["workflow.final"], "Judge");
  assert.equal(settings["decide.merge"], undefined);
  assert.deepEqual(bots.find((b) => b.name === "Reader")?.review, {
    ...{ files: [], lines: null },
  });
  assert.equal(file(app).settings["decide.merge"], "you");
});

test("A file with something private is refused, and the answer does not repeat it", () => {
  const title = "Move the invoices to the new bank";
  const texts = [
    "Use token=abcdefgh12345678.",
    "Ask someone@example.com first.",
    "Read /home/me/notes.md first.",
    `Look at ${["192", "168", "1", "20"].join(".")} first.`,
    `Look at ${["fd12", "3456", "", "1"].join(":")} first.`,
    `Remember: ${title}.`,
  ];
  for (const instructions of texts) {
    const leak = leakOf(readFile(withBot({ instructions })), [title]);
    assert.match(leak ?? "", /instructions of Writer/, instructions);
    for (const word of instructions.split(" ").filter((w) => w.length > 9))
      assert.ok(!leak!.includes(word), word);
  }
  const named = leakOf(readFile(withBot({ name: title })), [title]);
  assert.match(named ?? "", /the name of bot 1/);
  const settings = { "decide.never-merge": ["/home/me/"] };
  const guarded = { ...file(app), settings };
  assert.match(leakOf(readFile(guarded), []) ?? "", /of decide\.never-merge/);
});

test("A file names only who works, so another place can take it", () => {
  const places = first();
  const { bots, workflows } = places;
  const [writer, reader, judge] = botsOf(bots, teamId);
  const { saved } = workflows!;
  const team = { ...workflowOf(saved, teamId), sourceId: app };
  workflows!.saved = [...saved!.filter((w) => w.sourceId !== app), team];
  for (const one of [writer, reader, judge]) one.sourceId = app;
  workflows!.merging = [{ sourceId: app, by: "lead", guarded: [] }];
  workflows!.answering = [{ sourceId: app, by: "later" }];
  workflows!.places = [{ ...reviewPlaceOf([], app), chooses: "lead" }];
  const now = () => {
    const { settings } = fileOf(placeIn(app, { places }));
    return [
      ...["workflow.review", "workflow.final", "decide.merge"],
      ...["decide.answer", "review.chooses"],
    ].map((key) => settings[key]);
  };
  assert.deepEqual(now(), [["Reader"], "Judge", "lead", "later", "lead"]);
  Object.assign(reader, { kind: "implementer", comments: false });
  judge.kind = "tester";
  assert.deepEqual(now(), [[], "none", "you", "you", "all"]);
});

test("Only what a file can have is taken", () => {
  refuses({}, /no setup file/);
  refuses({ ...file(), format: 2, new: 1 }, /newer Ducky/);
  refuses({ ...file(), command: "x" }, /does not know .*: command\./);
  refuses(withBot({ account: "codex" }), /: bots\.0\.account\./);
  refuses(withBot({ kind: "other" }), /Check bots\.0\.kind/);
  refuses(withBot({ name: "reader" }), /two bots with the name Reader/);
  const settings = (given: object) => ({ ...file(), settings: given });
  refuses(settings({ "workflow.onn": "on" }), /Did you mean workflow\.on\?/);
  refuses(settings({ "project.folder": "x" }), /cannot be in a file/);
  refuses(settings({ "decide.merge": "you" }), /a team has no decide\.merge/);
  refuses(withBot({ instructions: "a".repeat(900_000) }), /900000 characters/);
  const many = Array.from({ length: 101 }, (_, i) => ({
    ...file().bots[0],
    name: "Bot " + i,
  }));
  refuses({ ...file(), bots: many }, /Check bots/);
  // From a Ducky that did not have the others yet.
  const older = settings({ "workflow.on": "on" });
  assert.deepEqual(readFile(older).settings, older.settings);
});

test("Without the titles of the private tasks, no file is taken", async () => {
  const places = first();
  const { projects } = invented({ places });
  const tasks = { tracker: "asana", kind: "project", id: "7" };
  const list = () => projects.list().map((p) => ({ ...p, tasks }));
  const readProjectSources = () => Promise.reject(Error());
  const ducky = invented({
    places,
    more: { projects: { ...projects, list }, services: { readProjectSources } },
  });
  await assert.rejects(checkLeaks(ducky, app, file(app)), /Try again/);
});
