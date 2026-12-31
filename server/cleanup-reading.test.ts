import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  isRemoving,
  type Worktree,
  type WorktreeList,
  worktreeRemoval,
  type WorktreeRun,
} from "../shared/schema/worktrees.ts";
import { many } from "./compass.fixture.ts";
import { cleaner, gardener, type Gardener } from "./garden.fixture.ts";
import { makingIn } from "./reading.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

// The reading folder and the worktrees of the looks, on the page Worktrees.

async function looked(t: TestContext) {
  const g = await gardener(t);
  g.merge(1);
  g.decided(many(6));
  // GitHub has what is on its default branch.
  const { readPublished } = g.services;
  g.services.readPublished = async (repository, asked) => ({
    ...(await readPublished(repository, asked)),
    pushed: new Set(
      asked.pushes
        .map((push) => push.head)
        .filter((head) => head === memory.id(g.github)),
    ),
  });
  const last = () => {
    const { requestId } = g.state.started.at(-1)!;
    return g.state.agents.find((a) => a.launchId === requestId)!;
  };
  const started = async (looking: ReturnType<Gardener["look"]>) => {
    const { body, status } = await looking;
    assert.equal(status, 200, JSON.stringify(body));
    return last().path!;
  };
  const rows = async () => {
    // The page Worktrees shares a check that already runs, such as the one after a removal.
    const { body } = await g.get(`projects/${g.projectId}/worktrees`);
    return (body as WorktreeList).worktrees;
  };
  return {
    ...{ g, started, rows },
    row: async (id: string) => (await rows()).find((w) => w.id === id)!,
    async over() {
      await g.askGardener({ cleanups: [] });
      g.end(last().id);
    },
    async remove(row: Worktree) {
      const worktrees = [
        worktreeRemoval.parse(
          Object.fromEntries(
            Object.keys(worktreeRemoval.shape).map((key) => [
              key,
              row[key as keyof Worktree],
            ]),
          ),
        ),
      ];
      await g.post("worktrees/remove", { place: {}, worktrees });
      for (;;) {
        const run = (await g.get("worktrees/run")).body as WorktreeRun;
        if (!isRemoving(run)) return run.results[0];
        await setTimeout(5);
      }
    },
  };
}

test("The reading folder has its own group, and the owner removes it only when nobody works there", async (t) => {
  const { g, over, remove, row, started } = await looked(t);
  const path = await started(g.look());
  const working = await row(path);
  assert.deepEqual(
    [working.title, working.group, working.removable],
    ["Reading folder", "active", false],
  );
  const stayed = await remove({ ...working, group: "reading" });
  assert.equal(stayed.state, "stayed");
  assert.ok(existsSync(path));
  await over();
  const { group, reason, removable, pr, pulls, taskIds, title } =
    await row(path);
  assert.deepEqual(
    { group, reason, removable, title },
    {
      ...{ group: "reading", reason: undefined },
      ...{ removable: true, title: "Reading folder" },
    },
  );
  assert.deepEqual([pr, pulls ?? [], taskIds ?? []], [undefined, [], []]);
  // It has no activity for a long time, and still it is not proposed.
  g.pass(30 * 24 * 60);
  assert.equal((await row(path)).group, "reading");
  assert.equal((await remove(await row(path))).state, "removed");
  assert.ok(!existsSync(path));
  // What somebody makes at the same place since is theirs.
  memory.addWorktree(g.root, path, { detach: memory.id(g.github) });
  assert.notEqual((await row(path)).title, "Reading folder");
  const next = await started(g.look());
  assert.notEqual(next, path);
  assert.equal(makingIn(g.state).asked.length, 2);
});

test("A folder whose first move failed is still the reading folder", async (t) => {
  const { g, row, started } = await looked(t);
  const again = memory.fail("slow", "detachAt");
  assert.equal((await g.look()).status, 409);
  again();
  const [{ path }] = makingIn(g.state).asked;
  assert.notEqual(memory.branchOf(path), "");
  assert.equal((await row(path)).group, "reading");
  // Another branch is the work of somebody.
  memory.checkout(path, { create: "mine" });
  const changed = await row(path);
  assert.notEqual(changed.group, "reading");
  assert.notEqual(changed.title, "Reading folder");
  assert.notEqual(await started(g.look()), path);
});

test("A reading folder with a changed file is at risk", async (t) => {
  const { g, over, remove, row, started } = await looked(t);
  const path = await started(g.look());
  await over();
  writeFileSync(join(path, "mine.txt"), "mine\n");
  g.pass(30 * 24 * 60);
  const found = await row(path);
  assert.deepEqual([found.group, found.removable], ["risk", false]);
  assert.equal((await remove(found)).state, "stayed");
  assert.ok(existsSync(join(path, "mine.txt")));
});

// A look in a worktree of its own, because another one reads an older commit.
async function apart(t: TestContext) {
  const l = await looked(t);
  await l.started(l.g.propose());
  l.g.files({ "src/new.ts": "new\n" });
  const path = await l.started(l.g.look());
  return { ...l, path };
}

test("The own worktree of a look can go as soon as the look is over", async (t) => {
  const { g, over, path, row } = await apart(t);
  assert.equal((await row(path)).group, "active");
  // Its agent stopped, and its answer can still come.
  const agent = g.state.agents.at(-1)!;
  g.end(agent.id);
  assert.notEqual((await row(path)).reason, "look-over");
  g.state.agents.at(-1)!.status = "running";
  await over();
  const { group, reason, removable } = await row(path);
  assert.deepEqual([group, reason, removable], ["safe", "look-over", true]);
  // One without an agent in its tool any more is the same.
  g.state.agents.pop();
  assert.equal((await row(path)).reason, "look-over");
});

test("The own worktree of a look stays when it has something, or when another agent was there", async (t) => {
  const { g, over, path, row } = await apart(t);
  await over();
  const file = join(path, "mine.txt");
  writeFileSync(file, "mine\n");
  assert.equal((await row(path)).group, "risk");
  const before = memory.id(path);
  memory.add(path);
  memory.commit(path, "Mine");
  assert.equal((await row(path)).group, "risk");
  memory.reset(path, before);
  g.state.agents.push({ ...g.state.agents.at(-1)!, id: "own" });
  delete g.state.agents.at(-1)!.launchId;
  const found = await row(path);
  assert.notEqual(found.reason, "look-over");
  assert.notEqual(found.group, "safe");
});

for (const [name, first, second] of [
  ["Assistant", cleaner, uuid(41)],
  ["Gardener", uuid(41), cleaner],
])
  test(`The reading folder stays one for the ${name} alone, and then is a normal worktree`, async (t) => {
    const { g, over, row, started } = await looked(t);
    const path = await started(g.look());
    await over();
    await g.post("bots", { type: "delete", id: first });
    assert.equal((await row(path)).group, "reading");
    await g.post("bots", { type: "delete", id: second });
    const { group, reason, title } = await row(path);
    assert.deepEqual([group, reason], ["safe", "look-over"]);
    assert.notEqual(title, "Reading folder");
  });

test("A folder in a tool that no bot uses now, or of another checkout, is a normal worktree", async (t) => {
  const { g, over, row, started } = await looked(t);
  const path = await started(g.look());
  await over();
  for (const column of ["tool = 'orca'", "root = '/elsewhere'"]) {
    const [name] = column.split(" ");
    const old = name === "tool" ? "paseo" : g.root;
    g.sql(`UPDATE reading_folders SET ${column}`);
    assert.equal((await row(path)).group, "safe", column);
    g.sql(`UPDATE reading_folders SET ${name} = ?`, old);
    assert.equal((await row(path)).group, "reading", column);
  }
});

test("Other worktrees still wait seven days", async (t) => {
  const { g, over, path, row } = await apart(t);
  await over();
  // Nobody can tell what its branch became.
  const { readOutcomes } = g.services;
  g.services.readOutcomes = (_, wanted) =>
    new Map(
      wanted.map((item) => {
        const silent = Promise.reject<never>(Error("private"));
        silent.catch(() => {});
        return [item, silent];
      }),
    );
  assert.notEqual((await row(path)).reason, "look-over");
  g.services.readOutcomes = readOutcomes;
  assert.equal((await row(path)).reason, "look-over");
  // Its launch had another use.
  g.sql(
    "UPDATE assignments SET record = json_set(record, '$.profile', 'investigator')",
  );
  assert.notEqual((await row(path)).group, "safe");
  // Nobody started something in this one.
  const own = path + "-own";
  memory.addWorktree(g.root, own, { create: "own", from: "origin/main" });
  assert.notEqual((await row(own)).group, "safe");
});

test("The reading folder is in no overlap, and its agents have nothing to publish", async (t) => {
  const { g, over, started } = await looked(t);
  const path = await started(g.look());
  await over();
  await g.observe();
  const { agents, overlaps } = await g.read();
  assert.deepEqual(overlaps?.list ?? [], []);
  const own = agents.filter((a) => a.workspace?.id === path);
  assert.equal(own.length, 1);
  assert.equal(own[0].unsent, undefined);
});
