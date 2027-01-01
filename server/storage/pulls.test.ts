import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { checkout } from "../fixture.ts";
import { fakeServices, usualTools } from "../services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { type PR } from "../../shared/schema/pulls.ts";
import { createDucky } from "../server.ts";

const url = "https://github.com/Example/Android/pull/7";
const updatedAt = "2026-01-01T00:00:00Z";
const task = { id: "example/android#1", title: "Task", url: "" };

// One project of GitHub Issues with one pull request. `overview` and `project`
// are what GitHub answers for the two lists, which have their own caches.
async function world(t: TestContext) {
  const dbPath = join(folder("pulls"), "db");
  const pr = (): PR => ({
    ...{ number: 7, title: "Restore tabs", branch: "tabs", url, updatedAt },
    review: "pending",
    mine: true,
  });
  const github = { overview: pr(), project: pr() };
  async function start() {
    const { local } = createDucky({
      ...fakeServices,
      dbPath,
      orchestrators: [
        {
          id: "paseo",
          glance: async () => [],
          inventory: async () => ({
            projects: [
              { root: checkout, name: "App", handle: "app", git: true },
            ],
            workspaces: [
              { path: checkout, root: checkout, name: "Main", handle: "main" },
            ],
            // Its pull request is then at work, and the snapshot reads it alone.
            agents: [
              {
                ...{
                  id: "one",
                  title: "PR #7",
                  parsableTitle: "PR #7",
                  provider: "codex",
                },
                ...{ updatedAt, status: "idle", reusable: false },
                ...{ path: checkout, cwd: checkout },
              },
            ],
            busy: [],
          }),
          tools: usualTools,
          accounts: async () => [],
          models: async () => [],
          worktrees: async () => [],
          removeWorktree: () => Promise.reject(),
          createWorkspace: () => Promise.reject(),
          launch: () => Promise.reject(),
          launchIn: () => Promise.reject(),
          send: () => Promise.reject(),
          rename: () => Promise.reject(),
          answer: () => Promise.reject(Error()),
          completed: () => Promise.reject(Error()),
        },
      ],
      readOpenPR: async () => undefined,
      readAssignedPR: async () => github.overview,
      readBranchPRs: async () => [],
      readTaskDetail: async () => task,
      readTaskPRs: async () => ({ prs: [github.project], partial: false }),
      checkTasks: async () => ({}),
      searchTasks: async () => [],
      readProjectSources: async () => ({
        tasks: [task],
        prs: [github.project],
        errors: {},
      }),
      readSources: async () => ({
        tasks: [],
        prs: [github.overview],
        errors: {},
      }),
    });
    t.after(() => local.close());
    local.listen(0, "127.0.0.1");
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const base = "http://127.0.0.1:" + address.port;
    const get = async (path: string) =>
      (await fetch(base + "/api/" + path)).json();
    const { csrf } = await get("snapshot");
    const post = async (path: string, body: unknown, token = csrf) => {
      const reply = await fetch(base + "/api/" + path, {
        method: "POST",
        headers: {
          origin: base,
          "content-type": "application/json",
          "x-ducky-token": token,
        },
        body: JSON.stringify(body),
      });
      return { status: reply.status, body: await reply.json() };
    };
    return {
      get,
      post,
      hide: (body: unknown = { url, updatedAt }, token = csrf) =>
        post("quiet", body, token),
      stop: () => new Promise((resolve) => local.close(resolve)),
    };
  }
  let ducky = await start();
  const linked = await ducky.post("projects", {
    sourceId: checkout,
    workspaceId: checkout,
    tasks: { tracker: "github" },
  });
  assert.equal(linked.status, 200);
  const project = "projects/" + linked.body.project.id;
  const paths = [
    "snapshot",
    project,
    project + "/tasks/" + encodeURIComponent(task.id),
  ];
  return {
    github,
    hide: (...args: Parameters<typeof ducky.hide>) => ducky.hide(...args),
    // The same field in the overview, the project and the task.
    async everywhere(field: "conflicts" | "conflictsUnsure" | "quietHidden") {
      const values = [];
      for (const path of paths)
        values.push((await ducky.get(path)).prs[0][field]);
      return values;
    },
    async restart() {
      await ducky.stop();
      ducky = await start();
    },
  };
}

test("The last known answer about conflicts stays while GitHub has none", async (t) => {
  const { github, everywhere, restart } = await world(t);
  assert.deepEqual(await everywhere("conflicts"), [
    undefined,
    undefined,
    undefined,
  ]);
  github.overview.conflicts = true;
  assert.deepEqual(await everywhere("conflicts"), [true, true, true]);
  delete github.overview.conflicts;
  assert.deepEqual(await everywhere("conflicts"), [true, true, true]);
  await restart();
  assert.deepEqual(await everywhere("conflicts"), [true, true, true]);
  github.overview.conflicts = false;
  assert.deepEqual(await everywhere("conflicts"), [false, false, false]);
  delete github.overview.conflicts;
  assert.deepEqual(await everywhere("conflicts"), [false, false, false]);
});

test("An older project list does not replace the answer of the overview", async (t) => {
  const { github, everywhere } = await world(t);
  github.overview.conflicts = false;
  await everywhere("conflicts");
  github.project.conflicts = true;
  await everywhere("conflicts");
  delete github.overview.conflicts;
  assert.equal((await everywhere("conflicts"))[0], false);
});

test("Ducky says when an answer about conflicts is only the last known one", async (t) => {
  const { github, everywhere } = await world(t);
  const none = [undefined, undefined, undefined];
  assert.deepEqual(await everywhere("conflictsUnsure"), none);
  github.overview.conflicts = github.project.conflicts = true;
  assert.deepEqual(await everywhere("conflictsUnsure"), none);
  delete github.overview.conflicts;
  delete github.project.conflicts;
  assert.deepEqual(await everywhere("conflictsUnsure"), [true, true, true]);
});

test("A pull request that only the project lists keeps its last known answer", async (t) => {
  const { github, everywhere } = await world(t);
  // The answers of the project and the task, after an overview.
  const projectOnly = async () => (await everywhere("conflicts")).slice(1);
  github.overview.url = "https://github.com/Example/Android/pull/8";
  assert.deepEqual(await projectOnly(), [undefined, undefined]);
  github.project.conflicts = true;
  assert.deepEqual(await projectOnly(), [true, true]);
  delete github.project.conflicts;
  assert.deepEqual(await projectOnly(), [true, true]);
});

test("Hiding a quiet pull request lasts until it changes", async (t) => {
  const { github, hide, everywhere, restart } = await world(t);
  github.overview.conflicts = true;
  assert.deepEqual(await everywhere("quietHidden"), [false, false, false]);
  for (let i = 0; i < 2; i++) assert.equal((await hide()).status, 200);
  assert.deepEqual(await everywhere("quietHidden"), [true, true, true]);
  await restart();
  assert.deepEqual(await everywhere("quietHidden"), [true, true, true]);
  assert.deepEqual(await everywhere("conflicts"), [true, true, true]);
  for (const pr of Object.values(github)) pr.updatedAt = "2026-02-01T00:00:00Z";
  assert.deepEqual(await everywhere("quietHidden"), [false, false, false]);
});

test("Only a valid request of this page hides a pull request", async (t) => {
  const { hide, everywhere } = await world(t);
  for (const body of [
    {},
    { url },
    { url, updatedAt: "yesterday" },
    { url: "https://example.com/pull/7", updatedAt },
    { url: url + "/files", updatedAt },
    { url, updatedAt, days: 7 },
  ]) {
    const { status, body: answer } = await hide(body);
    assert.equal(status, 400);
    assert.match(answer.error, /Refresh/);
  }
  assert.equal((await hide(undefined, "wrong")).status, 403);
  assert.deepEqual(await everywhere("quietHidden"), [false, false, false]);
});
