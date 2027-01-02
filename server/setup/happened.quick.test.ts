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
import { markOf } from "../actions/setup-lists.ts";
import { testActions } from "../actions/setup-tests.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { lookFor, seenOf } from "./again.ts";
import { placeMark } from "./outcome.ts";
import { invented } from "./setup.fixture.ts";

const ofTests = testActions.map((a) => a.name);

const setup = ({ command, name }: { command: string; name: string }) =>
  [
    ...["set", "project", "bot", "team", "computer", "device"],
    ...["account", "list", "setup", "update"],
  ].includes(command) || ofTests.includes(name);

// Those that never ask for a code. Nothing looks for their lost answer.
const never = [
  "team-rename",
  ...["computer-off", "computer-rename", "computer-check", "computer-try"],
  ...["bug-test-mark", "bug-test-bug"],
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
    takenAt: "2026-01-02T00:00:00.000Z",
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

test("A question about the bots is answered, or not", async () => {
  const at = (name: string, bots: object, seen: unknown) =>
    look(name, ducky({ bots }), lookFor(seen));
  const asked = { question: "alike", ids: [id(12)] };
  const list = (alike?: true) => ({ list: () => [{ id: id(12), alike }] });
  assert.equal(await at("bot-keep", list(true), asked), "nothing");
  assert.equal(await at("bot-keep", list(), asked), "done");
  const names = (kept: string[]) => ({ keptNames: () => kept });
  const place = { place: app };
  assert.equal(await at("bot-keep-names", names([]), place), "nothing");
  assert.equal(await at("bot-keep-names", names([app]), place), "done");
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
  const state = (kind: string) => ({ state: { kind } });
  assert.equal(await at("bug-test-stop", state("running")), "nothing");
  assert.equal(await at("bug-test-stop", state("stopped")), "done");
});

test("A computer is there as the owner chose it", async () => {
  const at = (name: string, saved: object[], seen: Record<string, string>) =>
    look(
      name,
      ducky({ services: { computers: { saved: () => saved } } }),
      seen,
    );
  const tower = {
    ...{ id: "computer-1", name: "Tower", ssh: "tower", on: false },
    paseo: true,
  };
  const kept = (on: boolean) => ({
    ...{ name: "Tower", ssh: "tower", paseo: true, on },
  });
  const added = seenOf({ name: "tower" }, undefined, kept(false));
  assert.equal(await at("computer-add", [tower], added), "done");
  assert.equal(await at("computer-add", [], added), "nothing");
  for (const name of ["computer-on", "computer-tools"]) {
    const on = seenOf({ id: tower.id }, kept(false), kept(true));
    assert.equal(await at(name, [{ ...tower, on: true }], on), "done");
    assert.equal(await at(name, [tower], on), "nothing");
    assert.equal(await at(name, [], on), undefined);
  }
  const paired = (pairings: object[]) =>
    ducky({ services: { relay: { look: () => ({ pairings }) } } });
  const gone = lookFor({ id: "one" });
  assert.equal(await look("computer-unpair", paired([]), gone), "done");
  const still = paired([{ id: "one" }]);
  assert.equal(await look("computer-unpair", still, gone), "nothing");
});

test("A device is there, or has the notifications of the change", async () => {
  const choices = { agents: true, prs: true, titles: false, remind: true };
  const devices = {
    list: () => [{ id: id(60) }],
    subscriptions: () => [{ deviceId: id(60), choices }],
  };
  const at = (name: string, seen: Record<string, string>) =>
    look(name, ducky({ devices }), seen);
  assert.equal(await at("device-pair", {}), "nothing");
  assert.equal(await at("device-remove", lookFor({ id: id(60) })), "nothing");
  assert.equal(await at("device-remove", lookFor({ id: id(61) })), "done");
  const before = { ...choices, titles: true };
  const changed = seenOf({ id: id(60) }, before, choices);
  assert.equal(await at("device-notifications", changed), "done");
  const other = seenOf({ id: id(60) }, before, null);
  assert.equal(await at("device-notifications", other), undefined);
});

test("An account is the one of the change, or the one before", async () => {
  const ref = { orchestrator: "paseo", provider: "codex" };
  const of = { ...ref, sourceId: app };
  const projects = { ...ducky().projects, preferredAccount: () => "work" };
  const first = (before?: string, after?: string) =>
    look("account-default", ducky({ projects }), seenOf(of, before, after));
  assert.equal(await first(undefined, "work"), "done");
  assert.equal(await first("work", undefined), "nothing");
  const key = { ...ref, account: "home", computer: "computer-1a2b3c4d" };
  const standIns = { get: () => undefined };
  const allowed = (before?: string, after?: string) =>
    look("account-allow", ducky({ standIns }), seenOf(key, before, after));
  assert.equal(await allowed("work", undefined), "done");
  assert.equal(await allowed(undefined, "work"), "nothing");
});

test("A list is confirmed since the code, or has the commands before", async () => {
  const list = { name: "Chores", list: "cat chores", writers: "me" };
  const row = (confirmedAt?: string) => ({
    ...{ ...list, id: id(70), revision: 1, confirmedAt },
  });
  const at = (name: string, rows: object[], seen: Record<string, string>) =>
    look(
      name,
      ducky({ taskCommands: { all: () => rows, get: () => rows[0] } }),
      seen,
    );
  const digest = markOf({ ...list, writers: "me" });
  const added = (confirmedAt: string) =>
    at("list-add", [row(confirmedAt)], lookFor({ digest }));
  assert.equal(await added("2026-01-03T00:00:00.000Z"), "done");
  // The same list from before is not the new one.
  assert.equal(await added("2026-01-01T00:00:00.000Z"), "nothing");
  const kept = { ...list, done: undefined, isConfirmed: true };
  const changed = seenOf({ id: id(70) }, { ...kept, name: "Old" }, kept);
  assert.equal(await at("list-change", [row("2026")], changed), "done");
  assert.equal(await at("list-change", [row()], changed), undefined);
  assert.equal(await at("list-try", [row()], {}), undefined);
});

test("An update counts from the code on, also when it fails later", async () => {
  const commit = "b".repeat(40);
  const at = (live: string, run?: object) =>
    look(
      "update-install",
      ducky({
        services: {
          updates: { lastRun: () => run, status: async () => ({ live }) },
        },
      }),
      lookFor({ commit }),
    );
  const old = { commit: "a".repeat(40) } as never;
  const began = { commit, at: "2026-01-03T00:00:00.000Z", step: "check" };
  assert.equal(await at(old, began), "done");
  const failed = { ...began, step: "failed" };
  assert.equal(await at(old, { ...failed, during: "check" }), "done");
  assert.equal(await at(old, { ...failed, during: "start" }), "nothing");
  const before = { ...began, at: "2026-01-01T00:00:00.000Z" };
  assert.equal(await at(old, before), "nothing");
  assert.equal(await at(old), "nothing");
  assert.equal(await at({ commit } as never), "done");
});

test("A setup file was applied when its row is there", async () => {
  const seen = lookFor({ id: id(50) });
  const at = (has: boolean) =>
    look("setup-apply", ducky({ setups: { has: () => has } }), seen);
  assert.equal(await at(true), "done");
  assert.equal(await at(false), "nothing");
});
