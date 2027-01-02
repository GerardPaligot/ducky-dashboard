import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext } from "./context.ts";
import { fakeServices } from "./services.fixture.ts";
import * as routes from "./routes/index.ts";
import { touchOf, type Records } from "./touched.ts";

// What each change makes wrong. "named" is the project that the request names, and a
// request that names none reads everything.
const expected: Record<string, "ducky" | "everything" | "named" | "nothing"> =
  {};
const ducky = [
  ...["/api/bots", "/api/stars", "/api/limits", "/api/quiet"],
  ...["/api/show-again", "/api/notifications", "/api/devices/remove"],
  "/api/devices/notifications",
  ...[
    "/api/harness",
    "/api/pair",
    "/api/worktrees/dismiss",
    "/api/results",
    "/api/outside",
    "/api/own-bots",
    "/api/tools",
    "/api/stand-ins",
    "/api/events",
    "/api/lessons/team",
    "/api/refusals/seen",
  ],
  ...["/api/relay", "/api/relay/link", "/api/relay/remove"],
  "/api/task-commands/try",
  // Each action says itself what it touches.
  ...["/api/actions", "/api/confirmations/confirm"],
  "/api/confirmations/propose",
];
const whole = [
  ...["/api/projects", "/api/projects/pause", "/api/projects/remove"],
  ...["/api/projects/services", "/api/task-places"],
  "/api/task-commands",
  ...["/api/computers", "/api/computers/check", "/api/computers/clone"],
  "/api/computers/runs-on",
  "/api/setup/apply",
];
const named = [
  ...["/api/accounts", "/api/action", "/api/bug-tests", "/api/chats"],
  ...["/api/compass", "/api/completions", "/api/designs", "/api/devices/key"],
  ...[
    "/api/finished",
    "/api/garden",
    "/api/goals",
    "/api/health/rerun",
    "/api/launch",
    "/api/lessons",
  ],
  ...["/api/merge", "/api/plans", "/api/publish", "/api/roadmaps"],
  "/api/splits",
  ...[
    "/api/talks",
    "/api/task-ends",
    "/api/team",
    "/api/update",
    "/api/update/repository",
  ],
  ...["/api/workflows", "/api/workflows/folder", "/api/worktrees/keep"],
  ...["/api/worktrees/remove", "/api/written", "/api/written/done"],
];
// Those of a bot, which name their project by its key.
const bots = [
  ...["/api/blocked", "/api/check", "/api/comparison", "/api/compass/agent"],
  ...[
    "/api/design-check",
    "/api/end",
    "/api/fixes",
    "/api/garden/agent",
    "/api/own-bots/agent",
    "/api/branch",
  ],
  ...["/api/judge", "/api/lead", "/api/split"],
  ...["/api/lesson", "/api/review", "/api/review-choice", "/api/talk"],
];
for (const path of ducky) expected[path] = "ducky";
for (const path of whole) expected[path] = "everything";
for (const path of [...named, ...bots]) expected[path] = "named";
expected["/api/prompts"] = "nothing";

test("Every change says what it touches", (t) => {
  const context = createContext(fakeServices);
  t.after(() => context.close());
  const found = Object.values(routes)
    .flatMap((of) => of(context))
    .filter((route) => route.method === "POST");
  assert.deepEqual(
    Object.fromEntries(
      found.map(({ path, reads, touches }) => [
        path,
        reads ? "nothing" : (touches ?? "named"),
      ]),
    ),
    expected,
  );
});

const projects = [
  { id: "a", sourceId: "one", repository: "example/a", name: "A" },
  { id: "b", sourceId: "one", repository: "example/other", name: "B" },
  { id: "c", sourceId: "two", repository: "Example/A", name: "C" },
  { id: "d", sourceId: "three", repository: "example/d", name: "D" },
];
const records: Records = {
  projects: () => projects,
  projectOf: (id) => (id === "run" ? "d" : undefined),
};
const ids = (call: Parameters<typeof touchOf>[1], path = "/api/action") => {
  const touch = touchOf({ path }, call, records);
  return touch.kind === "projects" ? touch.ids : touch.kind;
};

test("A request touches the project that it names, and those that share its work", () => {
  const all = ["a", "b", "c"];
  assert.deepEqual(ids({ value: { projectId: "a" } }), all);
  assert.deepEqual(ids({ value: { projectId: "d" } }), ["d"]);
  assert.deepEqual(ids({ params: { id: "d" } }, "/api/projects/:id/worktree"), [
    "d",
  ]);
  assert.deepEqual(ids({ lead: { chatId: "x", projectId: "d" } }), ["d"]);
  assert.deepEqual(ids({ review: { runId: "run", requestId: "x" } }), ["d"]);
  assert.deepEqual(ids({ value: { id: "run" } }), ["d"]);
  assert.deepEqual(ids({ garden: "run" }), ["d"]);
  assert.deepEqual(ids({ name: "run" }), ["d"]);
  assert.deepEqual(
    ids({ value: { url: "https://github.com/example/d/pull/1" } }),
    ["d"],
  );
  for (const value of [{}, { id: "gone" }, { projectId: "gone" }, undefined])
    assert.equal(ids({ value }), "everything");
});
