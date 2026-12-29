import "../testing/setup.ts";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { tested } from "./bug-tests.fixture.ts";
import { withServices } from "../shared/services.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openKept } from "./storage/kept.ts";

// A review that answered and whose agent is about to end. `leaves` is what it does there.
async function ended(
  t: TestContext,
  leaves: (path: string, b: Awaited<ReturnType<typeof tested>>) => unknown,
) {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const { requestId } = b.last();
  const path = join(b.w.trees, requestId);
  const [{ commit }] = b.test().cases;
  memory.checkout(path, { detach: commit });
  await b.review([]);
  await leaves(path, b);
  // It still works, so its worktree stays.
  await b.next();
  assert.equal(existsSync(path), true);
  assert.equal(b.jobs()[0].worktree, undefined);
  b.w.end(b.w.agent(requestId));
  b.w.pass(10);
  await b.next();
  return { b, path, requestId, worktree: b.jobs()[0].worktree };
}

test("A clean worktree goes once its agent ended, also after the test", async (t) => {
  const { b, path, worktree } = await ended(t, () => {});
  assert.equal(worktree, "removed");
  assert.equal(existsSync(path), false);
  assert.equal(b.test().state.kind, "done");
});

type Leaves = Parameters<typeof ended>[1];

// Why a worktree stays, and what its agent or the owner did there.
const kept: Record<string, Leaves> = {
  "It has changes.": (path) => writeFileSync(join(path, "notes.txt"), "Mine."),
  "It has a new commit.": (path) => memory.commit(path, "Mine"),
  "Its branch has a new commit.": (path, { w, last }) => {
    const mine = memory.commitOn(w.root, memory.id(path), "Mine");
    memory.setRef(w.root, "refs/heads/ducky/" + last().requestId, mine);
  },
  "You keep it.": (path, { w }) => {
    const store = openKept(w.dbPath);
    store.keep({ id: path, root: w.root });
    store.close();
  },
  "It is locked in Git.": (path, { w }) => memory.lock(w.root, path),
  "Its tool does not list it.": (_, { w }) => {
    for (const tool of w.services.orchestrators)
      tool.worktrees = async () => [];
  },
};

for (const [reason, leaves] of Object.entries(kept))
  test("A worktree stays: " + reason, async (t) => {
    const { path, worktree } = await ended(t, leaves);
    assert.deepEqual(worktree, { kept: reason });
    assert.equal(existsSync(path), true);
  });

// Where the launch says that its agent worked.
const moved =
  (to: (path: string, root: string) => string): Leaves =>
  (path, { w, last }) =>
    w.sql(
      "UPDATE assignments SET record=json_set(record, '$.workspaceId', ?) WHERE requestId=?",
      ...[to(path, w.root), last().requestId],
    );

test("The main checkout and that of a project stay", async (t) => {
  await t.test("main", async (t) => {
    const { worktree } = await ended(
      t,
      moved((_, root) => root),
    );
    assert.deepEqual(worktree, { kept: "It is the main checkout." });
  });
  await t.test("project", async (t) => {
    const { path, worktree } = await ended(t, (path, { w }) => {
      link(w.dbPath, [
        withServices({
          ...{ name: "Other", repository: "example/app", sourceId: w.root },
          ...{ workspaceId: path, workspaceName: "New" },
          tasks: { tracker: "asana", kind: "project", id: "70" },
        }),
      ]);
    });
    assert.deepEqual(worktree, { kept: "A project in Ducky uses it." });
    assert.equal(existsSync(path), true);
  });
});

test("While another tool does not answer, an agent can work there", async (t) => {
  const { b, path, worktree } = await ended(t, (_, { w }) => {
    w.state.down = ["orca"];
  });
  assert.equal(worktree, undefined);
  assert.equal(existsSync(path), true);
  b.w.state.down = [];
  await b.next();
  assert.equal(b.jobs()[0].worktree, "removed");
});

test("Another agent in a worktree keeps it", async (t) => {
  const { worktree } = await ended(t, (path, { w }) => {
    w.state.agents.push({
      ...{ ...w.state.agents.at(-1)!, id: "other", launchId: undefined },
      ...{ path, cwd: path, status: "running" },
    });
  });
  assert.deepEqual(worktree, { kept: "Another agent works there." });
});

test("A tool that does not remove it is not asked again", async (t) => {
  let asked = 0;
  const { b, path, worktree } = await ended(t, (_, { w }) => {
    for (const tool of w.services.orchestrators)
      tool.removeWorktree = async () => void asked++;
  });
  assert.deepEqual(worktree, { kept: "Its tool did not remove it." });
  await b.next();
  assert.equal(asked, 1);
  assert.equal(existsSync(path), true);
});

test("When Git does not answer, the next check tries again", async (t) => {
  let works = () => {};
  const { b, path, worktree } = await ended(t, () => {
    works = memory.fail("slow", "uncommitted");
  });
  assert.equal(worktree, undefined);
  works();
  await b.next();
  assert.equal(existsSync(path), false);
  assert.equal(b.jobs()[0].worktree, "removed");
});

test("A worktree stays while its tool cannot read the record of its agent", async (t) => {
  let unread = true;
  const { b, path, worktree } = await ended(t, (_, { w }) => {
    w.services.records = { locate: async () => new Map() } as never;
    for (const tool of w.services.orchestrators)
      tool.records = async (ids) =>
        unread
          ? ids.map((agentId) => ({ agentId, unread: true as const }))
          : [];
    return w.restart();
  });
  assert.equal(worktree, undefined);
  assert.equal(existsSync(path), true);
  unread = false;
  await b.next();
  assert.equal(b.jobs()[0].worktree, "removed");
});

test("The cost is read before the worktree goes", async (t) => {
  const order: string[] = [];
  let down = true;
  const { b, path, worktree } = await ended(t, (_, { w }) => {
    w.services.records = { locate: async () => new Map() } as never;
    for (const tool of w.services.orchestrators) {
      const { removeWorktree } = tool;
      tool.records = async () => {
        order.push("cost");
        if (down) throw Error("private");
        return [];
      };
      tool.removeWorktree = async (given) => {
        order.push("remove");
        await removeWorktree(given);
      };
    }
    return w.restart();
  });
  assert.equal(worktree, undefined);
  assert.equal(existsSync(path), true);
  assert.equal(order.includes("remove"), false);
  down = false;
  order.length = 0;
  await b.next();
  assert.equal(existsSync(path), false);
  assert.ok(order.indexOf("cost") >= 0);
  assert.ok(order.indexOf("cost") < order.indexOf("remove"));
});
