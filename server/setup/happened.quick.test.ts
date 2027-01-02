import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  app,
  first,
  followed,
  id,
  starting,
  two,
  work,
} from "../../shared/follow.fixture.ts";
import { type Places } from "../../shared/team.ts";
import { type Context } from "../context.ts";
import { actions } from "../actions/index.ts";
import { testActions } from "../actions/setup-tests.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { lookFor, seenOf } from "./again.ts";
import { placeMark } from "./outcome.ts";
import { invented } from "./setup.fixture.ts";

const ofTests = testActions.map((a) => a.name);

const setup = ({ command, name }: { command: string; name: string }) =>
  ["set", "project", "bot", "team"].includes(command) || ofTests.includes(name);

// Those that never ask for a code. Nothing looks for their lost answer.
const never = [
  ...["bot-keep", "bot-keep-names", "team-rename"],
  ...["bug-test-stop", "bug-test-mark", "bug-test-bug"],
];

test("Each new action that can have a code says later if it happened", () => {
  for (const action of actions)
    if (setup(action)) {
      const { happened, name, needsCode } = action;
      assert.equal(!!happened, !never.includes(name), `${name} ${needsCode}`);
    }
});

const look = (name: string, ducky: Context, seen: Record<string, string>) =>
  actions.find((a) => a.name === name)!.happened!(ducky, {
    seen,
    takenAt: "2026-01-02",
  } as Confirmation);

const ducky = (more: Record<string, unknown> = {}) =>
  invented({ places: first(), more });

const project = ducky().projects.list()[0];

test("set reads the setting again", async () => {
  const of = (key: string, sourceId = app) => ({ key, sourceId });
  const tools = (before: string[], after: string[]) =>
    look("set", ducky(), seenOf(of("project.tools"), before, after));
  assert.equal(await tools([], ["orca", "paseo"]), "done");
  // A tool can have the folder already.
  assert.equal(await tools(["orca", "paseo"], []), undefined);
  assert.equal(await tools(["orca"], ["paseo"]), undefined);
  const place = of("tasks.place.asana", "");
  const moved = (before: string, after: string) =>
    look("set", ducky(), seenOf(place, before, after));
  assert.equal(await moved("Work", "Home"), "done");
  assert.equal(await moved("Home", "Work"), "nothing");
  assert.equal(await moved("Work", "Other"), undefined);
});

test("A new project is there with its tasks, or nobody knows", async () => {
  const added = (sourceId: string, list?: string) =>
    look("project-add", ducky(), lookFor({ sourceId, list }));
  assert.equal(await added(app, "github"), "done");
  assert.equal(await added(app), "done");
  assert.equal(await added(app, "none"), undefined);
  assert.equal(await added("/other"), undefined);
});

test("A removed project is gone, or as before, or something between", async () => {
  const at = (enabled: string[], stars: string[]) =>
    ducky({
      projects: {
        ...ducky().projects,
        all: () => [project],
        enabled: () => new Set(enabled),
      },
      stars: { list: () => stars },
    });
  const state = JSON.stringify([true, [project.id], false]);
  const seen = lookFor({ sourceId: app, state });
  const removed = (enabled: string[], stars: string[]) =>
    look("project-remove", at(enabled, stars), seen);
  assert.equal(await removed([], []), "done");
  assert.equal(await removed([app], [project.id]), "nothing");
  assert.equal(await removed([app], []), undefined);
});

test("A clone counts once Ducky knows where it is", async () => {
  const computer = id(7);
  const at = (checkouts: object[]) =>
    ducky({
      projects: { ...ducky().projects, checkoutsOf: () => checkouts },
    });
  const seen = lookFor({ sourceId: app, computer });
  assert.equal(await look("project-clone", at([{ computer }]), seen), "done");
  assert.equal(await look("project-clone", at([]), seen), undefined);
});

test("A bot is there, or not, or has the fields of the change", async () => {
  const at = (name: string, more: object = {}) =>
    look(name, ducky(), lookFor({ bot: id(12), ...more }));
  assert.equal(await at("bot-add"), "done");
  assert.equal(await at("bot-delete"), "nothing");
  const gone = lookFor({ bot: id(99) });
  assert.equal(await look("bot-add", ducky(), gone), "nothing");
  assert.equal(await look("bot-delete", ducky(), gone), "done");
  const of = { sourceId: app, bot: id(12), keys: ["name"] };
  for (const name of ["bot-change", "bot-rename"]) {
    const changed = (before: string, after: string) =>
      look(name, ducky(), seenOf(of, [before], [after]));
    assert.equal(await changed("Owl", "Cat"), "done");
    assert.equal(await changed("Cat", "Owl"), "nothing");
    assert.equal(await changed("Owl", "Fox"), undefined);
  }
});

test("A team is there, or not", async () => {
  const at = (name: string, team: string) =>
    look(name, invented({ places: two() }), lookFor({ team }));
  assert.equal(await at("team-add", work), "done");
  assert.equal(await at("team-add", "team-other"), "nothing");
  assert.equal(await at("team-remove", work), "nothing");
  assert.equal(await at("team-remove", "team-other"), "done");
});

test("A project follows as before, or as after, whatever the IDs of its new bots", async () => {
  const [before, after] = [first(), followed()];
  const seen = (...places: Places[]) => {
    const [was, is] = places.map((one) => [placeMark(one, app)]);
    return seenOf({ places: [app] }, was, is);
  };
  const names = ["copy", "follow", "leave", "update"];
  for (const word of [...names, "take", "own", "skip", "more"]) {
    const at = (places: Places) =>
      look("team-" + word, invented({ places }), seen(before, after));
    // Each time, a follower gets new bots with other IDs.
    assert.equal(await at(followed()), "done", word);
    assert.equal(await at(first()), "nothing", word);
    assert.equal(await at(starting(work, [app], two())), undefined, word);
  }
});

test("A bug test is there, and its change is dropped, or not", async () => {
  const at = (name: string, kept?: object) =>
    look(
      name,
      ducky({ bugTests: { get: () => kept } }),
      lookFor({ test: id(50) }),
    );
  assert.equal(await at("bug-test-start", {}), "done");
  assert.equal(await at("bug-test-start"), "nothing");
  assert.equal(await at("bug-test-drop", { dropped: true }), "done");
  assert.equal(await at("bug-test-drop", {}), "nothing");
});
