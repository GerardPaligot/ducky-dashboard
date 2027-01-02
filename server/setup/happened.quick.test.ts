import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, first, id } from "../../shared/follow.fixture.ts";
import { type Context } from "../context.ts";
import { actions } from "../actions/index.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { lookFor, seenOf } from "./again.ts";
import { invented } from "./setup.fixture.ts";

const setup = (command: string) => ["set", "project"].includes(command);

// Those that never ask for a code. Nothing looks for their lost answer.
const never: string[] = [];

test("Each new action that can have a code says later if it happened", () => {
  for (const { command, happened, name, needsCode } of actions)
    if (setup(command))
      assert.equal(!!happened, !never.includes(name), `${name} ${needsCode}`);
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
