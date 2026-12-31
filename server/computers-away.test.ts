import "../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { defaultFormat } from "../shared/designs.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { taskCosts } from "../shared/schema/costs.ts";
import {
  type Worktree,
  type WorktreeCheck,
  type WorktreeList,
  type WorktreeRun,
} from "../shared/schema/worktrees.ts";
import { waitingForComputer } from "../shared/waiting.ts";
import { file, plan } from "./designs.fixture.ts";
import { uuid } from "./workflows.fixture.ts";
import { claudeLine } from "./records.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";

// What waits while another computer does not answer.

const day = 24 * 60;

type Far = Awaited<ReturnType<typeof farWorld>>;

// An agent of this Mac, which a plan waits for.
const earlier = (f: Far) =>
  f.w.state.agents.push({
    ...{ id: "earlier", tool: "paseo", provider: "codex", title: "Earlier" },
    ...{ parsableTitle: "", status: "running", reusable: false },
    ...{ updatedAt: new Date().toISOString(), cwd: f.w.root, path: f.w.root },
  });

const looks = async (f: Far, times = 2) => {
  for (let i = 0; i < times; i++) {
    f.w.pass(3);
    await f.w.observe();
  }
};

const waitsFor = (data: Snapshot) =>
  waitingForComputer(data).map(({ id, items }) => [id, items.length]);

test("A click for a silent computer is refused, and starts nothing on this Mac", async (t) => {
  const f = await farWorld(t);
  f.there.become("away");
  const answer = await f.w.post("launch", f.onIt());
  assert.notEqual(answer.status, 200);
  assert.match(answer.body.error, /The Linux computer does not answer/);
  assert.deepEqual([f.w.state.started, f.state.started], [[], []]);
});

test("A planned start waits for its computer without a limit, and starts once when it is back", async (t) => {
  const f = await farWorld(t);
  earlier(f);
  const request = { ...f.onIt(), workflow: undefined };
  await f.w.plan("earlier", request);
  f.w.end("earlier");
  f.there.become("away");
  await looks(f);
  const stateOf = async () => {
    const data = await f.w.read();
    return { data, plan: data.plans!.list[0] };
  };
  const { data, plan } = await stateOf();
  assert.ok(plan.state.kind === "waiting", JSON.stringify(plan.state));
  assert.equal(plan.state.queue?.computer, f.computer);
  assert.equal(
    plan.state.note,
    "The Linux computer does not answer. Ducky starts this when it is back.",
  );
  assert.deepEqual(waitsFor(data), []);
  const [shown] = data.computers!;
  assert.deepEqual([shown.state, shown.name], ["away", "The Linux computer"]);
  f.w.pass(day + 10);
  await looks(f);
  // One line for the computer, not one for each task.
  assert.deepEqual(waitsFor((await stateOf()).data), [[f.computer, 1]]);
  f.w.pass(20 * day);
  await looks(f);
  assert.equal((await stateOf()).plan.state.kind, "waiting");
  assert.deepEqual(f.state.started, []);
  f.there.become("ready");
  await looks(f, 3);
  assert.equal(f.state.started.length, 1);
  assert.deepEqual(f.w.state.started, []);
  assert.equal((await f.w.read()).computers![0].state, "ready");
});

test("Work that waits for one silent agent tool there is shown after a day too", async (t) => {
  const f = await farWorld(t);
  earlier(f);
  await f.w.plan("earlier", { ...f.onIt(), workflow: undefined });
  f.w.end("earlier");
  f.state.silent = "paseo";
  await looks(f);
  const first = (await f.w.read()).computers![0];
  // The computer itself answers.
  assert.equal(first.state, "ready");
  assert.ok(first.awaySince);
  assert.match(first.reason!, /^The Linux computer: Paseo/);
  f.w.pass(day + 10);
  await looks(f);
  assert.deepEqual(waitsFor(await f.w.read()), [[f.computer, 1]]);
  f.state.silent = undefined;
  await looks(f, 3);
  assert.equal((await f.w.read()).computers![0].awaySince, undefined);
  assert.equal(f.state.started.length, 1);
});

// A design whose designer worked there and ended.
async function designed(f: Far) {
  const designer: Bot = {
    ...f.w.bots[0],
    ...{ id: uuid(7), name: "Bot 7", kind: "architect", instructions: "Draw." },
  };
  const saved = await f.w.post("bots", { type: "save", bots: [designer] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { workflow: _, ...request } = f.onIt({
    profile: "architect",
    design: { kind: "write", format: defaultFormat },
    bot: { id: designer.id, instructions: designer.instructions },
  });
  const build = f.onIt({ design: { kind: "follow" } });
  const answer = await f.w.post("designs", { type: "start", request, build });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const id = request.requestId;
  const tree = f.there.path("/srv/trees/" + id);
  mkdirSync(join(tree, "specs"));
  writeFileSync(join(tree, file), plan());
  f.w.pass(1);
  f.set("far-" + id, { status: "done" });
  const shown = async () =>
    (await f.w.read()).designs!.find((d) => d.id === id)!.state;
  return { id, shown };
}

test("A design there stays while its computer is away, and hides nothing of this Mac", async (t) => {
  const f = await farWorld(t);
  const { id, shown } = await designed(f);
  assert.equal((await shown()).kind, "review");
  const works = async () => {
    await looks(f);
    const list = await f.w.get("worktrees");
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(
      (list.body as WorktreeList).worktrees.some(
        (w) => !w.id.startsWith(f.computer),
      ),
    );
  };
  f.there.become("away");
  const waits = await shown();
  assert.ok(waits.kind === "working" && waits.unread, JSON.stringify(waits));
  assert.match(waits.note!, /The Linux computer does not answer/);
  await works();
  f.there.become("ready");
  assert.equal((await shown()).kind, "review");

  const { body } = await f.w.get("designs/" + id);
  const { version } = body.now;
  const approved = await f.w.post("designs", { type: "approve", id, version });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  f.there.become("away");
  assert.equal((await shown()).kind, "approved");
  await works();
});

test("A late answer about a design or a worktree says that the computer was too slow", async (t) => {
  const f = await farWorld(t);
  const { id, shown } = await designed(f);
  const { version } = (await f.w.get("designs/" + id)).body.now;
  const list = async () => (await f.w.get("worktrees")).body as WorktreeList;
  f.there.state.late = /^read/;
  const waits = await shown();
  assert.ok(waits.kind === "working" && waits.unread, JSON.stringify(waits));
  assert.equal(waits.note, "The Linux computer was too slow.");
  f.there.state.late = undefined;
  const approved = await f.w.post("designs", { type: "approve", id, version });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  for (const agent of f.state.agents) f.set(agent.id, { status: "done" });
  f.there.state.late = /^read/;
  const row = (await list()).worktrees.find((w) => w.id.endsWith(id))!;
  assert.match(row.note!, /^Its computer was too slow, so Ducky cannot tell/);
  f.there.state.late = /^git worktrees/;
  const [{ reason }] = (await list()).errors;
  assert.match(reason, /was too slow/);
  assert.doesNotMatch(reason, /does not answer/);
});

test("A workflow on a silent computer keeps its step, also after 20 days", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = { summary: false };
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  assert.equal(f.state.sent.length, 1);
  const before = await f.w.at();
  f.there.become("away");
  await looks(f);
  const { state } = await f.w.run();
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  assert.equal(state.away, f.computer);
  f.w.pass(20 * day);
  await looks(f);
  assert.equal(await f.w.at(), before);
  assert.deepEqual(waitsFor(await f.w.read()), [[f.computer, 1]]);
  // The page still shows its agent, as it was.
  const shown = (await f.w.read()).agents.filter(
    (a) => a.launchId === request.requestId,
  );
  assert.equal(shown.length, 1);
  f.there.become("ready");
  f.write(request);
  await looks(f, 3);
  assert.equal(f.state.started.length, 2);
  assert.deepEqual(f.w.state.started, []);
});

test("A click for a project of this Mac asks another computer nothing", async (t) => {
  const f = await farWorld(t);
  f.w.sql("DELETE FROM checkouts");
  await f.w.observe();
  f.there.state.asked.length = 0;
  await f.start(f.w.approved());
  assert.equal(f.w.state.started.length, 1);
  assert.deepEqual(f.there.state.asked, []);
});

test("A project whose computer is silent can start one task on this Mac", async (t) => {
  const f = await farWorld(t);
  f.there.become("away");
  await looks(f);
  await f.start(f.w.approved());
  assert.deepEqual([f.w.state.started.length, f.state.started.length], [1, 0]);
});

test("A silent computer holds nothing back on this Mac", async (t) => {
  const f = await farWorld(t, {}, "paseo", { runs: false });
  f.there.become("away");
  const request = f.w.approved();
  await f.start(request);
  await looks(f);
  assert.equal(f.w.state.started.length, 1);
  f.w.write(request);
  await looks(f);
  assert.equal((await f.w.run()).state.kind, "waiting");
  assert.equal(f.w.state.sent.length, 0);
});

const placed = (f: Far, path: string) => `${f.computer}:${path}`;

// Removes one worktree as the page does, and waits for the result.
async function remove(f: Far, row: Worktree) {
  const { id, title, project, taskIds, branch, head, group, reason } = row;
  const { activeAt, manager } = row;
  const { body, status } = await f.w.post("worktrees/remove", {
    place: {},
    worktrees: [
      {
        ...{ id, title, project, taskIds, branch, head, group, reason },
        ...{ activeAt, manager },
      },
    ],
  });
  assert.equal(status, 200, JSON.stringify(body));
  for (;;) {
    const { results } = (await f.w.get("worktrees/run")).body as WorktreeRun;
    if (!["waiting", "removing"].includes(results[0].state)) return results[0];
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("The worktrees of a silent computer stay in the list, and nothing removes them", async (t) => {
  const f = await farWorld(t);
  const { repositories } = f.there;
  const paths = ["one", "two"].map((name) => "/srv/trees/" + name);
  for (const path of paths)
    repositories.addWorktree(f.there.path(f.root), f.there.path(path), {
      ...{ create: path.slice(-3), from: "origin/main" },
    });
  const list = async () =>
    (await f.w.get("worktrees")).body as WorktreeList & { error?: string };
  const before = await list();
  const [one, two] = paths.map((path) => {
    const row = before.worktrees.find((w) => w.id === placed(f, path))!;
    assert.deepEqual(row.sourceIds, [f.w.project.sourceId]);
    return row;
  });
  const here = before.worktrees.filter((w) => !w.id.startsWith(f.computer));
  assert.ok(here.length);

  f.there.become("away");
  const { errors } = await list();
  assert.equal(errors.length, 1, JSON.stringify(errors));
  assert.match(
    errors[0].reason,
    /The Linux computer does not answer\. Its worktrees there stay/,
  );
  const known = (await f.w.get("worktrees/check")).body as WorktreeCheck;
  assert.deepEqual(
    known.list!.worktrees.map((w) => w.id).sort(),
    before.worktrees.map((w) => w.id).sort(),
  );
  // Nothing of this Mac waits for it.
  const own = known.list!.worktrees.filter((w) =>
    here.some((h) => h.id === w.id),
  );
  assert.deepEqual(
    own.map((w) => w.note),
    here.map((w) => w.note),
  );
  const stays = await remove(f, one);
  assert.equal(stays.state, "stayed");
  assert.ok(existsSync(f.there.path(paths[0])));

  f.there.become("ready");
  assert.deepEqual((await list()).errors, []);
  // The project must keep this one, also when it is asked to remove it.
  const kept = await f.w.post("worktrees/keep", { id: two.id, kept: true });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.match((await remove(f, two)).reason!, /You chose to keep it/);
  assert.ok(existsSync(f.there.path(paths[1])));
});

test("A worktree there is removed on that computer, and only there", async (t) => {
  const f = await farWorld(t);
  const path = "/srv/trees/one";
  f.there.repositories.addWorktree(
    ...([f.there.path(f.root), f.there.path(path)] as const),
    { create: "one", from: "origin/main" },
  );
  rmSync(f.there.path(path), { recursive: true });
  const { worktrees } = (await f.w.get("worktrees")).body as WorktreeList;
  const row = worktrees.find((w) => w.id === placed(f, path))!;
  assert.equal(row.group, "missing");
  const { state, reason } = await remove(f, row);
  assert.deepEqual([state, reason], ["removed", undefined]);
  const after = (await f.w.get("worktrees")).body as WorktreeList;
  assert.ok(!after.worktrees.some((w) => w.id === row.id));
});

test("A worktree there stays while one agent tool cannot say who uses it", async (t) => {
  const f = await farWorld(t);
  const [gone, full] = ["one", "two"].map((name) => {
    const path = "/srv/trees/" + name;
    f.there.repositories.addWorktree(
      ...([f.there.path(f.root), f.there.path(path)] as const),
      { create: name, from: "origin/main" },
    );
    return path;
  });
  rmSync(f.there.path(gone), { recursive: true });
  const { worktrees } = (await f.w.get("worktrees")).body as WorktreeList;
  const [empty, used] = [gone, full].map((path) => {
    const row = worktrees.find((w) => w.id === placed(f, path))!;
    return path === gone ? row : { ...row, group: "recent" as const };
  });
  assert.equal(empty.group, "missing");

  f.state.silent = "orca";
  const late = await remove(f, used);
  assert.equal(late.state, "stayed");
  assert.match(late.reason!, /Ducky could not check Orca/);
  assert.ok(existsSync(f.there.path(full)));
  const kept = await remove(f, empty);
  assert.equal(kept.state, "stayed");
  assert.match(kept.reason!, /The Linux computer: Orca .* Check the Orca app/);

  f.state.silent = undefined;
  assert.equal((await remove(f, empty)).state, "removed");
});

test("The cost of work there stays while its computer is away, and is never 0", async (t) => {
  const f = await farWorld(t);
  const { there, w } = f;
  const request = await f.start(f.onIt());
  await w.observe();
  const folder = there.folder("/account/.claude/projects/app");
  writeFileSync(
    there.path(`${folder}/far-${request.requestId}.jsonl`),
    claudeLine({ output: 1_000_000 }),
  );
  const cost = async () => {
    const { body } = await w.get(
      `costs/task?project=${w.project.id}&task=${encodeURIComponent(request.taskId!)}`,
    );
    return taskCosts.parse(body).total;
  };
  const before = await cost();
  assert.ok(before.amount! > 0, JSON.stringify(before));
  assert.ok(!before.partial);
  there.become("away");
  const away = await cost();
  assert.equal(away.amount, before.amount);
  assert.ok(away.partial);
  there.become("ready");
  assert.deepEqual(await cost(), before);
});
