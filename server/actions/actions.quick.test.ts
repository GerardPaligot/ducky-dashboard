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

// Those that only read change nothing, such as the one of the prompts.
const posts = routes.filter((r) => r.method === "POST" && !r.reads);

// Another device uses these for itself, so the owner has no command for them.
const isElsewhere = ({ access }: Route) =>
  access?.only === "device" || access?.only === "newcomer";

// Only a click confirms a text from outside.
const ofPage = ["/api/outside"];

// What the command uses without an action.
const ofCommand = [
  ...["/api/actions", "/api/confirmations/propose"],
  ...["/api/confirmations/confirm", "/api/events", "/api/relay/link"],
];

test("Each action has a route of the page and a command", () => {
  const names = actions.map((a) => a.name);
  assert.equal(new Set(names).size, names.length);
  for (const { asks, command, happened, name, needsCode, path } of actions) {
    assert.equal(typeof needsCode, "boolean");
    // Without it, nobody ever knows how it ended after a lost answer.
    assert.ok(!(needsCode || asks) || happened, name);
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
  const own = posts
    .filter((r) => isForOwner(r) && !isElsewhere(r))
    .map((r) => r.path);
  const used = new Set(actions.flatMap((a) => a.path));
  const known = [...ofPage, ...ofCommand];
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
