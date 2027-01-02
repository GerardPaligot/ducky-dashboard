import "../../testing/setup.ts";
import { setImmediate } from "node:timers/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import { automatic, taskId, world } from "../../server/workflows.fixture.ts";
import { mergeable } from "../../server/final.fixture.ts";
import { memory } from "../../server/repositories.fixture.ts";
import { isRemoving, type Worktree } from "../../shared/schema/worktrees.ts";
import { flow, refuses, twice } from "../flow.fixture.ts";

test("A task goes from its start to its merge, and leaves nothing behind", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  w.state.listed = true;
  const f = await flow(w, taskId);
  const worktrees = async () =>
    (await w.get(`projects/${w.project.id}/worktrees`)).body
      .worktrees as Worktree[];
  assert.equal((await f.state()).kind, "start");

  const { ids } = await f.step("start", "1", "--bot", w.bots[0].name);
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [ids.launch],
  );
  const request = { ...w.approved(), requestId: ids.launch };
  assert.deepEqual(await f.state(), {
    ...{ kind: "run", label: "Writing the code", tone: "running" },
    ...{ needsYou: false, pulls: [] },
  });

  // The agent ends its work, and Ducky asks it to open the pull request.
  await f.after(() => w.write(request));
  assert.equal(w.state.sent.length, 1);
  const open = await f.after(() => {
    w.end(w.agent(ids.launch));
    w.openPull(request, { mine: true, taskIds: [taskId] });
    w.state.openPulls = [w.state.pull!];
  });
  assert.deepEqual(open, {
    ...{ kind: "run", label: "Ready for you", tone: open.tone },
    ...{ needsYou: true, pulls: [7] },
  });
  assert.match(await f.ducky("task", "1"), /\nNeeds you: Ready for you\n/);

  await refuses(f.act, ["merge", "1"], /It has no CI/);
  await f.after(() => w.pull(mergeable));
  const { says } = await f.step("merge", "1");
  assert.match(says, /^Merged #7 /);
  assert.deepEqual(w.state.merges, [
    { number: 7, method: "squash", head: w.state.pull!.headRefOid },
  ]);
  // GitHub closes the issue, and has every commit.
  w.state.closed = [taskId];
  await w.observe();
  const [tree] = (await worktrees()).filter((one) => !one.main);
  const pull = {
    ...{ number: 7, title: "Work", url: w.state.pull!.url },
    ...{ state: "MERGED" as const, isCrossRepository: false },
  };
  w.services.readPublished = async (_, { heads }) => ({
    heads: new Map(
      heads.map((id) => [
        id,
        id === tree.head ? [{ ...pull, headRefOid: id }] : [],
      ]),
    ),
    ...{ branches: new Map(), pushed: new Set([tree.head]) },
  });
  const [tool] = w.services.orchestrators;
  tool.removeWorktree = async (path) => memory.git.removeWorktree(w.root, path);
  w.services.readTaskState = async () => ({
    ...{ title: "Work", state: "complete" },
  });
  w.end(w.agent(ids.launch));
  const { shown, result } = await twice(f.act, "clean");
  assert.equal(shown.title, "Removes 1 worktree.");
  assert.match(
    shown.lines[0],
    /^Work: .*, branch ducky\/.*\. Task complete\.$/,
  );
  assert.match(result.says, /^Ducky removes 1 worktree/);
  while (isRemoving((await w.get("worktrees/run")).body)) await setImmediate();
  const left = await worktrees();
  assert.deepEqual(
    left.map((one) => one.main),
    [true],
  );
  await refuses(f.act, ["clean"], /No worktree of this project is ready/);
  await refuses(f.act, ["clean", "main"], /Ducky does not remove/);
  await refuses(
    f.act,
    ["clean", "./nowhere"],
    /No worktree of this project has/,
  );
});
