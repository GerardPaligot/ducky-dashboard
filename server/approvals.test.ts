import "../testing/setup.ts";
import {
  lead,
  noteOf,
  taskId,
  unfilled,
  uuid,
  type World,
} from "./workflows.fixture.ts";
import {
  approval,
  approving,
  type Approving,
  change,
  file,
  plan,
  question,
  readers,
  refused,
  studio,
} from "./designs.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { endPath, judgePath } from "../shared/completions.ts";
import { cannotWork } from "../shared/designs.ts";
import { type Approving as By } from "../shared/schema/checks.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { memory } from "./repositories.fixture.ts";
import { NotStarted } from "./refusal.ts";
import { createDucky } from "./server.ts";
import { backUp, restore } from "./storage/backups.ts";

const stuck = cannotWork + " the table has no such column.";

const choose = async (w: Pick<World, "post" | "root">, by: By["by"]) => {
  const { status, body } = await w.post("workflows", {
    ...{ type: "approving", sourceId: w.root, by },
  });
  assert.equal(status, 200, JSON.stringify(body));
};

for (const tool of ["paseo", "orca"] as const)
  test(`The Chief of Staff approves a design in ${tool}, and the builder starts once`, async (t) => {
    const s = await approving(t, { tool });
    await s.reading();
    assert.equal((await s.one()).decides, "lead");
    assert.equal(s.builds().length, 0);
    // The owner has nothing to decide, so nothing tells them.
    assert.ok(!(await s.news()).includes("design-ready"));
    const read = await s.answer({ ...approval, decisions: ["One file."] });
    assert.equal(read.design.text, plan());
    assert.deepEqual(read.task, { id: taskId, title: "Issue 1" });
    await s.observe();
    await s.observe();
    assert.equal(s.builds().length, 1);
    const shown = await s.one();
    assert.equal(shown.state.kind, "approved");
    assert.ok(shown.byLead);
    const [{ answer }] = shown.checks!;
    assert.deepEqual(
      [answer!.kind, answer!.reason, answer!.decisions],
      ["approve", "Read all of it.", ["One file."]],
    );
    // Its workflow goes on as after a click.
    assert.equal(await s.at(), "waiting code");
    const { assignments } = await s.read();
    const build = assignments!.find((a) => a.requestId === s.ids.build)!;
    assert.ok(build.planned);
    assert.equal(build.workspaceId, s.tree);
  });

test("The approver is the Chief of Staff when there is one, until the owner chooses", async (t) => {
  const s = await approving(t);
  await s.start();
  assert.equal((await s.one()).decides, "lead");
  await choose(s, "you");
  assert.equal((await s.one()).decides, "you");
  s.write(plan());
  s.rest();
  await s.look();
  assert.equal(readers(s).length, 0);
  assert.ok((await s.news()).includes("design-ready"));
  await choose(s, "lead");
  await s.look();
  assert.equal(readers(s).length, 1);
});

test("Without a Chief of Staff, the owner approves, and nobody can choose one", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.observe();
  await s.observe();
  assert.equal((await s.shown())[0].decides, "you");
  assert.equal(s.builds().length, 0);
  refused(
    await s.post("workflows", {
      ...{ type: "approving", sourceId: s.root, by: "lead" },
    }),
    409,
    /Chief of Staff/,
  );
});

test("When the Chief of Staff is deleted, the design comes to the owner", async (t) => {
  const s = await approving(t);
  await choose(s, "lead");
  await s.reading();
  const key = keyOf(readers(s)[0].prompt);
  const { version } = (await s.ask()).body.design;
  assert.equal(
    (await s.post("bots", { type: "delete", id: lead })).status,
    200,
  );
  assert.equal((await s.one()).decides, "you");
  assert.equal((await s.ask({ version, ...approval }, key)).status, 401);
  await s.look();
  assert.equal(s.builds().length, 0);
  assert.equal((await s.approve()).status, 200);
  assert.equal(s.builds().length, 1);
});

test("It asks for changes twice at most, then approves or asks the owner", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(change);
  await s.look();
  assert.match(s.said(0)!, /Chief of Staff .* asks for changes/);
  assert.match(s.said(0)!, /> Name the file\./);
  assert.ok(s.said(0)!.includes(file));
  assert.equal((await s.one()).state.kind, "working");
  await s.redraw(plan("Change `app.ts`."));
  assert.equal(readers(s).length, 2);
  const second = await s.answer({ ...change, message: "Add a test." });
  assert.equal(second.changesThatYouCanStillAskFor, 1);
  assert.equal(second.earlier.chiefOfStaff[0].message, "Name the file.");
  await s.look();
  assert.match(s.said(1)!, /Add a test/);
  await s.redraw(plan("Change `app.ts`, with a test."));
  const { version } = (await s.ask()).body.design;
  refused(
    await s.ask({ version, ...change, message: "Once more." }),
    409,
    /already asked for changes 2 times/,
  );
  await s.answer(question);
  await s.look();
  const { checks, decides } = await s.one();
  assert.deepEqual([checks!.length, decides], [3, "you"]);
  assert.equal(s.builds().length, 0);
});

test("When the designer changes nothing, the owner decides and it gets no other message", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(change);
  await s.look();
  s.rest();
  await s.look();
  assert.equal(s.said(1), undefined);
  assert.equal(readers(s).length, 1);
  const { checks, decides } = await s.one();
  assert.equal(decides, "you");
  assert.match(checks!.at(-1)!.asked!, /without a change/);
  assert.ok((await s.news()).includes("design-ready"));
});

test("A question goes to the owner once, with its suggestion", async (t) => {
  const s = await approving(t);
  await s.reading();
  const { version } = (await s.ask()).body.design;
  // Doubt alone is no reason.
  for (const because of [undefined, "I am not sure"])
    assert.equal((await s.ask({ version, ...question, because })).status, 400);
  await s.answer(question);
  await s.look();
  const { checks, decides } = await s.one();
  assert.equal(decides, "you");
  assert.equal(checks![0].answer!.question, "Keep the old rows?");
  assert.deepEqual(checks![0].answer!.recommend, { do: "approve" });
  assert.equal(
    (await s.news()).filter((kind) => kind === "design-ready").length,
    1,
  );
  assert.equal(readers(s).length, 1);
  assert.equal((await s.approve()).status, 200);
  assert.equal(s.builds().length, 1);
  assert.equal((await s.one()).byLead, undefined);
});

test("An approval is only for the version that it read", async (t) => {
  const s = await approving(t);
  await s.reading();
  const { version } = (await s.ask()).body.design;
  s.write(plan("Another way."));
  refused(
    await s.ask({ version, ...approval }),
    409,
    /not the one that you read/,
  );
  // It reads the new one with the same key.
  await s.answer(approval);
  // The file changes once more, before the builder starts.
  s.write(plan("A third way."));
  await s.look();
  assert.equal(s.builds().length, 0);
  assert.equal(readers(s).length, 2);
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
  const { approved } = await s.detail();
  assert.equal(approved!.text, plan("A third way."));
});

test("The owner can approve or stop while the Chief of Staff reads", async (t) => {
  for (const type of ["approve", "stop"] as const) {
    const s = await approving(t);
    await s.reading();
    const { version } = (await s.ask()).body.design;
    const answer = await s.send({
      ...{ type, id: s.ids.design },
      ...(type === "approve" && { version }),
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    refused(await s.ask({ version, ...change }), 401, /not valid|is over/);
    await s.look();
    assert.equal(s.builds().length, type === "approve" ? 1 : 0);
    assert.equal(
      (await s.one()).state.kind,
      type === "approve" ? "approved" : "stopped",
    );
    t.mock.timers.reset();
  }
});

test("Two decisions at the same time start one builder", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(approval);
  const [click] = await Promise.all([s.approve(), s.observe(), s.observe()]);
  assert.equal(click.status, 200, JSON.stringify(click.body));
  await s.look();
  assert.equal(s.builds().length, 1);
});

test("Without an answer of the Chief of Staff, the owner decides, and nothing is built", async (t) => {
  for (const status of ["done", "failed"] as const) {
    const s = await approving(t);
    await s.reading();
    s.end(s.agent(readers(s)[0].requestId), { status });
    await s.look();
    const { checks, decides } = await s.one();
    assert.equal(decides, "you");
    assert.match(checks!.at(-1)!.asked!, /gave no answer/);
    assert.equal(s.builds().length, 0);
    assert.ok((await s.news()).includes("design-ready"));
    t.mock.timers.reset();
  }
});

test("When the file changes and its reader ends without an answer, the new version is read", async (t) => {
  const s = await approving(t);
  await s.reading();
  s.write(plan("Another way."));
  s.end(s.agent(readers(s)[0].requestId));
  await s.look();
  assert.equal(readers(s).length, 2);
  assert.equal((await s.one()).decides, "lead");
  assert.equal((await s.ask()).body.design.text, plan("Another way."));
});

test("A design that nobody can build yet is not read, and the page says why", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  writeFileSync(join(s.tree, "other.ts"), "");
  s.rest();
  await s.look();
  assert.equal(readers(s).length, 0);
  assert.equal(s.builds().length, 0);
  assert.match(JSON.stringify(await s.one()), /also changed other\.ts/);
});

test("When the Chief of Staff cannot start for an hour, the design comes to the owner", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  s.rest();
  s.state.opening = () => {
    throw new NotStarted("private", true);
  };
  await s.look();
  const { decides, note } = await s.one();
  assert.equal(decides, "lead");
  assert.ok(note);
  s.pass(61);
  await s.look();
  assert.equal((await s.one()).decides, "you");
  assert.equal(readers(s).length, 0);
  assert.equal((await s.news()).filter((k) => k === "design-ready").length, 1);
});

test("A message about a design that nobody read goes to another conversation, once", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  s.rest();
  await s.observe();
  assert.equal(s.state.talks.length, 1);
  s.pass(1);
  s.state.answer = () => Promise.reject(Error("private"));
  await s.observe();
  assert.equal(readers(s).length, 1);
  await s.restart();
  s.state.answer = undefined;
  for (let n = 0; n < 6; n++) {
    s.pass(3);
    await s.observe();
  }
  assert.equal(s.state.talks.length, 2);
  assert.equal(readers(s).length, 2);
  assert.notEqual(readers(s)[0].id, readers(s)[1].id);
});

test("While the code of the project is paused, a design waits and says why", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  s.rest();
  const pause = async (paused: boolean) => {
    const { status, body } = await s.post("projects/pause", {
      ...{ projectId: s.project.id, role: "code", paused },
    });
    assert.equal(status, 200, JSON.stringify(body));
  };
  await pause(true);
  await s.look();
  assert.equal(readers(s).length, 0);
  assert.match((await s.one()).note!, /paused/);
  await pause(false);
  await s.look();
  assert.equal(readers(s).length, 1);
});

test("Changes that the designer did not make count too", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(change);
  await s.look();
  s.rest();
  await s.look();
  assert.equal((await s.one()).decides, "you");
  // The owner gets another version of it, which the Chief of Staff reads.
  await s.redraw(plan("Another way."));
  await s.answer(change);
  await s.look();
  await s.redraw(plan("A third way."));
  const { version } = (await s.ask()).body.design;
  refused(await s.ask({ version, ...change }), 409, /2 times/);
});

test("A start without a design leaves its place to the others", async (t) => {
  const s = await approving(t);
  await s.limit({ type: "mac", running: 1 });
  const one = await s.plan("earlier", {
    ...s.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  s.end("earlier");
  await s.observe();
  await s.start();
  s.write(plan());
  s.rest();
  await s.look();
  assert.match((await s.one()).note!, /1 agent/);
  assert.equal((await s.skip()).status, 200);
  const two = await s.plan(s.agent(one.requestId), {
    ...s.approved({ taskId: "example/app#3" }),
    workflow: undefined,
  });
  s.end(s.agent(one.requestId));
  s.openPull(one);
  s.end(s.agent(s.ids.build));
  await s.look();
  assert.ok(s.state.started.some((a) => a.requestId === two.requestId));
});

test("After a crash in the start without a design, somebody still decides", async (t) => {
  const s = await approving(t);
  await s.start();
  s.write(plan());
  s.rest();
  const end = JSON.stringify({ kind: "skipped", at: new Date().toISOString() });
  await s.restart(() =>
    s.sql(
      "UPDATE designs SET record = json_set(record, '$.end', json(?))",
      end,
    ),
  );
  await s.look();
  assert.equal(readers(s).length, 1);
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
});

test("A pause of the project holds a design for as long as it lasts", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(change);
  for (const role of ["code", "tasks"]) {
    const pause = (paused: boolean) =>
      s.post("projects/pause", { projectId: s.project.id, role, paused });
    assert.equal((await pause(true)).status, 200);
    await s.look();
    s.pass(61);
    await s.look();
    assert.equal(s.said(0), undefined, role);
    assert.equal((await s.one()).decides, "lead", role);
    assert.match((await s.one()).note!, /paused/);
    if (role === "tasks") await pause(false);
    else {
      // One pause ends as the other one begins.
      await s.post("projects/pause", {
        ...{ projectId: s.project.id, role: "tasks", paused: true },
      });
      await pause(false);
    }
  }
  await s.look();
  assert.match(s.said(0)!, /Name the file/);
});

test("The key of a design opens nothing else, and no other key opens it", async (t) => {
  const s = await approving(t);
  await s.reading();
  const key = keyOf(readers(s)[0].prompt);
  const { routes } = createDucky(s.services);
  for (const { method, path } of routes) {
    if (path === "/api/design-check") continue;
    const response = await fetch(
      s.page().origin + path.replace(/:\w+/, s.ids.design),
      {
        method,
        headers: {
          ...{ origin: s.page().origin, "x-ducky-token": s.page().csrf },
          authorization: "Bearer " + key,
          ...(method === "POST" && { "content-type": "application/json" }),
        },
        body: method === "POST" ? "{}" : undefined,
      },
    );
    const own =
      /^\/api\/(blocked|branch|check|comparison|compass\/agent|end|fixes|garden\/agent|judge|lead|lesson|own-bots\/agent|review|review-choice|split|talk)(\/|$)/.test(
        path,
      );
    assert.equal(response.status, own ? 401 : 403, method + " " + path);
    await response.body?.cancel();
  }
  assert.equal((await s.ask(undefined, "x".repeat(43))).status, 401);
  await s.answer(approval);
  // The same answer again is a retry, and another one is refused.
  const { version } = (await s.detail()).now!;
  assert.equal((await s.ask({ version, ...approval })).status, 200);
  assert.equal((await s.ask({ version, ...question })).status, 409);
});

test("A restart starts no second reader and no second builder", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.restart();
  await s.look();
  assert.equal(readers(s).length, 1);
  await s.answer(approval);
  await s.restart();
  await s.look();
  assert.equal(s.builds().length, 1);
  await s.restart();
  await s.look();
  assert.equal(s.builds().length, 1);
  assert.equal((await s.one()).state.kind, "approved");
});

test("The Chief of Staff and the builder wait for a place, like other work", async (t) => {
  const s = await approving(t);
  await s.limit({ type: "mac", running: 1 });
  // Another planned agent has the only place.
  const planned = await s.plan("earlier", {
    ...s.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  s.end("earlier");
  await s.observe();
  await s.start();
  s.write(plan());
  s.rest();
  await s.look();
  assert.equal(readers(s).length, 0);
  assert.match((await s.one()).note!, /1 agent/);
  assert.equal((await s.one()).decides, "lead");
  s.end(s.agent(planned.requestId));
  await s.look();
  assert.equal(readers(s).length, 1);
  await s.post("plans", { type: "pause", paused: true });
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 0);
  assert.ok((await s.one()).starting);
  await s.post("plans", { type: "pause", paused: false });
  await s.look();
  assert.equal(s.builds().length, 1);
});

test("The owner asks for changes in the page, and the designer gets their words", async (t) => {
  const s = await approving(t);
  await choose(s, "you");
  await s.start();
  s.write(plan());
  s.rest();
  await s.look();
  const { version } = (await s.detail()).now!;
  const request = {
    ...{ type: "change", id: s.ids.design, requestId: uuid(90) },
    ...{ version, text: "Use the list that exists." },
  };
  refused(
    await s.send({ ...request, version: "0".repeat(64) }),
    409,
    /changed since/,
  );
  assert.equal((await s.send(request)).status, 200);
  assert.equal((await s.send(request)).status, 200);
  assert.equal(s.state.sent.length, 1);
  assert.match(s.said(0)!, /The owner read your design/);
  assert.match(s.said(0)!, /> Use the list that exists\./);
  await s.redraw(plan("Use the list."));
  assert.equal((await s.one()).state.kind, "review");
  assert.equal(s.builds().length, 0);
});

// Until the builder says that its design cannot work.
async function building(...given: Parameters<typeof approving>) {
  const s = await approving(...given);
  await s.reading();
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
  return s;
}

test("A design that cannot work goes back, and the same builder gets the new version", async (t) => {
  const s = await building(t);
  s.stops("I looked at it.\n\n" + stuck);
  await s.look();
  assert.match(s.said(0)!, /bot that builds your design stopped/);
  assert.match(s.said(0)!, /> the table has no such column\./);
  assert.equal((await s.one()).state.kind, "working");
  assert.equal(await s.at(), "waiting code");
  // Another version needs another approval.
  await s.redraw(plan("Add the column first."));
  assert.equal(readers(s).length, 2);
  const read = await s.answer(approval);
  assert.equal(
    read.earlier.theBuilderSaidThatItCannotWork[0].reason,
    "the table has no such column.",
  );
  await s.look();
  const builder = s.agent(s.ids.build);
  assert.match(s.said(0, builder)!, /has a new version/);
  assert.doesNotMatch(s.said(0, builder)!, /Work in this order/);
  assert.equal(s.builds().length, 1);
  assert.match(s.builds()[0].prompt, /^Build the approved/);
  assert.equal((await s.one()).state.kind, "approved");
  assert.equal(
    (await s.detail()).approved!.text,
    plan("Add the column first."),
  );
  // Then the work goes on as after any code.
  s.stops("It works now.");
  await s.look();
  assert.equal(s.state.sent.filter((m) => m.id === builder).length, 1);
  assert.notEqual((await s.run()).state.kind, "ready");
});

test("A builder can say that nothing has to change, also after a new version of its design", async (t) => {
  const s = await building(t);
  s.services.readTaskToClose = async () => ({
    ...{ digest: "", open: true, reopened: false },
  });
  const [{ prompt }] = s.builds();
  s.stops(stuck);
  await s.look();
  await s.redraw(plan("Check it first."));
  await s.answer(approval);
  await s.look();
  const builder = s.agent(s.ids.build);
  s.set(builder, { status: "running" });
  s.state.answers[builder] = "Nothing has to change.";
  const result = { answer: "finished", result: "The code already does it." };
  const answer = await ask(s, result, keyOf(prompt), endPath);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  s.end(builder);
  s.pass(5);
  await s.look();
  // The Chief of Staff that approved the design checks the result, in the same conversation.
  const [check] = s.state.asked.filter((a) => a.prompt.includes(judgePath));
  assert.ok(check, JSON.stringify((await s.read()).completions));
  assert.equal(check.id, readers(s).at(-1)!.id);
});

test("A builder brings its design back twice at most, then the task needs the owner", async (t) => {
  const s = await building(t);
  for (const n of [1, 2]) {
    s.stops(stuck);
    await s.look();
    await s.redraw(plan("Version " + n));
    await s.answer(approval);
    await s.look();
    assert.equal(s.said(n - 1, s.agent(s.ids.build)) !== undefined, true);
  }
  s.stops(stuck);
  await s.look();
  assert.equal(s.said(2), undefined);
  const { state } = await s.run();
  assert.ok(state.kind !== "waiting" || state.you, JSON.stringify(state));
  assert.match(JSON.stringify(state), /design cannot work/);
  // Nobody else answers it.
  assert.ok(!s.state.asked.some((a) => a.prompt.includes("/api/blocked")));
});

test("When the designer cannot get the message, the task needs the owner at once", async (t) => {
  const s = await building(t);
  s.state.agents = s.state.agents.filter((a) => a.id !== s.agent(s.ids.design));
  s.stops(stuck);
  await s.look();
  const { state } = await s.run();
  assert.ok(state.kind !== "waiting" || state.you, JSON.stringify(state));
  assert.match(JSON.stringify(state), /design cannot work/);
});

test("A designer that changes nothing does not bring the builder back", async (t) => {
  const s = await building(t);
  s.stops(stuck);
  await s.look();
  s.rest();
  await s.look();
  assert.equal(readers(s).length, 1);
  assert.equal(s.said(0, s.agent(s.ids.build)), undefined);
  assert.match(JSON.stringify((await s.run()).state), /without a change/);
});

test("Once the pull request is open, its builder does not bring the design back", async (t) => {
  const s = await building(t);
  memory.commit(s.tree, "Build");
  s.end(s.agent(s.ids.build));
  await s.observe();
  s.end(s.agent(s.ids.build));
  s.openPull({ requestId: s.ids.build } as ApprovedLaunch);
  s.state.listed = true;
  await s.look();
  assert.ok((await s.run()).pull);
  // Its later turns are about the pull request.
  s.stops(stuck);
  await s.look();
  assert.equal(s.said(0), undefined);
  assert.equal((await s.one()).returns, undefined);
});

test("A new version that changed before the builder got it needs its own approval", async (t) => {
  const s = await building(t);
  s.stops(stuck);
  await s.look();
  await s.redraw(plan("Add the column first."));
  await s.answer(approval);
  // The message to the builder waits.
  await s.post("plans", { type: "pause", paused: true });
  await s.look();
  const builder = s.agent(s.ids.build);
  assert.equal(s.said(0, builder), undefined);
  s.write(plan("Nobody read this."));
  await s.post("plans", { type: "pause", paused: false });
  await s.look();
  assert.equal(s.said(0, builder), undefined);
  assert.equal(readers(s).length, 3);
  await s.answer(approval);
  await s.look();
  assert.match(s.said(0, builder)!, /has a new version/);
  assert.equal((await s.detail()).approved!.text, plan("Nobody read this."));
});

test("The work goes on when the owner answers a stuck builder in its tool", async (t) => {
  const s = await building(t);
  s.state.agents = s.state.agents.filter((a) => a.id !== s.agent(s.ids.design));
  s.stops(stuck);
  await s.look();
  assert.match(JSON.stringify((await s.run()).state), /cannot work/);
  memory.commit(s.tree, "Build");
  s.stops("The column exists now.");
  await s.look();
  await s.look();
  assert.doesNotMatch(JSON.stringify((await s.run()).state), /cannot work/);
  assert.notEqual(await s.at(), "waiting code");
});

test("A message that the builder did not confirm does not bring its old answer back", async (t) => {
  const s = await building(t);
  s.stops(stuck);
  await s.look();
  await s.redraw(plan("Add the column first."));
  await s.answer(approval);
  s.state.answer = () => Promise.reject(Error("private"));
  await s.look();
  s.state.answer = undefined;
  await s.look();
  assert.equal((await s.one()).returns!.length, 1);
  assert.equal(s.said(1), undefined);
});

test("The owner can stop the change of a design, and then answers its builder", async (t) => {
  const s = await building(t);
  s.stops(stuck);
  await s.look();
  assert.equal((await s.one()).state.kind, "working");
  const stopped = await s.send({ type: "stop", id: s.ids.design });
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  await s.redraw(plan("Too late."));
  assert.equal(readers(s).length, 1);
  assert.equal(s.said(0, s.agent(s.ids.build)), undefined);
  assert.equal((await s.detail()).approved!.text, plan());
  assert.match(
    JSON.stringify((await s.run()).state),
    /cannot work.*You stopped the change/,
  );
});

test("A design that nobody can change leaves its task at the code, and no Chief of Staff asks", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.observe();
  assert.equal((await s.approve()).status, 200);
  const builder = s.agent(s.ids.build);
  s.state.agents = s.state.agents.filter((a) => a.id !== s.agent(s.ids.design));
  s.state.answers[builder] = stuck;
  s.end(builder);
  await s.observe();
  await s.observe();
  const [run] = (await s.read()).workflows!.runs;
  assert.ok(run.state.kind === "waiting" && run.state.you);
  assert.equal(run.state.step, "code");
  assert.doesNotMatch(JSON.stringify(await s.news()), /workflow-asks/);
  assert.ok((await s.news()).includes("workflow-stopped"));
});

for (const [name, past] of [
  [
    "whose workflow is over",
    (s: Approving) =>
      s.sql(
        "UPDATE workflowRuns SET record = json_set(record, '$.dismissed', json('true'))",
      ),
  ],
  [
    "whose worktree is gone",
    (s: Approving) => {
      s.sql("DELETE FROM workflowRuns");
      rmSync(s.tree, { recursive: true });
    },
  ],
] as const)
  test(`A design ${name} does not make Ducky list the agents`, async (t) => {
    const s = await building(t);
    let lists = 0;
    for (const tool of s.services.orchestrators) {
      const { inventory } = tool;
      tool.inventory = () => {
        lists++;
        return inventory();
      };
    }
    // As on the Mac of the owner, where a page made the list just before.
    s.services.shared = true;
    const listed = async () => {
      await s.restart();
      await s.get("snapshot?now");
      lists = 0;
      await s.observe();
      return lists;
    };
    assert.ok(await listed());
    past(s);
    // Ducky lists the agents until it saw the builder at rest.
    s.stops("It works now.");
    await s.look();
    assert.equal(await listed(), 0);
  });

test("Words about the rule itself bring nothing back", async (t) => {
  const s = await building(t);
  s.stops(`I did not need to write "${cannotWork}" at all.`);
  await s.look();
  assert.equal(s.said(0), undefined);
});

const copy = "copy.sqlite";

for (const tried of [false, true])
  test(`A restore loses no approved design, and starts no second builder${tried ? ", also after an update that failed" : ""}`, async (t) => {
    const s = await approving(t);
    await s.reading();
    backUp(s.dbPath, copy);
    await s.answer(approval);
    await s.observe();
    await s.observe();
    assert.equal(s.builds().length, 1);
    const asked = readers(s).length;
    await s.restart(() => void restore(s.dbPath, copy, { tried }));
    await s.observe();
    await s.observe();
    assert.equal(s.builds().length, 1);
    assert.equal(readers(s).length, asked);
    // Of an update that failed, only the starts count. The owner decides again, once the
    // builder that they protect has ended.
    if (tried) {
      s.end(s.agent(s.ids.build));
      assert.equal((await s.approve()).status, 200);
    }
    assert.equal(s.builds().length, 1);
    assert.equal((await s.one()).state.kind, "approved");
    assert.equal((await s.detail()).approved!.text, plan());
  });

test("After a restore, the owner still approves the designs that they kept for themselves", async (t) => {
  const s = await approving(t);
  backUp(s.dbPath, copy);
  await choose(s, "you");
  await s.start();
  await s.restart(() => void restore(s.dbPath, copy));
  await s.observe();
  assert.equal((await s.read()).workflows!.approving![0].by, "you");
});

test("While nobody can read how the builder ended, its work waits for some minutes", async (t) => {
  const s = await approving(t, { settings: { openPR: true } });
  await s.reading();
  await s.answer(approval);
  await s.observe();
  await s.observe();
  const id = s.agent(s.ids.build);
  delete s.state.answers[id];
  memory.commit(s.tree, "Build");
  s.end(id);
  await s.observe();
  await s.observe();
  assert.equal(await s.at(), "waiting code");
  assert.match(
    await noteOf(s as unknown as World),
    /cannot read the last answer/,
  );
  s.pass(11);
  await s.observe();
  await s.observe();
  assert.equal(await s.at(), "waiting open");
});

test("A task that the owner starts without a design keeps why", async (t) => {
  const s = await approving(t);
  const why = "You started this task without a design.";
  const launch = s.approved({ undesigned: why } as never);
  await s.launch(launch);
  const [run] = (await s.read()).workflows!.runs;
  assert.equal(run.undesigned, why);
  assert.deepEqual(await s.shown(), []);
  assert.equal(unfilled(s.state.started.at(-1)!.prompt), launch.prompt);
});

test("A task that started keeps its steps when the workflow changes", async (t) => {
  const s = await approving(t);
  await s.reading();
  const workflow = { ...s.workflow, design: undefined, review: undefined };
  assert.equal(
    (await s.post("workflows", { type: "save", workflow })).status,
    200,
  );
  await s.answer(approval);
  await s.observe();
  await s.observe();
  assert.equal(s.builds().length, 1);
  assert.equal((await s.one()).state.kind, "approved");
});
