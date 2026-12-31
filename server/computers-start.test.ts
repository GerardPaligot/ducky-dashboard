import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { reviewPath } from "../shared/local.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";

// A start on another computer.

const inDucky = { summary: false };

for (const tool of ["paseo", "orca"] as const)
  test(`A task starts with ${tool} on its computer, and what follows it stays there`, async (t) => {
    const f = await farWorld(t, {}, tool);
    f.w.state.inDucky = inDucky;
    const request = await f.start(f.onIt());
    const page = await f.w.read();
    const [agent] = page.agents.filter((a) => a.launchId === request.requestId);
    assert.equal(agent.id, `${f.computer}_far-${request.requestId}`);
    assert.ok(agent.cwd!.startsWith(f.computer + ":/srv/trees/"));
    f.write(request);
    // It commits its work, and then a bot reviews it.
    await f.w.observe();
    assert.equal(f.state.sent.length, 1);
    f.w.pass(1);
    f.write(request);
    await f.w.observe();
    await f.w.observe();
    const [, review] = f.state.started;
    assert.equal(review.requestId, request.workflow!.review![0].requestId);
    assert.deepEqual([f.w.state.started, f.w.state.sent], [[], []]);
  });

test("A reviewer there reads that the work stays on its own computer", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = inDucky;
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  f.w.pass(1);
  f.write(request);
  await f.w.observe();
  await f.w.observe();
  // As in a project without a code service.
  f.w.sql(
    "UPDATE workflowRuns SET record = json_set(record, '$.next.local.stays', json('true')) WHERE id = ?",
    request.requestId,
  );
  // Its key is only in a file there.
  const [, file] = /-H "@([^"]+)"/.exec(f.state.started[1].prompt)!;
  const key = keyOf(readFileSync(f.there.path(file), "utf8").trim() + '"');
  const { body, status } = await ask(f.w, undefined, key, reviewPath);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.pullRequest, "None. This work stays on this computer.");
});

test("A start goes to the computer that its form says, also when the project runs on another one", async (t) => {
  const f = await farWorld(t);
  await f.start(f.w.approved());
  assert.equal(f.w.state.started.length, 1);
  assert.equal(f.state.started.length, 0);
});

test("Ducky never takes the other agent tool, or a project without a folder there", async (t) => {
  const f = await farWorld(t);
  f.computers.change(([linux]) => [{ ...linux, orca: undefined }]);
  const orca = await f.w.post("launch", f.onIt({ orchestrator: "orca" }));
  assert.equal(orca.status, 409);
  assert.match(orca.body.error, /^Orca is not set up on The Linux computer\./);
  f.w.sql("DELETE FROM checkouts");
  const paseo = await f.w.post("launch", f.onIt());
  assert.equal(paseo.status, 404);
  assert.match(paseo.body.error, /no folder on the computer/);
  assert.deepEqual([f.w.state.started, f.state.started], [[], []]);
});

test("An account of this Mac counts for nothing on another computer", async (t) => {
  const f = await farWorld(t);
  f.w.state.otherAccounts = ["mine"];
  const mine = await f.w.post("launch", f.onIt({ account: "mine" }));
  assert.equal(mine.status, 409);
  // Without a choice, it is the one of the tool itself.
  f.state.accounts = ["company"];
  const none = await f.w.post("launch", f.onIt({ account: undefined }));
  assert.equal(none.status, 409);
  assert.match(none.body.error, /^Choose a Codex account/);
  f.state.accounts = ["company", "codex"];
  await f.start(f.onIt({ account: undefined }));
  assert.equal(f.state.started.length, 1);
});

test("A bot whose account is only on this Mac works there with the usual one", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = inDucky;
  f.w.state.otherAccounts = ["mine"];
  // Nobody can choose an account of that computer in the form of a bot.
  for (const bot of f.w.bots)
    bot.settings = { ...bot.settings, account: "mine" };
  const saved = await f.w.post("bots", { type: "save", bots: f.w.bots });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const request = await f.start(f.onIt());
  assert.equal(request.workflow!.review![0].account, "mine");
  f.write(request);
  await f.w.observe();
  f.w.pass(1);
  f.write(request);
  await f.w.observe();
  await f.w.observe();
  assert.equal(f.state.started.length, 2);
});

for (const tool of ["paseo", "orca"] as const)
  test(`A start with ${tool} is refused while its skill is missing there`, async (t) => {
    const f = await farWorld(t, {}, tool);
    f.state.skills = [];
    const refused = await f.w.post("launch", f.onIt());
    assert.equal(refused.status, 409);
    assert.match(
      refused.body.error,
      /^Codex does not have the skill dstack:auto on The Linux computer\./,
    );
    assert.equal(f.state.started.length, 0);
    f.state.skills = undefined;
    // It is asked again at once, because the owner can have installed it.
    await f.start(f.onIt());
    assert.equal(f.state.started.length, 1);
  });

test("A plugin that is off there is turned on, not installed", async (t) => {
  const f = await farWorld(t);
  f.state.skills = [];
  f.state.lacks = "off";
  const { body, status } = await f.w.post("launch", f.onIt());
  assert.deepEqual(
    [status, body.error],
    [
      409,
      "Codex does not have the skill dstack:auto on The Linux computer, because the plugin dstack is turned off. Turn it on there.",
    ],
  );
  assert.equal(f.state.started.length, 0);
});

for (const way of ["by itself", "with Check again"] as const)
  test(`A planned start that waits for a skill there goes on ${way}`, async (t) => {
    const f = await farWorld(t, { review: undefined }, "orca");
    await f.w.plan("earlier", { ...f.onIt(), workflow: undefined });
    // It was there when the owner approved the start.
    f.state.skills = [];
    f.w.pass(6);
    f.w.end("earlier");
    await later(f, 3);
    const [{ state }] = (await f.w.read()).plans!.list;
    assert.ok(state.kind === "waiting", JSON.stringify(state));
    assert.match(state.note!, /does not have the skill dstack:auto on/);
    f.state.skills = undefined;
    if (way === "with Check again") {
      const again = { orchestrator: "orca", provider: "codex" };
      const answer = await f.w.post("tools", {
        ...{ ...again, computer: f.computer },
      });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      await f.w.observe();
    } else await later(f, 6);
    assert.equal(f.state.started.length, 1);
    assert.deepEqual((await f.w.read()).plans!.list, []);
  });

test("A proposed plan can be approved once the skill is there, without a new proposal", async (t) => {
  const l = await leadWorld(t);
  const f = await farWorld(t, {}, "paseo", { w: l.w });
  const { body, status } = await l.propose([step(1)]);
  assert.equal(status, 200, JSON.stringify(body));
  // Removed since, or found by a Ducky that could not check it.
  f.state.skills = [];
  f.w.pass(6);
  await l.look();
  const problem = async () => (await l.proposed())!.steps[0].problem;
  assert.match((await problem())!, /does not have the skill dstack:auto/);
  assert.equal((await l.approve()).status, 409);
  // A lost connection says nothing about the skill, so the plan stays as it is.
  f.state.lacks = "unread";
  const unread = await l.approve();
  assert.equal(unread.status, 502);
  assert.match(unread.body.error, /could not check the skills of Codex on/);
  assert.match((await problem())!, /does not have the skill dstack:auto/);
  f.state.skills = undefined;
  f.w.pass(6);
  await l.look();
  assert.equal(await problem(), undefined);
  const approved = await l.approve();
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await l.look();
  assert.equal(f.state.started.length, 1);
});

test("The work of a task stays on the computer of its first launch", async (t) => {
  const f = await farWorld(t);
  const request = await f.start(f.onIt());
  f.write(request);
  const moved = await f.w.post("launch", {
    ...f.w.approved(),
    worktreeId: `${f.computer}:/srv/trees/${request.requestId}`,
  });
  assert.equal(moved.status, 409);
  assert.match(moved.body.error, /stays there/);
  assert.equal(f.w.state.started.length, 0);
});

test("Each computer has its own places", async (t) => {
  const f = await farWorld(t);
  await f.w.limit({ type: "mac", running: 1 });
  await f.w.limit({ type: "computer", id: f.computer, running: 1 });
  f.w.state.agents.push({
    ...{ id: "earlier", tool: "paseo", provider: "codex", title: "Earlier" },
    ...{ parsableTitle: "", status: "running", reusable: false },
    ...{ updatedAt: new Date().toISOString(), cwd: f.w.root, path: f.w.root },
  });
  // The place on this Mac is taken by the first one.
  await f.start({ ...f.w.approved(), workflow: undefined });
  const [one, two] = [1, 2].map((n) => ({
    ...f.onIt({ taskId: "example/app#" + (n + 1) }),
    workflow: undefined,
  }));
  for (const request of [one, two]) await f.w.plan("earlier", request);
  f.w.end("earlier");
  f.w.pass(3);
  await f.w.observe();
  f.w.pass(3);
  await f.w.observe();
  assert.equal(f.state.started.length, 1);
  const { plans } = await f.w.read();
  const [waits] = plans!.list.filter((p) => p.state.kind === "waiting");
  assert.ok(waits.state.kind === "waiting");
  assert.equal(waits.state.queue?.full, f.computer);
  assert.match(waits.state.note!, /on The Linux computer/);
});

const later = async (
  { w }: Awaited<ReturnType<typeof farWorld>>,
  minutes: number,
  times = 3,
) => {
  w.pass(minutes);
  for (let i = 0; i < times; i++) {
    await w.observe();
    w.pass(1);
  }
};

for (const tool of ["paseo", "orca"] as const)
  for (const lost of ["before", "after"] as const)
    test(`A planned start with ${tool} whose answer is lost ${lost} it gives one agent`, async (t) => {
      const f = await farWorld(t, { review: undefined }, tool);
      const request = f.onIt();
      await f.w.plan("earlier", request);
      f.w.end("earlier");
      f.state.loses = lost;
      await later(f, 3, 1);
      const made = lost === "after" ? 1 : 0;
      assert.equal(f.state.started.length, made);
      const { plans, workflows } = await f.w.read();
      // Nobody has to look yet.
      assert.deepEqual(
        [
          ...plans!.list.map((p) => p.state.kind),
          ...workflows!.runs.map((r) => r.state.kind),
        ].filter((kind) => kind !== "waiting"),
        [],
      );
      await later(f, 6);
      assert.equal(f.state.started.length, 1);
      assert.equal(f.state.starts, 2 - made);
      const { agents, plans: left } = await f.w.read();
      assert.equal(
        agents.filter((a) => a.launchId === request.requestId).length,
        1,
      );
      assert.deepEqual(left!.list, []);
      assert.equal((await f.w.run()).state.kind, "waiting");
      assert.deepEqual(f.w.state.started, []);
    });

test("A worktree without an agent asks the owner, and starts nothing again", async (t) => {
  const f = await farWorld(t, { review: undefined });
  await f.w.plan("earlier", { ...f.onIt(), workflow: undefined });
  f.w.end("earlier");
  f.state.loses = "between";
  await later(f, 3, 1);
  await later(f, 6);
  await later(f, 60);
  const { plans } = await f.w.read();
  const [{ state }] = plans!.list;
  assert.ok(state.kind === "unconfirmed", JSON.stringify(state));
  assert.match(state.reason, /not confirmed/);
  assert.deepEqual([f.state.starts, f.state.started.length], [1, 0]);
});

test("A bot of a workflow whose start got lost starts once more, and nothing else does", async (t) => {
  const f = await farWorld(t, { fix: undefined });
  f.w.state.inDucky = inDucky;
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  f.w.pass(1);
  f.write(request);
  f.state.loses = "before";
  await later(f, 1, 2);
  assert.deepEqual([f.state.starts, f.state.started.length], [2, 1]);
  // The computer is away when Ducky wants to look.
  f.there.become("away");
  await later(f, 10);
  assert.equal(f.state.starts, 2);
  f.there.become("ready");
  await later(f, 1);
  assert.deepEqual([f.state.starts, f.state.started.length], [3, 2]);
  assert.equal(
    f.state.started[1].requestId,
    request.workflow!.review![0].requestId,
  );
});

test("A click whose start got lost says that nothing started", async (t) => {
  const f = await farWorld(t, { review: undefined });
  f.state.loses = "before";
  await f.start(f.onIt());
  await later(f, 1);
  assert.equal((await f.w.run()).state.kind, "waiting");
  await later(f, 6);
  const { state } = await f.w.run();
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.match(state.reason, /^Nothing was started on The Linux computer/);
  assert.equal(f.state.starts, 1);
});
