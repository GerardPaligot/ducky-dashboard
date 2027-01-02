import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, followed, site } from "../../shared/follow.fixture.ts";
import { allowed, setupValue } from "../../shared/schema/setup.ts";
import { workflowRequest } from "../../shared/schema/workflows.ts";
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
  ["workflow.on", "off", "on", true],
  ["workflow.on", "on", "off", false],
  ["workflow.open-pr", "off", "on", true],
  ["workflow.open-pr", "on", "off", false],
  ...["design", "fix", "final", "ci", "conflicts"].flatMap((step): Change[] => [
    ["workflow." + step, "none", "Cat", true],
    ["workflow." + step, "Dog", "Cat", true],
    ["workflow." + step, "Cat", "none", false],
  ]),
  ["workflow.review", ["Cat"], ["Cat", "Dog"], true],
  ["workflow.review", ["Cat"], ["Dog"], true],
  ["workflow.review", ["Cat", "Dog"], ["Cat"], false],
  ["review.place", "ducky", "github", true],
  ["review.place", "github", "ducky", false],
  ["review.summary", "off", "on", true],
  ["review.summary", "on", "off", false],
  ["review.corrects", "all", "bugs", false],
  ["review.chooses", "all", "lead", true],
  ["review.chooses", "lead", "all", false],
  ["decide.merge", "you", "lead", true],
  ["decide.merge", "lead", "you", false],
  ["decide.never-merge", ["a/", "b/"], ["a/"], true],
  ["decide.never-merge", ["a/"], ["a/", "b/"], false],
  ["decide.answer", "you", "later", true],
  ["decide.answer", "you", "lead", true],
  ["decide.answer", "lead", "you", false],
  ["decide.design", "you", "later", true],
  ["decide.design", "you", "lead", true],
  ["decide.design", "lead", "you", false],
  ["start.stack", "off", "on", true],
  ["start.stack", "on", "off", false],
  ["start.refine", "off", "on", false],
  ["limits.reviewers", "4", "5", true],
  ["limits.reviewers", "5", "4", false],
  ["limits.running", "2", "3", true],
  ["limits.running", "2", "same", true],
  ["limits.running", "same", "3", false],
  ["limits.agents", "3", "4", true],
  ["limits.agents", "3", "none", true],
  ["limits.agents", "none", "3", false],
  ["limits.agents.Tower", "3", "4", true],
  ["limits.account", "90", "none", true],
  ["limits.account", "90", "80", false],
  ["relay.address", "none", "https://relay.example.com", true],
  ["relay.address", "https://relay.example.com", "none", true],
  ["updates.repository", "example/ducky", "sample/ducky", true],
  ["harness", "ducky", ["build: write"], true],
  ["harness", ["build: write"], "ducky", true],
];

test("A change needs a code when it gives a right, spends more or removes something", () => {
  const tower = { id: "computer-1a2b3c4d", name: "Tower" };
  const at = placeIn(app, {
    more: { services: { computers: { saved: () => [tower] } } },
  });
  for (const [key, before, after, asks] of changes) {
    const setting = allSettings(at.ducky).find((s) => s.key === key);
    assert.ok(setting && (setting.request ?? setting.edit), key);
    assert.equal(
      !!setting.asks?.(at, before, after),
      asks,
      `${key}: ${before} → ${after}`,
    );
  }
});

test("A project asks when its team says that the Chief of Staff answers", () => {
  const places = followed();
  const answering = (by: "you" | "lead") => ({
    ...places,
    workflows: {
      ...places.workflows!,
      answering: [{ sourceId: teamId, by }],
    },
  });
  const answer = (by: "you" | "lead") => {
    const at = placeIn(site, { places: answering(by) });
    const setting = settingsAt(at).find((s) => s.key === "decide.answer")!;
    return !!setting.asks!(at, "you", "team");
  };
  assert.deepEqual([answer("lead"), answer("you")], [true, false]);
});

// What the page sends for the workflow of a place, and not for one task.
const ofPlace = workflowRequest.options.flatMap(({ shape }) =>
  "workflow" in shape || "sourceId" in shape ? [shape.type.value] : [],
);

test("Each choice about the workflow of a project has a setting", async () => {
  const at = placeIn(app);
  const sent = new Set<string>();
  for (const setting of settingsAt(at)) {
    if (!/^(workflow|review|decide|start)\./.test(setting.key)) continue;
    const value = await setting.read(at);
    const made =
      setting.edit?.(at, value) ?? (await setting.request!(at, value, value));
    sent.add((made.request as { type: string }).type);
  }
  // A bot has the rule of its review. See `bot-fields.quick.test.ts`.
  assert.deepEqual([...sent, "rule"].sort(), [...ofPlace].sort());
});

test("The address of the relay and of the updates is one that Ducky can use", async () => {
  const services = { relay: {}, updates: { usual: "example/ducky" } };
  const at = placeIn("", { more: { services } });
  const sent = async (key: string, given: string) => {
    const setting = settingsAt(at).find((s) => s.key === key)!;
    const value = await setting.normal!(at, given);
    return (await setting.request!(at, value, given)).request;
  };
  const relay = "https://relay.example.com";
  assert.deepEqual(await sent("relay.address", relay + "/"), { url: relay });
  assert.deepEqual(await sent("relay.address", "none"), { url: null });
  await assert.rejects(
    sent("relay.address", relay + "/path"),
    /without a path/,
  );
  const from = (name: string) => sent("updates.repository", name);
  for (const name of ["usual", "Example/Ducky"])
    assert.deepEqual(await from(name), { repository: null });
  assert.deepEqual(await from("sample/ducky"), { repository: "sample/ducky" });
  await assert.rejects(from("sample"), /owner\/name/);
});
