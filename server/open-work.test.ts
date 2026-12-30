import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type OpenWork } from "../shared/schema/garden.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { cleanup, gardener, type Gardener } from "./garden.fixture.ts";
import { readOpenWork } from "./open-work.ts";
import { automatic } from "./workflows.fixture.ts";

const pull = (number: number, branch: string): PR => ({
  ...{ number, title: "A private title", branch, baseRefName: "main" },
  url: "https://github.com/example/app/pull/" + number,
  ...{ isCrossRepository: false, review: "unknown", draft: false },
});

const workOf = async (g: Gardener): Promise<OpenWork> => {
  // The snapshot is shared for a moment.
  g.pass(5);
  await g.read();
  const { body, status } = await g.get("garden?project=" + g.projectId);
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};

test("The open work is each pull request, and each worktree without one", async (t) => {
  const g = await gardener(t);
  g.state.openPulls = [pull(9, "sun"), pull(12, "soil")];
  g.services.readChangedFiles = async (_, number) =>
    number === 9
      ? [{ path: "src/sun.ts", status: "changed", lines: 1 }]
      : [
          {
            ...{ path: "src/soil.ts", previous: "src/earth.ts" },
            ...{ status: "renamed", lines: 1 },
          },
        ];
  const request = await g.launch();
  const tree = join(g.trees, request.requestId);
  writeFileSync(join(tree, "new-pot.ts"), "pot\n");
  const { unread, work } = await workOf(g);
  assert.equal(unread, 0);
  const files = Object.fromEntries(work.map((w) => [w.branch, w.files]));
  assert.deepEqual(files, {
    soil: ["src/soil.ts", "src/earth.ts"],
    sun: ["src/sun.ts"],
    [g.branchOf(request)]: ["new-pot.ts"],
  });
  assert.equal(work.find((w) => w.branch === "sun")!.pull, 9);
  assert.doesNotMatch(JSON.stringify(work), /private/);
  // The Gardener reads the same.
  await g.look();
  assert.deepEqual((await g.askGardener()).body.openWork.unread, 0);
});

test("An accepted cleanup is open work before its pull request, until the owner takes it back", async (t) => {
  const g = await gardener(t, automatic);
  const [{ id }] = await g.found([cleanup("Water once")]);
  const request = await g.accepting(id);
  assert.equal((await g.post("launch", request)).status, 200);
  const tree = join(g.trees, request.requestId);
  writeFileSync(join(tree, "new-pot.ts"), "pot\n");
  assert.deepEqual(await workOf(g), {
    work: [{ branch: g.branchOf(request), files: ["new-pot.ts"] }],
    unread: 0,
  });
  // So is a repair of the default branch, and only in its own project and with its worktree.
  const data = await g.read();
  const project = data.projects!.find((p) => p.id === g.projectId)!;
  const read = (more: object, id = project.id) =>
    readOpenWork(g.services, { ...project, id }, { ...data, ...more });
  const repairs = data.assignments!.map((a) => ({
    ...{ ...a, lessons: undefined, repair: a.lessons && "a".repeat(40) },
  }));
  assert.equal((await read({ assignments: repairs })).work.length, 1);
  assert.deepEqual((await read({}, crypto.randomUUID())).work, []);
  const agents = data.agents.map((a) => ({ ...a, checkout: undefined }));
  assert.deepEqual(await read({ agents }), { work: [], unread: 0 });
  g.end(g.agent(request.requestId), { status: "failed" });
  g.pass(5);
  await g.observe();
  const back = await g.sendGarden({ type: "reopen", id });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual(await workOf(g), { work: [], unread: 0 });
});

test("What Ducky cannot read counts, and work that is over does not", async (t) => {
  const g = await gardener(t);
  g.state.openPulls = [pull(9, "sun")];
  g.services.readChangedFiles = async () => {
    throw Error("private");
  };
  const request = await g.launch();
  const tree = join(g.trees, request.requestId);
  writeFileSync(join(tree, "new-pot.ts"), "pot\n");
  const { untracked } = g.services.git;
  g.services.git.untracked = async () => {
    throw Error("private");
  };
  assert.deepEqual(await workOf(g), { work: [], unread: 2 });
  g.services.git.untracked = untracked;
  g.state.githubDown = true;
  assert.equal((await workOf(g)).unread, 1);
  g.state.githubDown = false;
  g.state.openPulls = [];
  assert.equal((await workOf(g)).work.length, 1);
  g.end(g.agent(request.requestId), { unread: false });
  const { agents } = await g.read();
  const { id, updatedAt } = agents.find((a) => a.checkout === tree)!;
  const marked = await g.post("finished", {
    ...{ agentId: id, updatedAt, finished: true },
  });
  assert.equal(marked.status, 200, JSON.stringify(marked.body));
  assert.deepEqual(await workOf(g), { work: [], unread: 0 });
});

test("Work with a pull request is there once, and the oldest of many are not read", async (t) => {
  const g = await gardener(t);
  const request = await g.launch();
  const tree = join(g.trees, request.requestId);
  writeFileSync(join(tree, "new-pot.ts"), "pot\n");
  g.services.readChangedFiles = async () => [
    { path: "src/sun.ts", status: "changed", lines: 1 },
  ];
  g.state.openPulls = Array.from({ length: 22 }, (_, i) =>
    pull(i + 1, i === 21 ? g.branchOf(request) : "branch-" + i),
  );
  const { unread, work } = await workOf(g);
  assert.equal(unread, 2);
  assert.deepEqual(
    work.map((w) => w.pull).sort((a, b) => a! - b!),
    Array.from({ length: 20 }, (_, i) => i + 3),
  );
  // Its pull request was merged, so nothing of it is open.
  g.state.openPulls = [];
  assert.equal((await workOf(g)).work.length, 1);
  const data = await g.read();
  const agents = data.agents.map((a) => ({
    ...a,
    branchPRs: ["https://github.com/example/app/pull/22"],
  }));
  const project = data.projects!.find((p) => p.id === g.projectId)!;
  const merged = await readOpenWork(g.services, project, { ...data, agents });
  assert.deepEqual(merged.work, []);
});
