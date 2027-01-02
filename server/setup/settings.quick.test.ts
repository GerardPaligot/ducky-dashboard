import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, followed, site } from "../../shared/follow.fixture.ts";
import { allowed, setupValue } from "../../shared/schema/setup.ts";
import { teamId } from "../../shared/schema/team.ts";
import { allSettings, settingsAt } from "./settings.ts";
import { placeIn } from "./setup.fixture.ts";

const valueOf = async (key: string, at: ReturnType<typeof placeIn>) =>
  settingsAt(at)
    .find((s) => s.key === key)!
    .read(at);

test("Each setting is there once, and reads its value", async () => {
  const at = placeIn(app);
  const all = allSettings(at.ducky);
  assert.equal(new Set(all.map((s) => s.key)).size, all.length);
  for (const setting of settingsAt(at)) {
    setupValue.parse(await setting.read(at));
    allowed.parse(await setting.allowed(at));
  }
});

test("A place only has its own settings", () => {
  const groups = (sourceId: string) => [
    ...new Set(settingsAt(placeIn(sourceId)).map((s) => s.place)),
  ];
  assert.deepEqual(groups(app).sort(), ["ducky", "project", "team"]);
  assert.deepEqual(groups(teamId).sort(), ["ducky", "team"]);
  assert.deepEqual(groups(""), ["ducky"]);
});

test("A setting says the names of the bots, and those that fit", async () => {
  const at = placeIn(teamId);
  assert.deepEqual(await valueOf("workflow.review", at), ["Reader"]);
  assert.equal(await valueOf("workflow.final", at), "Judge");
  assert.equal(await valueOf("workflow.design", at), "none");
  assert.equal(await valueOf("workflow.fix", at), "author");
  const final = settingsAt(at).find((s) => s.key === "workflow.final")!;
  assert.deepEqual(await final.allowed(at), {
    kind: "choice",
    of: [
      { value: "Judge", name: "Judge" },
      { value: "none", name: "Nobody" },
    ],
  });
});

test("A project that follows a team says what the team decides", async () => {
  const at = placeIn(site, { places: followed() });
  assert.equal(await valueOf("decide.answer", at), "team");
  assert.equal(await valueOf("decide.answer", placeIn(app)), "you");
  assert.equal(await valueOf("limits.reviewers", at), "4");
});

type Change = [
  key: string,
  before: string | string[],
  after: string | string[],
  asks: boolean,
];

const changes: Change[] = [
  ["project.tools", ["orca", "paseo"], ["paseo"], true],
  ["project.tools", ["paseo"], ["orca", "paseo"], false],
  ["project.tasks", "github", "none", true],
  ["project.tasks", "none", "github", false],
  ["project.code", "origin", "none", true],
  ["project.code", "none", "origin", false],
  ["project.computer", "here", "Studio", true],
  ["project.computer", "Studio", "here", true],
  ["tasks.place.asana", "Home", "Work", false],
  ["harness", "ducky", ["build: write"], true],
  ["harness", ["build: write"], "ducky", true],
];

test("A change needs a code when it gives a right, spends more or removes something", () => {
  const at = placeIn(app);
  for (const [key, before, after, asks] of changes) {
    const setting = allSettings(at.ducky).find((s) => s.key === key);
    assert.ok(setting?.request, key);
    assert.equal(
      !!setting.asks?.(at, before, after),
      asks,
      `${key}: ${before} → ${after}`,
    );
  }
});
