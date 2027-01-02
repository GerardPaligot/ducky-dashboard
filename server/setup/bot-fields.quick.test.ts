import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { withEdit } from "../../shared/edits.ts";
import { app, id, reader } from "../../shared/follow.fixture.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type SetupValue } from "../../shared/schema/setup.ts";
import { teamEdit, teamId } from "../../shared/schema/team.ts";
import { botFields, firstJob, isWider, reasonFor } from "./bot-fields.ts";
import { type At } from "./setting.ts";
import { placeIn } from "./setup.fixture.ts";

const fieldOf = (key: string) => botFields.find((f) => f.key === key)!;

// The value before, and the one that the same field reads after the change.
const changes: [key: string, before: SetupValue, after: SetupValue][] = [
  ["name", "Cat", "Owl"],
  ["picture", "cat", "dog"],
  ["tool", "paseo", "orca"],
  ["provider", "codex", "claude"],
  ["account", "codex", "second"],
  ["model", "none", "big"],
  ["reasoning", "none", "high"],
  ["instructions", "Look twice.", "none"],
  ["comments", "off", "on"],
];

test("Each field of a bot changes alone", () => {
  assert.equal(new Set(botFields.map((f) => f.key)).size, botFields.length);
  const at = placeIn(app);
  const cat = at.places.bots.find((b) => b.id === id(12))!;
  for (const [key, before, after] of changes) {
    const field = fieldOf(key);
    assert.deepEqual(field.read(cat, at), before, key);
    const next = { ...cat, ...field.write!(cat, after) };
    assert.deepEqual(field.read(next, at), after, key);
    // And back, as it was.
    const back = { ...next, ...field.write!(next, before) };
    assert.deepEqual(JSON.parse(JSON.stringify(back)), cat, key);
  }
});

test("The conditions and the review of a reviewer are in the workflow", () => {
  const at = placeIn(teamId);
  const bot = at.places.bots.find((b) => b.id === reader)!;
  const go = (now: At, key: string, value: SetupValue) => {
    const edit = teamEdit.parse(fieldOf(key).edit!(now, bot, value));
    const places = withEdit(now.places, edit) as At["places"];
    return { ...now, places };
  };
  const read = (now: At, key: string) => fieldOf(key).read(bot, now);
  const listed = go(at, "review.files", ["src/"]);
  const both = go(listed, "review.lines", "40");
  assert.deepEqual(read(both, "review.files"), ["src/"]);
  assert.equal(read(both, "review.lines"), "40");
  const none = go(go(both, "review.files", []), "review.lines", "none");
  assert.deepEqual(none.places.workflows.rules, []);
  const use = fieldOf("review.use").allowed(at, bot);
  assert.ok("kind" in use && use.kind === "choice" && use.of.length);
});

test("A field that a bot does not have gives no reason", () => {
  const files = fieldOf("review.files");
  assert.match(reasonFor(files, ["src/"], [])!, /more tasks/);
  assert.equal(reasonFor(files, ["src/"], undefined), undefined);
  assert.equal(reasonFor(files, undefined, []), undefined);
  const when = fieldOf("job.when");
  assert.match(reasonFor(when, undefined, "Each week.")!, /by itself/);
  assert.equal(reasonFor(when, undefined, "none"), undefined);
  assert.match(reasonFor(fieldOf("job.asks"), undefined, "off")!, /without/);
});

test("Another kind takes away what it cannot have", () => {
  const at = placeIn(app);
  const cat = { ...at.places.bots.find((b) => b.id === id(12))! };
  const write = (bot: Bot, kind: string) => ({
    ...bot,
    ...fieldOf("kind").write!(bot, kind),
  });
  const chief = write({ ...cat, comments: true }, "chief");
  assert.equal(chief.comments, false);
  const own = write(cat, "own-job");
  assert.deepEqual(own.job, firstJob);
  assert.equal(write(own, "tester").job, undefined);
  // A skill takes the place of the text.
  const skilled = { ...own, ...fieldOf("job.skill").write!(own, "count") };
  assert.deepEqual([skilled.instructions, skilled.job?.skill], ["", "count"]);
  const edit = { on: "bots", request: { type: "save", bots: [skilled] } };
  assert.ok(teamEdit.parse(edit));
});

const asked: [
  key: string,
  before: SetupValue,
  after: SetupValue,
  is: boolean,
][] = [
  ["name", "Cat", "Owl", false],
  ["picture", "cat", "dog", false],
  ["format", "none", "Short.", false],
  ["kind", "reviewer", "tester", true],
  ["tool", "paseo", "orca", true],
  ["provider", "codex", "claude", true],
  ["account", "codex", "second", true],
  ["model", "big", "none", true],
  ["reasoning", "low", "high", true],
  ["instructions", "Be brief.", "none", true],
  ["comments", "off", "on", true],
  ["comments", "on", "off", false],
  ["creates-issues", "off", "on", true],
  ["creates-issues", "on", "off", false],
  ["job.skill", "none", "count", true],
  ["job.when", "none", "Each week", true],
  ["job.when", "Each week", "none", false],
  ["job.on", "task", "pull", false],
  ["job.writes", "off", "on", true],
  ["job.writes", "on", "off", false],
  ["job.asks", "on", "off", true],
  ["job.asks", "off", "on", false],
  ["job.per-day", "5", "6", true],
  ["job.per-day", "6", "5", false],
  ["review.files", ["src/"], [], true],
  ["review.files", [], ["src/"], false],
  ["review.lines", "40", "none", true],
  ["review.lines", "40", "30", true],
  ["review.lines", "40", "50", false],
  ["review.lines", "none", "40", false],
  ["review.use", "reviewer", "tester", true],
];

test("A field needs a code when it gives a right or starts more", () => {
  for (const [key, before, after, is] of asked)
    assert.equal(
      !!fieldOf(key).asks?.(before, after),
      is,
      `${key}: ${before} → ${after}`,
    );
  const keys = new Set(asked.map(([key]) => key));
  assert.deepEqual(
    botFields.map((f) => f.key).filter((key) => !keys.has(key)),
    [],
  );
});

test("A list of files is wider when it lets another file in", () => {
  assert.ok(isWider(["src/"], ["src/", "docs/"]));
  assert.ok(isWider(["!docs/"], []));
  assert.ok(isWider(["src/", "!src/old/"], ["src/"]));
  assert.ok(isWider(["src/"], ["!docs/"]));
  assert.ok(!isWider(["src/", "docs/"], ["src/"]));
  assert.ok(!isWider([], ["!docs/"]));
  assert.ok(!isWider(["src/"], ["src/", "!src/old/"]));
});
