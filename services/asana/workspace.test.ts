import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../server/sources/gate.ts";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";
import { withServices } from "../../shared/services.ts";
import { openWorkspace } from "./workspace.ts";

const one = { gid: "1", name: "One" };
const two = { gid: "2", name: "Two" };

type Lists = Record<string, string | Error>;

const gone = Object.assign(Error("private"), {
  stderr: "Asana API returned HTTP 404",
});

// An account with these workspaces, and projects with these lists. `lists` says the
// workspace of each one, or why it is not known.
function world({
  given = "",
  workspaces = [one, two],
  lists = {} as Lists,
  paused = [] as string[],
  saved = undefined as string | undefined,
} = {}) {
  const state = { asked: [] as string[], saved, lists };
  const gate = createGate();
  const follow = (keys: string[]) =>
    gate.follow(
      keys.map((key) => {
        const [kind, id] = key.split(":");
        const project = withServices({
          ...{ id: key, name: "App", repository: "example/app" },
          ...{ sourceId: "/work", workspaceId: key, workspaceName: "Base" },
          tasks: { tracker: "asana", kind, id },
        });
        if (paused.includes(key))
          project.services.tasks.pausedAt = "2026-01-01T00:00:00Z";
        return project;
      }),
    );
  follow(Object.keys(lists));
  const places = openWorkspace({
    gate,
    async read(_, args) {
      state.asked.push(args.slice(0, 4).join(" "));
      if (args[0] === "workspaces") return { data: workspaces };
      const found = state.lists[args[2].slice(2) + ":" + args[3]];
      if (typeof found !== "string") throw found;
      return { data: { gid: args[3], workspace: { gid: found } } };
    },
    workspace: {
      get: () => state.saved,
      save: (id) => (state.saved = id),
    },
  });
  if (given) process.env.DUCKY_ASANA_WORKSPACE = given;
  else delete process.env.DUCKY_ASANA_WORKSPACE;
  return { ...places, follow, state };
}

const unknown = { status: 409, message: /cannot tell which Asana workspace/ };

test("The variable wins over the settings, and is not saved", async (t: TestContext) => {
  t.after(() => delete process.env.DUCKY_ASANA_WORKSPACE);
  const w = world({ given: "3", saved: "1" });
  assert.equal(await w.find(), "3");
  assert.deepEqual(await w.list(), { places: [], fixed: true });
  await assert.rejects(w.choose("2"), { status: 409 });
  assert.deepEqual([w.state.asked, w.state.saved], [[], "1"]);
  await assert.rejects(world({ given: "My workspace" }).find());
});

test("One workspace needs no choice, and is not saved", async () => {
  const w = world({ workspaces: [one], lists: { "project:7": "1" } });
  assert.equal(await w.find(), "1");
  assert.equal(w.state.saved, undefined);
  assert.deepEqual(w.state.asked, ["workspaces list --opt-fields name"]);
});

test("The lists in Ducky say the workspace, which is then saved", async () => {
  const w = world({ lists: { "project:7": "2", "task:8": "2" } });
  assert.equal(await w.find(), "2");
  assert.equal(w.state.saved, "2");
  assert.deepEqual(w.state.asked.slice(1), [
    "projects get --project 7",
    "tasks get --task 8",
  ]);
  w.state.asked = [];
  assert.equal(await w.find(), "2");
  assert.deepEqual(w.state.asked, []);
  assert.deepEqual(await w.list(), {
    places: [
      { id: "1", name: "One" },
      { id: "2", name: "Two" },
    ],
    chosen: "2",
    fixed: true,
  });
});

test("Without a list that tells, the owner chooses", async () => {
  for (const lists of [
    {},
    { "project:7": gone },
    // Two workspaces, or one that the account does not have.
    { "project:7": "1", "project:8": "2" },
    { "project:7": "3" },
  ] as Lists[]) {
    const w = world({ lists });
    await assert.rejects(w.find(), unknown);
    const { chosen, fixed, places } = await w.list();
    assert.deepEqual([chosen, fixed, places.length], [undefined, false, 2]);
    await assert.rejects(w.choose("3"), { status: 400 });
    assert.equal(w.state.saved, undefined);
    await w.choose("2");
    assert.equal(await w.find(), "2");
  }
});

test("A list that is gone does not hide what the others say", async () => {
  const w = world({ lists: { "project:7": gone, "project:8": "1" } });
  assert.equal(await w.find(), "1");
});

test("A list that does not answer is a failure, and nothing is saved", async () => {
  const w = world({ lists: { "project:7": "1", "project:8": Error("slow") } });
  for (const ask of [w.find, w.list, () => w.choose("1")])
    await assert.rejects(ask(), { message: "slow" });
  assert.equal(w.state.saved, undefined);
  w.state.lists["project:8"] = "1";
  assert.equal(await w.find(), "1");
});

test("A paused list is asked only when there is no other", async () => {
  const lists = { "project:7": "1", "project:8": "2" };
  const some = world({ lists, paused: ["project:7"] });
  assert.equal(await some.find(), "2");
  assert.ok(!some.state.asked.some((asked) => asked.endsWith(" 7")));
  const every = world({ lists: { "project:7": "1" }, paused: ["project:7"] });
  assert.equal(await every.find(), "1");
});

test("The choice can change until a project uses it", async () => {
  const w = world({ saved: "1" });
  assert.equal((await w.list()).fixed, false);
  await w.choose("2");
  w.follow(["project:7"]);
  await assert.rejects(w.choose("1"), {
    status: 409,
    message: /while a project uses it/,
  });
  assert.equal(await w.find(), "2");
});

test("A saved workspace that the account lost is replaced", async () => {
  // Nothing tells which one, so the owner chooses, also when a list is still in Ducky.
  const w = world({ saved: "9", lists: { "project:7": "9" } });
  const { chosen, fixed } = await w.list();
  assert.deepEqual([chosen, fixed], [undefined, false]);
  await w.choose("2");
  assert.equal(await w.find(), "2");
  // A list tells it, or there is only one.
  const known = world({ saved: "9", lists: { "project:7": "2" } });
  assert.equal((await known.list()).chosen, "2");
  assert.equal(await known.find(), "2");
  const single = world({ saved: "9", workspaces: [one] });
  assert.equal((await single.list()).chosen, "1");
  assert.equal(await single.find(), "1");
});

test("The form and its search ask for the workspaces once", async () => {
  const w = world({ workspaces: [one] });
  await w.list();
  await w.find();
  await w.list();
  assert.equal(w.state.asked.length, 1);
});

test("The search follows a workspace that replaced a lost one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const searched: string[] = [];
  let data = [one];
  const sources = sourcesOf(async (_, args) => {
    if (args[0] === "workspaces") return { data };
    searched.push(args[args.indexOf("--workspace") + 1]);
    return { data: [] };
  });
  await sources.readPlaces("asana");
  t.mock.timers.tick(200_000);
  await sources.searchTasks("asana", "App");
  t.mock.timers.tick(200_000);
  data = [two];
  await sources.readPlaces("asana");
  await sources.searchTasks("asana", "App");
  assert.deepEqual(searched, ["1", "2"]);
});

test("A choice counts for the next search", async () => {
  const searched: string[] = [];
  const sources = sourcesOf(async (_, args) => {
    if (args[0] === "workspaces") return { data: [one, two] };
    searched.push(args[args.indexOf("--workspace") + 1]);
    return { data: [] };
  });
  await assert.rejects(sources.searchTasks("asana", "App"), unknown);
  for (const id of ["1", "2"]) {
    await sources.choosePlace("asana", id);
    await sources.searchTasks("asana", "App");
  }
  assert.deepEqual(searched, ["1", "2"]);
});
