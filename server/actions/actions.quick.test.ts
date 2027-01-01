import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { commands } from "../../command/commands.ts";
import { isForOwner } from "../access.ts";
import { type Context } from "../context.ts";
import { type Route } from "../route.ts";
import * as features from "../routes/index.ts";
import { actions } from "./index.ts";

// A route only takes its tools from it, so nothing opens.
const nothing: unknown = new Proxy(() => nothing, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => "" : nothing),
});

const routes: Route[] = Object.values(features).flatMap((open) =>
  open(nothing as Context),
);

const posts = routes.filter((r) => r.method === "POST");

// The setup of Ducky, which has no command yet. See #320.
const ofSetup = [
  ...["/api/accounts", "/api/bots", "/api/team", "/api/projects"],
  ...["/api/projects/remove", "/api/projects/services", "/api/task-places"],
  ...["/api/task-commands", "/api/task-commands/try", "/api/stand-ins"],
  ...["/api/computers", "/api/computers/check", "/api/computers/clone"],
  ...["/api/computers/runs-on", "/api/tools", "/api/harness", "/api/limits"],
  ...["/api/notifications", "/api/devices/key", "/api/devices/remove"],
  ...["/api/pair", "/api/relay", "/api/relay/remove", "/api/update"],
  ...["/api/update/repository", "/api/bug-tests"],
];

// What opens something on the Mac, and the text from outside that only a click confirms.
const ofPage = ["/api/outside", "/api/workflows/folder"];

// What the command uses without an action.
const ofCommand = [
  ...["/api/actions", "/api/confirmations/propose"],
  ...["/api/confirmations/confirm", "/api/events", "/api/relay/link"],
];

// Decisions, marks and the end of the work.
const later = [
  ...["/api/chats", "/api/compass", "/api/completions", "/api/finished"],
  ...["/api/garden", "/api/goals", "/api/health/rerun", "/api/lessons"],
  ...["/api/lessons/team", "/api/merge", "/api/own-bots"],
  ...["/api/projects/pause", "/api/quiet", "/api/refusals/seen"],
  ...["/api/results", "/api/roadmaps", "/api/show-again", "/api/stars"],
  ...["/api/task-ends", "/api/worktrees/dismiss", "/api/worktrees/keep"],
  ...["/api/worktrees/remove", "/api/written/done"],
];

test("Each action has a route of the page and a command", () => {
  const names = actions.map((a) => a.name);
  assert.equal(new Set(names).size, names.length);
  for (const { command, name, needsCode, path } of actions) {
    assert.equal(typeof needsCode, "boolean");
    for (const one of [path].flat())
      assert.ok(
        posts.some((r) => r.path === one && isForOwner(r)),
        `${name} ${one}`,
      );
    const found = commands.find((c) => c.name === command);
    assert.equal(found?.kind, "owner", name);
  }
});

test("Each change of the owner has an action, or a reason to have none", () => {
  const own = posts.filter(isForOwner).map((r) => r.path);
  const used = new Set(actions.flatMap((a) => a.path));
  const known = [...ofSetup, ...ofPage, ...ofCommand, ...later];
  assert.deepEqual(
    own.filter((path) => !used.has(path) && !known.includes(path)),
    [],
  );
  // A list with what no longer exists, or what has an action now, says something wrong.
  assert.deepEqual(
    known.filter((path) => used.has(path) || !own.includes(path)),
    [],
  );
});
