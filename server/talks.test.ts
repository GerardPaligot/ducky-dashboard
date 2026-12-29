import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { type ShownTalk } from "../shared/schema/talks.ts";
import { talkPath } from "../shared/talks.ts";
import {
  answer,
  ask,
  back,
  checkers,
  checking,
  lastState,
  merge,
  pushes,
  question,
  setMerger,
  verdictOf,
  written,
} from "./final.fixture.ts";
import { studio } from "./designs.fixture.ts";
import {
  answer as answerBlocked,
  looks,
  setAnswerer,
} from "./unblock.fixture.ts";
import {
  automatic,
  lead,
  noteOf,
  review,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// The key of the conversation comes first in each message of Ducky.
const keyIn = (prompt: string) => /Bearer ([\w-]{43})"/.exec(prompt)![1];

const keyOf = (w: World) =>
  keyIn((w.state.asked.at(-1) ?? w.state.talks.at(-1)!).prompt);

const read = (w: World, path = "", key = keyOf(w)) =>
  ask(w, undefined, key, talkPath + path);

let words = 0;
const act = (w: World, action: object, key = keyOf(w)) =>
  ask(w, { once: `word-${words++}`, ...action }, key, talkPath);

const shown = async (w: World): Promise<ShownTalk> =>
  (await w.read()).talks!.at(-1)!;

const actionsOf = async (w: World) => (await shown(w)).actions.map((a) => a.do);

// The owner writes there, does this in that turn, and the turn ends.
async function asOwner<T>(w: World, work: () => Promise<T>) {
  const agent = w.talk();
  const result = await work();
  w.end(agent);
  return result;
}

// The final check asks the owner something, and its turn ended.
async function asking(...given: Parameters<typeof checking>) {
  const w = await checking(...given);
  await answer(w, question);
  await w.observe();
  assert.equal(await w.at(), "ready");
  return w;
}

test("A task with a final check gets one conversation, after the agent that writes the code", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  let before: number | undefined;
  w.state.opening = () => (before = w.state.started.length);
  const request = await w.launch();
  await w.observe();
  await w.observe();
  assert.equal(before, 1);
  assert.equal(w.state.talks.length, 1);
  const [{ prompt, requestId }] = w.state.talks;
  assert.match(prompt, /Read GitHub issue \S+\/issues\/1 with gh/);
  assert.match(prompt, /what you will check at the end\. Then end your turn/);
  assert.match(prompt, /Be brief\./);
  const { assignments } = await w.read();
  const launch = assignments!.find((a) => a.requestId === requestId)!;
  assert.equal(launch.profile, "task-lead");
  // In the worktree of the task.
  assert.equal(launch.workspaceId, join(w.trees, request.requestId));
  const { state, work, taskId } = await shown(w);
  assert.deepEqual([state.kind, work], ["open", request.requestId]);
  assert.equal(taskId, "example/app#1");
  // While it waits, nobody writes there.
  for (let n = 0; n < 3; n++) {
    w.pass(30);
    await w.observe();
  }
  assert.equal(w.state.talks.length, 1);
  assert.deepEqual(w.state.asked, []);
});

const addChief = (w: World) => {
  w.bots.push({ ...w.bots[0], id: lead, name: "Boss", kind: "chief" });
  return w.post("bots", { type: "save", bots: w.bots });
};

test("Without a final check, a task has a conversation only when the owner asks", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  const { requestId: work } = await w.launch();
  await w.observe();
  assert.deepEqual(w.state.talks, []);
  const start = { work, id: crypto.randomUUID() };
  // This project has nobody for it.
  const none = await w.post("talks", start);
  assert.equal(none.status, 409);
  assert.match(none.body.error, /Chief of Staff/);
  await addChief(w);
  assert.deepEqual(await w.post("talks", start), {
    status: 200,
    body: { ok: true },
  });
  assert.equal(w.state.talks.length, 1);
  assert.equal((await shown(w)).state.kind, "open");
  // A second click starts nothing, and the page of before cannot start another one.
  assert.equal((await w.post("talks", start)).status, 200);
  const other = { work, id: crypto.randomUUID() };
  assert.equal((await w.post("talks", other)).status, 409);
  assert.equal(
    (await w.post("talks", { ...other, replaces: start.id })).status,
    409,
  );
  assert.equal(w.state.talks.length, 1);
  // It can act there as in any other one.
  const { status } = await asOwner(w, () => act(w, { do: "stop" }));
  assert.equal(status, 200);
  assert.equal((await w.run()).dismissed !== undefined, true);
});

test("A task without a workflow has a conversation that only reads", async (t) => {
  const w = await world(t, { ...automatic, final: lead });
  const { requestId: work } = await w.launch({
    ...w.approved(),
    workflow: undefined,
  });
  await w.observe();
  assert.deepEqual(w.state.talks, []);
  const id = crypto.randomUUID();
  assert.equal((await w.post("talks", { work, id })).status, 200);
  await asOwner(w, async () => {
    const { body } = await read(w);
    assert.match(body.workflow, /follows no workflow/);
    assert.equal(body.agents.length, 1);
    const refused = await act(w, { do: "stop" });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /follows no workflow/);
  });
});

test("Without a workflow, the conversation ends with a merge or with the next work on the task", async (t) => {
  const w = await world(t, { ...automatic, final: lead });
  const alone = () => ({ ...w.approved(), workflow: undefined });
  const start = async () => {
    const { requestId: work } = await w.launch(alone());
    await w.post("talks", { work, id: crypto.randomUUID() });
    w.end(w.agent(work));
    return keyIn(w.state.talks.at(-1)!.prompt);
  };
  const first = await start();
  w.talk();
  assert.equal((await read(w, "", first)).status, 200);
  w.end(w.agent(w.state.talks[0].requestId));
  const second = await start();
  assert.equal((await read(w, "", first)).status, 401);
  w.talk();
  assert.equal((await read(w, "", second)).status, 200);
  const { readOutcomes } = w.services;
  const states = ["MERGED", "OPEN"];
  w.services.readOutcomes = (repository, branches) =>
    new Map(
      branches.map((branch) => [
        branch,
        Promise.resolve(
          states.map((state, i) => ({
            ...{ number: 7 + i, state },
            url: "https://github.com/example/app/pull/" + (7 + i),
          })),
        ),
      ]),
    ) as ReturnType<typeof readOutcomes>;
  await w.restart();
  // Its agent opened another pull request after the merge.
  assert.equal((await read(w, "", second)).status, 200);
  states.pop();
  assert.equal((await read(w, "", second)).status, 401);
  const author = w.agent(w.state.started.at(-1)!.requestId);
  assert.equal((await read(w, "/answers/" + author, second)).status, 401);
});

// The conversation of a task without a workflow, whose agent opened a pull request.
async function withoutWorkflow(t: TestContext) {
  const w = await world(t, { ...automatic, final: lead });
  const request = { ...w.approved(), workflow: undefined };
  await w.launch(request);
  const start = (replaces?: string) => {
    const id = crypto.randomUUID();
    return w.post("talks", { work: request.requestId, id, replaces });
  };
  assert.equal((await start()).status, 200);
  w.end(w.agent(w.state.talks[0].requestId));
  w.write(request);
  w.openPull(request, { mine: true });
  // Ducky sees the end of the first turn.
  await w.observe();
  return Object.assign(w, { start });
}

test("Without a workflow, the page and the owner also see that the task was merged", async (t) => {
  const w = await withoutWorkflow(t);
  assert.deepEqual((await shown(w)).state, { kind: "open" });
  w.state.pullState = "MERGED";
  w.pass(10);
  assert.deepEqual((await shown(w)).state, { kind: "over" });
  // It is over for good, so GitHub is not asked again.
  w.state.githubDown = true;
  w.talk();
  assert.equal((await read(w)).status, 401);
  const refused = await w.start();
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^This task is over/);
  assert.equal(w.state.talks.length, 1);
});

test("Nobody starts a conversation about merged work, also when the page did not see the merge", async (t) => {
  const w = await withoutWorkflow(t);
  const agent = w.agent(w.state.talks[0].requestId);
  w.state.agents = w.state.agents.filter((a) => a.id !== agent);
  w.pass(30);
  const { id: replaces, state } = await shown(w);
  assert.equal(state.kind, "gone");
  w.pass(10);
  w.state.githubDown = true;
  const unread = await w.start(replaces);
  assert.equal(unread.status, 502);
  assert.match(unread.body.error, /could not check on GitHub/);
  w.state.githubDown = false;
  w.state.pullState = "MERGED";
  assert.equal((await w.start(replaces)).status, 409);
  // It is over for good.
  w.pass(10);
  w.state.githubDown = true;
  assert.equal((await w.start()).status, 409);
  assert.equal(w.state.talks.length, 1);
});

test("Without a workflow, the key opens nothing while GitHub does not say if the task is over", async (t) => {
  const w = await withoutWorkflow(t);
  w.talk();
  w.state.githubDown = true;
  const { status, body } = await read(w);
  assert.equal(status, 502);
  assert.match(body.error, /could not check on GitHub/);
  w.state.githubDown = false;
  assert.equal((await read(w)).status, 200);
});

test("A conversation at rest makes Ducky list no agents", async (t) => {
  const w = await withoutWorkflow(t);
  const tool = w.services.orchestrators.find((o) => o.id === "paseo")!;
  const { inventory } = tool;
  let listed = 0;
  tool.inventory = () => {
    listed++;
    return inventory();
  };
  await w.observe();
  const alone = listed;
  w.sql(
    "UPDATE assignments SET record = json_remove(record, '$.ended') WHERE requestId = ?",
    w.state.talks[0].requestId,
  );
  listed = 0;
  await w.observe();
  assert.equal(listed, alone + 1);
});

// Another agent has the only place, so the conversation of a new task waits.
async function held(t: TestContext) {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await w.limit({ type: "mac", running: 1 });
  const other = w.approved({ taskId: "example/app#2" });
  await w.plan("earlier", { ...other, workflow: undefined });
  w.end("earlier");
  await w.observe();
  const { requestId: work } = await w.launch();
  await w.observe();
  assert.equal(w.state.talks.length, 0);
  const { id, state } = await shown(w);
  assert.deepEqual(state, { kind: "waiting" });
  return Object.assign(w, {
    ...{ id, other: w.agent(w.state.started[0].requestId) },
    start: () =>
      w.post("talks", { work, id: crypto.randomUUID(), replaces: id }),
  });
}

test("A conversation that waits for a place says so, and Ducky starts it by itself", async (t) => {
  const w = await held(t);
  // The owner cannot start a second one meanwhile.
  assert.equal((await w.start()).status, 409);
  w.end(w.other);
  await w.observe();
  assert.equal(w.state.talks.length, 1);
  assert.equal((await shown(w)).id, w.id);
});

test("One that Ducky does not start any more leaves it to the owner", async (t) => {
  const w = await held(t);
  w.sql(
    `UPDATE workflowRuns SET record = json_set(record, '$.state', json(?))`,
    JSON.stringify({
      ...{ kind: "stopped", step: "code", reason: "The agent failed." },
      at: new Date().toISOString(),
    }),
  );
  assert.deepEqual((await shown(w)).state, {
    ...{ kind: "failed", reason: "Ducky does not start it by itself now." },
  });
  assert.equal((await w.start()).status, 200);
  assert.equal(w.state.talks.length, 1);
});

test("A conversation that cannot start holds nothing back, and starts when Ducky needs it", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  const request = await w.launch();
  w.state.accounts = false;
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 0);
  assert.equal((await shown(w)).state.kind, "failed");
  assert.equal(await w.at(), "waiting code");
  w.state.accounts = true;
  // Nothing needs it yet.
  await w.observe();
  assert.equal(w.state.talks.length, 0);
  w.write(request);
  w.openPull(request, { ci: "passed", mine: true, conflicts: false });
  w.pull({ unresolved: 0, mergeState: "allowed" });
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 1);
  assert.equal(checkers(w).length, 1);
});

test("A task from before the conversations gets its own at its next final check", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  const request = await w.launch();
  w.sql("UPDATE workflowRuns SET record = json_remove(record, '$.talks')");
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 0);
  w.write(request);
  w.openPull(request, { ci: "passed", mine: true, conflicts: false });
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 1);
  assert.equal(checkers(w).length, 1);
});

test("A look and two checks are messages in one conversation, with the facts of now", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  await setAnswerer(w, "lead");
  const request = await w.launch();
  const author = w.agent(request.requestId);
  await w.observe();
  // It is blocked: it ends without a commit. The first time, Ducky starts it again.
  for (let n = 0; n < 2; n++) {
    w.state.answers[author] = "Which database do you want?";
    w.end(author);
    w.pass(3);
    await w.observe();
  }
  assert.equal(looks(w).length, 1, JSON.stringify((await w.run()).state));
  await answerBlocked(w);
  await w.observe();
  assert.match(w.state.sent.at(-1)!.prompt, /Run them again\./);
  w.write(request);
  w.openPull(request, { ci: "passed", mine: true, conflicts: false });
  w.pull({ unresolved: 0, mergeState: "allowed" });
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  await answer(w, { ...back, reason: "The list has no test." });
  await w.observe();
  assert.match(w.state.sent.at(-1)!.prompt, /The list has no test\./);
  w.end(author);
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const [first, second] = checkers(w);
  assert.equal(new Set(w.state.asked.map((a) => a.id)).size, 1);
  assert.equal(w.state.talks.length, 1);
  // The second one is about the new commit, and has nothing of the first to believe.
  assert.ok(second.prompt.includes(w.state.pull!.headRefOid!));
  assert.ok(!first.prompt.includes(w.state.pull!.headRefOid!));
  assert.match(second.prompt, /proves nothing, also when it was you/);
  assert.match(second.prompt, /Read the whole change against origin\/main/);
  const { body } = await ask(w);
  assert.equal(body.pullRequest.commit, w.state.pull!.headRefOid);
  assert.equal(body.earlierAnswers[0].reason, "The list has no test.");
  await answer(w, merge);
  await w.observe();
  assert.equal(await lastState(w), "merged");
  assert.equal(w.state.started.length, 1);
});

test("Ducky waits while the owner talks there, and the task says so", async (t) => {
  const w = await written(t, { pull: { ci: "pending" } });
  await w.observe();
  const agent = w.talk();
  w.pull({ ci: "passed" });
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 0);
  assert.equal(await w.at(), "waiting final");
  assert.match(await noteOf(w), /^You talk with the Chief of Staff now\./);
  assert.deepEqual((await shown(w)).state, { kind: "working", for: "you" });
  w.end(agent);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.deepEqual((await shown(w)).state, { kind: "working", for: "ducky" });
});

test("The task says that its check waits for the first turn there", async (t) => {
  const w = await written(t);
  // Its first turn goes on.
  const [{ requestId }] = w.state.talks;
  w.sql(
    "UPDATE assignments SET record = json_remove(record, '$.ended') WHERE requestId = ?",
    requestId,
  );
  w.set(w.agent(requestId), { status: "running" });
  await w.observe();
  assert.equal(checkers(w).length, 0);
  assert.match(await noteOf(w), /^The Chief of Staff reads the task first\./);
  w.end(w.agent(requestId));
  await w.observe();
  assert.equal(checkers(w).length, 1);
});

test("A conversation that is gone gets a successor that knows the earlier answers", async (t) => {
  const w = await asking(t);
  const [old] = w.state.talks;
  const oldKey = keyOf(w);
  const { id, checks } = await w.run();
  const recheck = await w.post("workflows", {
    ...{ type: "recheck", id, check: checks![0].requestId },
    text: "Keep the rows.",
  });
  assert.equal(recheck.status, 200);
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(old.requestId),
  );
  w.pass(30);
  // A page that does not show the earlier one starts nothing.
  const start = { work: id, id: crypto.randomUUID() };
  assert.equal((await w.post("talks", start)).status, 409);
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 2);
  assert.equal(checkers(w).length, 2);
  assert.equal(checkers(w)[1].id, w.agent(w.state.talks[1].requestId));
  assert.match(checkers(w)[1].prompt, /> Keep the rows\./);
  const { body } = await ask(w);
  assert.equal(body.earlierAnswers[0].question, question.question);
  assert.match((await shown(w)).after!, /no longer in Paseo/);
  // The key of the earlier one opens nothing.
  assert.equal((await read(w, "", oldKey)).status, 401);
  await w.observe();
  assert.equal(w.state.talks.length, 2);
  // This one got its message, so it can have a successor too.
  await answer(w, question);
  await w.observe();
  const { status, body: said } = await asOwner(w, () =>
    act(w, { do: "check" }),
  );
  assert.equal(status, 200, JSON.stringify([said, (await w.run()).state]));
  w.state.agents = w.state.agents.filter((a) => a.id !== checkers(w)[1].id);
  w.pass(30);
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 3);
  assert.equal(checkers(w).length, 3);
});

test("A successor can choose a word that the earlier conversation used", async (t) => {
  const w = await asking(t);
  const again = () =>
    asOwner(w, () => act(w, { do: "check", once: "check-1" }));
  assert.equal((await again()).status, 200);
  const [old] = w.state.talks;
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(old.requestId),
  );
  w.pass(30);
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 2);
  assert.equal(checkers(w).length, 2);
  await answer(w, question);
  await w.observe();
  assert.equal((await again()).status, 200);
  await w.observe();
  assert.equal(checkers(w).length, 3);
  assert.deepEqual(await actionsOf(w), ["check", "check"]);
});

test("A turn of the owner that failed loses no conversation", async (t) => {
  const w = await asking(t);
  await asOwner(w, () => act(w, { do: "check" }));
  w.set(w.agent(w.state.talks[0].requestId), { status: "failed" });
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 1);
  assert.equal(checkers(w).length, 2);
});

test("A turn of the owner that failed before the first check loses no conversation", async (t) => {
  const w = await written(t, { pull: { ci: "pending" } });
  await w.observe();
  w.end(w.talk(), { status: "failed" });
  await w.observe();
  w.pull({ ci: "passed" });
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 1);
  assert.equal(checkers(w).length, 1);
});

// Nothing works there: each turn of a conversation fails.
async function failsFor(w: World, looks: number) {
  for (let n = 0; n < looks; n++) {
    for (const { requestId } of w.state.talks) {
      const id = w.agent(requestId);
      const { status } = w.state.agents.find((a) => a.id === id)!;
      if (status !== "failed") w.end(id, { status: "failed" });
    }
    w.pass(6);
    await w.observe();
  }
}

test("When every turn fails, a final check asks the owner after two conversations", async (t) => {
  const w = await written(t);
  await failsFor(w, 12);
  assert.match(await lastState(w), /^asks: The final check gave no answer/);
  assert.equal(w.state.talks.length, 2);
  assert.equal(checkers(w).length, 2);
});

test("When every turn fails, a look at a blocked agent asks the owner", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await setAnswerer(w, "lead");
  const request = await w.launch();
  await w.observe();
  await failsFor(w, 1);
  const author = w.agent(request.requestId);
  for (let n = 0; n < 2; n++) {
    w.state.answers[author] = "Which database do you want?";
    w.end(author);
    w.pass(3);
    await w.observe();
  }
  await failsFor(w, 12);
  assert.match(await noteOf(w), /The Chief of Staff gave no answer/);
  assert.equal(w.state.talks.length, 1);
  assert.equal(looks(w).length, 1);
});

test("A conversation that is lost twice before any message leaves it to the owner, who can try again", async (t) => {
  const w = await written(t);
  const vanish = async () => {
    const own = w.state.talks.map((s) => w.agent(s.requestId));
    w.state.agents = w.state.agents.filter((a) => !own.includes(a.id));
    w.pass(30);
    await w.observe();
  };
  for (let n = 0; n < 6; n++) await vanish();
  assert.equal(w.state.talks.length, 2);
  assert.match(
    await lastState(w),
    /^asks: The final check did not start\. .*no longer in Paseo/,
  );
  const { id, checks } = await w.run();
  const check = checks!.at(-1)!.requestId;
  await w.post("workflows", { type: "recheck", id, check });
  await w.observe();
  await w.observe();
  assert.equal(w.state.talks.length, 3);
  assert.equal(checkers(w).length, 1);
});

test("After a restart, Ducky waits for the answer to its message and repeats nothing", async (t) => {
  const w = await checking(t);
  await w.restart();
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.equal(w.state.talks.length, 1);
  await answer(w, merge);
  await w.restart();
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The author gets its message while the owner talks", async (t) => {
  const w = await checking(t);
  await answer(w, back);
  w.talk();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /The final check says:/);
});

test("A reviewer and a planned agent start while the owner talks", async (t) => {
  const w = await world(t, {
    ...{ ...automatic, review: [uuid(2)], final: lead },
  });
  const request = await w.launch();
  await w.observe();
  // It ended its first turn before the owner writes.
  await w.observe();
  await w.limit({ type: "mac", running: 1 });
  w.talk();
  w.write(request);
  w.openPull(request);
  await w.observe();
  const reviewer = w.state.started.find(
    (s) => w.agent(s.requestId) === review(request),
  );
  assert.ok(reviewer, JSON.stringify((await w.run()).state));
});

test("What the owner writes before Ducky saw the end of its check is no work of Ducky", async (t) => {
  const w = await checking(t);
  await w.limit({ type: "mac", running: 1 });
  await answer(w, question);
  w.talk();
  await w.observe();
  assert.deepEqual((await shown(w)).state, { kind: "working", for: "you" });
  await w.plan("earlier");
  w.end("earlier");
  await w.observe();
  await w.observe();
  assert.equal(
    w.state.started.length,
    2,
    JSON.stringify((await w.read()).plans),
  );
});

// How much of each account is used.
const uses = (w: World, used: Record<string, number>) => {
  const at = new Date().toISOString();
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  w.state.quotas.paseo = Object.entries(used).map(([account, used]) => ({
    ...{ provider: "codex", account, at },
    windows: [{ kind: "session", used, resetsAt }],
  }));
};

for (const what of ["final check", "look"])
  test(`Only the account of its conversation holds back a ${what}`, async (t) => {
    const w = await world(t, { ...automatic, review: undefined, final: lead });
    w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
    await setMerger(w, "lead");
    if (what === "look") await setAnswerer(w, "lead");
    const request = await w.launch();
    await w.observe();
    // The conversation keeps its account. The next ones would start with another one.
    const talk = w.agent(w.state.talks[0].requestId);
    const { account } = w.state.agents.find((a) => a.id === talk)!;
    assert.equal(account, "codex");
    const other = { account: "other" };
    const bots = w.bots.map((b) => ({
      ...b,
      settings: { ...b.settings, ...other },
    }));
    await w.post("bots", { type: "save", bots });
    w.sql(
      "UPDATE workflowRuns SET record = json_set(record, '$.next.final.check.account', 'other')",
    );
    uses(w, { codex: 99, other: 1 });
    const asked = async () => {
      await w.observe();
      await w.observe();
      return w.state.asked.length;
    };
    if (what === "look") {
      const author = w.agent(request.requestId);
      w.state.answers[author] = "Which database do you want?";
      w.end(author);
      w.pass(3);
      await w.observe();
      w.end(author);
      w.pass(3);
    } else {
      w.write(request);
      w.openPull(request, { ci: "passed", mine: true, conflicts: false });
      w.pull({ unresolved: 0, mergeState: "allowed" });
    }
    assert.equal(await asked(), 0);
    w.pass(2);
    uses(w, { codex: 1, other: 99 });
    assert.equal(await asked(), 1, JSON.stringify((await w.run()).state));
  });

test("A look needs only the tool of its conversation", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await setAnswerer(w, "lead");
  const author = w.agent((await w.launch()).requestId);
  await w.observe();
  await w.observe();
  // The look waits for the owner, and then Orca stops.
  const talk = w.talk();
  w.state.answers[author] = "Which database do you want?";
  w.end(author);
  w.pass(3);
  await w.observe();
  assert.match(await noteOf(w), /^You talk with the Chief of Staff now\./);
  w.state.down.push("orca");
  w.end(talk);
  await w.observe();
  await w.observe();
  assert.equal(looks(w).length, 1, JSON.stringify((await w.run()).state));
});

test("Only a permission in the conversation needs the owner", async (t) => {
  const w = await asking(t);
  const talks = async () =>
    (await w.read()).activity!.filter((a) => a.item.startsWith("Agent:"));
  const before = (await talks()).length;
  const agent = w.talk();
  await w.observe();
  w.end(agent);
  await w.observe();
  assert.equal((await talks()).length, before);
  w.talk();
  w.set(agent, { status: "waiting" });
  await w.observe();
  const [news] = await talks();
  assert.deepEqual([news.kind, news.item], ["agent-waiting", "Agent:" + agent]);
  assert.deepEqual((await shown(w)).state, {
    ...{ kind: "working", for: "permission" },
  });
});

test("Nothing links the conversation to its task as an agent, or offers it for other work", async (t) => {
  const w = await asking(t);
  const id = w.agent(w.state.talks[0].requestId);
  const agent = (await w.read()).agents.find((a) => a.id === id)!;
  assert.equal(agent.chat, w.project.id);
  assert.equal(agent.talk, w.request.requestId);
  assert.ok(!agent.reusable);
  const { status, body } = await w.post("launch", {
    ...w.approved({ existingAgentId: id, account: undefined }),
    workflow: undefined,
  });
  assert.equal(status, 409, JSON.stringify(body));
});

test("The conversation reads the state of its task at any time, and the answers of its agents", async (t) => {
  const w = await written(t);
  const author = w.agent(w.request.requestId);
  w.state.answers[author] = "I added the tabs.";
  await asOwner(w, async () => {
    const { status, body } = await read(w);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.task.id, "example/app#1");
    assert.equal(body.workflow.state, "waiting");
    assert.ok(body.steps.length > 1);
    assert.equal(body.agents.length, 1);
    assert.deepEqual(body.doneInThisConversation, []);
    const { pathname } = new URL(body.agents[0].lastAnswer);
    const said = await ask(w, undefined, keyOf(w), pathname);
    assert.equal(said.body.text, "I added the tabs.");
    // Only of this task.
    const other = await read(w, "/answers/stranger");
    assert.equal(other.status, 404);
  });
});

test("The owner has their answer to the question sent, once", async (t) => {
  const w = await asking(t);
  await asOwner(w, async () => {
    const action = { do: "send", once: "send-1", message: "Keep the rows." };
    assert.equal((await act(w, action)).status, 200);
    // The agent lost the answer of Ducky, and sends the same again.
    assert.equal((await act(w, action)).status, 200);
    assert.equal((await act(w, { ...action, message: "No." })).status, 409);
  });
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /Keep the rows\./);
  const { actions } = await shown(w);
  assert.deepEqual(
    actions.map((a) => [a.do, a.text]),
    [["send", "Keep the rows."]],
  );
});

test("The owner asks for another check there", async (t) => {
  const w = await asking(t);
  const text = "Read the migration again.";
  const sent = await asOwner(w, () => act(w, { do: "check", message: text }));
  assert.equal(sent.status, 200);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(w.state.talks.length, 1);
  const { body } = await ask(w);
  // The words are those of the agent, so nothing says that the owner wrote them.
  const [then] = body.earlierAnswers[0].then;
  assert.equal(then.askedInTheConversation, text);
  assert.equal(then.fromTheOwner, undefined);
  assert.doesNotMatch(checkers(w)[1].prompt, /The owner says/);
  assert.deepEqual(await actionsOf(w), ["check"]);
});

test("The owner says that it can be merged, and Ducky merges after its own checks", async (t) => {
  const w = await asking(t);
  const verdict = verdictOf(w, { ...merge, reason: "The owner accepts it." });
  const { status, body } = await asOwner(w, () =>
    act(w, { do: "answer", answer: verdict }),
  );
  assert.equal(status, 200, JSON.stringify(body));
  // Its answer alone merges nothing.
  assert.equal(w.state.merges.length, 0);
  w.pull({ ci: "pending" });
  await w.observe();
  assert.equal(w.state.merges.length, 0);
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  // Nobody checked the same commit again.
  assert.equal(checkers(w).length, 1);
  // The owner decided this one, so it says nothing about how often they agree.
  const [{ alone, last, merge: merged }] = (await w.read()).workflows!.history!;
  assert.deepEqual([last.length, alone, merged], [2, 0, 0]);
});

// The owner accepts the work there, and its CI still runs.
async function accepted(t: TestContext) {
  const w = await asking(t);
  await asOwner(w, () => act(w, { do: "answer", answer: verdictOf(w, merge) }));
  w.pull({ ci: "pending" });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  return w;
}

// Ducky never merges it, and says why. The owner still can.
async function waitsForClick(w: World, why: RegExp) {
  w.pull({ ci: "passed" });
  await w.observe();
  assert.match(await lastState(w), why);
  assert.match(await lastState(w), /^asks: .* you confirm this merge yourself/);
  assert.equal(await w.at(), "ready");
  // What was read once does not count later.
  w.state.own = { task: true, pull: true };
  w.pass(30);
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  const { baseRefName: base, headRefOid: head, url } = w.state.pull!;
  const { projectId } = await w.run();
  const { status, body } = await w.post("merge", {
    ...{ projectId, url, head, base, method: "squash" },
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(w.state.merges.length, 1);
}

test("What the conversation accepts for a task from somebody else waits for a click", async (t) => {
  const w = await accepted(t);
  w.state.own.task = false;
  await waitsForClick(w, /Somebody else .* in the task\./);
});

test("What the conversation accepts waits for a click when somebody else commented since", async (t) => {
  const w = await accepted(t);
  w.state.own.pull = false;
  await waitsForClick(w, /Somebody else .* on the pull request\./);
});

test("What the conversation accepts waits for a click when Ducky cannot tell who wrote", async (t) => {
  for (const unread of ["task", "pull"] as const)
    await t.test(unread, async (t) => {
      const w = await accepted(t);
      w.state.own[unread] = undefined;
      await waitsForClick(w, /could not read who wrote/);
    });
});

test("What the conversation accepts is merged when the owner wrote everything", async (t) => {
  const w = await accepted(t);
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The answer of a final check is merged as before, whoever wrote the task", async (t) => {
  const w = await checking(t);
  w.state.own = { task: false, pull: false };
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Where the owner merges, the new answer waits for them", async (t) => {
  const w = await asking(t, { by: "you" });
  await asOwner(w, () => act(w, { do: "answer", answer: verdictOf(w, merge) }));
  await w.observe();
  await w.observe();
  assert.equal(w.state.merges.length, 0);
  assert.match(await lastState(w), /^merge/);
});

test("The new answer sends the work back", async (t) => {
  const w = await asking(t);
  await asOwner(w, () =>
    act(w, {
      do: "answer",
      answer: verdictOf(w, { ...back, reason: "Keep the old rows." }),
    }),
  );
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /Keep the old rows\./);
});

test("What the owner has sent back there does not count as one of Ducky", async (t) => {
  const w = await checking(t);
  const author = w.agent(w.request.requestId);
  for (let n = 0; n < 2; n++) {
    await answer(w, back);
    await w.observe();
    w.end(author);
    pushes(w);
    await w.observe();
  }
  assert.equal(w.state.sent.length, 2);
  await answer(w, question);
  await w.observe();
  await asOwner(w, () =>
    act(w, {
      do: "answer",
      answer: verdictOf(w, { ...back, reason: "Keep the old rows." }),
    }),
  );
  await w.observe();
  assert.equal(w.state.sent.length, 3, await lastState(w));
  assert.match(w.state.sent[2].prompt, /Keep the old rows\./);
});

test("Ducky keeps its own two after one that the owner asked for", async (t) => {
  const w = await asking(t);
  const author = w.agent(w.request.requestId);
  await asOwner(w, () => act(w, { do: "answer", answer: verdictOf(w, back) }));
  await w.observe();
  for (let n = 0; n < 2; n++) {
    w.end(author);
    pushes(w);
    await w.observe();
    await answer(w, back);
    await w.observe();
  }
  assert.equal(w.state.sent.length, 3, await lastState(w));
});

test("An answer about another commit is refused, and says why", async (t) => {
  const w = await asking(t);
  await asOwner(w, async () => {
    const old = verdictOf(w, merge);
    const other = { ...old, commit: "f".repeat(40) };
    const refused = await act(w, { do: "answer", answer: other });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /about the commit/);
    const asks = verdictOf(w, question);
    const none = await act(w, { do: "answer", answer: asks });
    assert.match(none.body.error, /The owner is here/);
    pushes(w);
    const { status, body } = await act(w, { do: "answer", answer: old });
    assert.equal(status, 409);
    assert.match(body.error, /another commit|changed/);
  });
  await w.observe();
  assert.equal(w.state.merges.length, 0);
  assert.deepEqual(await actionsOf(w), []);
});

test("Nothing that nobody checked is merged there", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  w.pull({ baseRefName: "develop" });
  await w.observe();
  assert.match(await lastState(w), /^asks: .*base branch changed/);
  const { status, body } = await asOwner(w, () =>
    act(w, { do: "answer", answer: verdictOf(w, merge) }),
  );
  assert.equal(status, 409);
  assert.match(body.error, /Ask for a new check/);
});

test("The owner starts again a check that gave no answer", async (t) => {
  const w = await checking(t, { by: "you" });
  w.end(w.agent(checkers(w)[0].requestId));
  w.pass(3);
  await w.observe();
  assert.match(await lastState(w), /^asks: The final check gave no answer/);
  const { status, body } = await asOwner(w, () => act(w, { do: "again" }));
  assert.equal(status, 200, JSON.stringify(body));
  await w.observe();
  assert.equal(checkers(w).length, 2);
});

test("The owner starts an agent again that failed twice", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await setMerger(w, "lead");
  const author = w.agent((await w.launch()).requestId);
  await w.observe();
  const fail = async () => {
    w.end(author, { status: "failed" });
    await w.observe();
  };
  await fail();
  assert.equal(w.state.sent.length, 1);
  await fail();
  assert.equal(await w.at(), "stopped code");
  // Resume only continues the workflow, which stops for the same reason.
  await asOwner(w, () => act(w, { do: "resume" }));
  await w.observe();
  assert.equal(await w.at(), "stopped code");
  assert.equal(w.state.sent.length, 1);
  const { status } = await asOwner(w, () => act(w, { do: "again" }));
  assert.equal(status, 200);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  const [, { id, prompt }] = w.state.sent;
  assert.equal(id, author);
  assert.match(
    prompt,
    /the owner asked for it:\n> The agent failed\. First look/,
  );
  assert.equal(await w.at(), "waiting code");
  // Once: the next failure is another one.
  await fail();
  assert.equal(w.state.sent.length, 3);
  assert.match(w.state.sent[2].prompt, /^Ducky starts you again/);
  await fail();
  assert.equal(w.state.sent.length, 3);
  assert.equal(await w.at(), "stopped code");
});

test("The owner starts an agent again where Ducky starts none by itself", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  const author = w.agent((await w.launch()).requestId);
  await w.observe();
  // While the message goes out, nothing is left that a crash could repeat.
  const left: unknown[] = [];
  w.state.answer = async () => {
    const db = new DatabaseSync(w.services.dbPath!);
    left.push(
      db.prepare("SELECT record ->> '$.again' AS a FROM workflowRuns").get()!.a,
    );
    db.close();
  };
  for (const sent of [0, 1]) {
    w.end(author, { status: "failed" });
    await w.observe();
    assert.equal(w.state.sent.length, sent);
    assert.equal(await w.at(), "stopped code");
    await asOwner(w, () => act(w, { do: "again" }));
    await w.observe();
    assert.equal(w.state.sent.length, sent + 1);
  }
  assert.deepEqual(left, [null, null]);
});

test("The owner starts a reviewer again that failed twice", async (t) => {
  const w = await world(t, { ...automatic, final: lead });
  await setMerger(w, "lead");
  const request = await w.launch();
  await w.observe();
  w.write(request);
  w.openPull(request, { mine: true });
  await w.observe();
  const reviewer = w.agent(w.state.started.at(-1)!.requestId);
  for (let n = 0; n < 2; n++) {
    w.end(reviewer, { status: "failed" });
    await w.observe();
  }
  assert.equal(await w.at(), "stopped review");
  const sent = w.state.sent.length;
  await asOwner(w, () => act(w, { do: "again" }));
  await w.observe();
  assert.equal(w.state.sent.length, sent + 1);
  const { id, prompt } = w.state.sent.at(-1)!;
  assert.equal(id, reviewer);
  assert.match(prompt, /the owner asked for it:\n> Bot 2: The agent failed/);
  assert.equal(await w.at(), "waiting review");
});

test("What the owner asked to start again waits for its tool, and is done once", async (t) => {
  // The owner opens the pull requests, so an agent without work leaves the task waiting.
  const w = await world(t, { openPR: false });
  await addChief(w);
  const { requestId: work } = await w.launch();
  const author = w.agent(work);
  await w.post("talks", { work, id: crypto.randomUUID() });
  w.end(w.agent(w.state.talks[0].requestId));
  w.end(author, { status: "failed" });
  await w.observe();
  assert.equal(await w.at(), "stopped code");
  await asOwner(w, () => act(w, { do: "again" }));
  w.end(author);
  w.pass(3);
  w.state.down = ["paseo"];
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  w.state.down = [];
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  for (let n = 0; n < 2; n++) {
    w.end(author);
    w.pass(3);
    await w.observe();
  }
  assert.equal(w.state.sent.length, 1);
  assert.equal(await w.at(), "waiting open");
});

test("What the owner asked to start again is forgotten once the task waits for them", async (t) => {
  const w = await world(t, { openPR: false });
  await addChief(w);
  const request = await w.launch();
  const author = w.agent(request.requestId);
  const start = { work: request.requestId, id: crypto.randomUUID() };
  await w.post("talks", start);
  w.end(w.agent(w.state.talks[0].requestId));
  w.end(author, { status: "failed" });
  await w.observe();
  await asOwner(w, () => act(w, { do: "again" }));
  w.write(request);
  w.pass(3);
  await w.observe();
  assert.equal(await noteOf(w), "Choose Open PR.");
  w.end(author, { status: "failed" });
  await w.observe();
  assert.equal(await w.at(), "stopped open");
  assert.equal(w.state.sent.length, 0);
});

test("What the owner asked to start again is forgotten once the step goes on", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  const request = await w.launch();
  const author = w.agent(request.requestId);
  await w.observe();
  w.end(author, { status: "failed" });
  await w.observe();
  await asOwner(w, () => act(w, { do: "again" }));
  // Its work is there after all.
  w.write(request);
  await w.observe();
  const sent = w.state.sent.length;
  w.end(author, { status: "failed" });
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "stopped open");
  assert.equal(w.state.sent.length, sent);
});

test("The owner resumes a workflow that stopped, and stops it", async (t) => {
  const w = await written(t);
  // Its author is gone, so the workflow stops.
  w.state.pull = undefined;
  w.sql(
    `UPDATE workflowRuns SET record = json_set(record, '$.state', json(?))`,
    JSON.stringify({
      ...{ kind: "stopped", step: "open", reason: "GitHub refused it." },
      at: new Date().toISOString(),
    }),
  );
  const agent = w.talk();
  assert.equal((await act(w, { do: "resume" })).status, 200);
  assert.equal((await w.run()).state.kind, "waiting");
  // Nothing is stopped any more.
  assert.equal((await act(w, { do: "resume" })).status, 409);
  assert.equal((await act(w, { do: "again" })).status, 409);
  const key = keyOf(w);
  assert.equal((await act(w, { do: "stop" })).status, 200);
  assert.ok((await w.run()).dismissed);
  // The task is over, and so is the key.
  assert.equal((await act(w, { do: "resume" }, key)).status, 401);
  assert.equal((await read(w, "", key)).status, 401);
  w.end(agent);
  // The owner can still read it.
  assert.equal((await shown(w)).state.kind, "over");
  assert.deepEqual(await actionsOf(w), ["resume", "stop"]);
  w.state.agents = w.state.agents.filter((a) => a.id !== agent);
  assert.deepEqual((await w.read()).talks, []);
});

test("The owner answers a blocked agent there", async (t) => {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  await setAnswerer(w, "lead");
  const request = await w.launch();
  const author = w.agent(request.requestId);
  await w.observe();
  w.state.answers[author] = "Which database do you want?";
  w.end(author);
  w.pass(3);
  await w.observe();
  await answerBlocked(w, {
    ...{ answer: "ask", because: "cost", question: "Which one?" },
    ...{ message: "Use the small one.", reason: "It costs money." },
  });
  await w.observe();
  await asOwner(w, async () => {
    const { body } = await read(w);
    assert.equal(body.workflow.aBlockedAgentAsks, "Which one?");
    const done = await act(w, { do: "send", message: "Use the big one." });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  });
  await w.observe();
  assert.match(w.state.sent.at(-1)!.prompt, /Use the big one\./);
});

test("The owner answers the Architect there, and can do nothing else at a design", async (t) => {
  const s = await studio(t, {
    settings: { ...automatic, review: undefined, final: lead },
  });
  await setAnswerer(s, "lead");
  await s.start();
  await s.observe();
  const architect = s.agent(s.ids.design);
  s.state.answers[architect] = "Which list?";
  s.rest();
  s.pass(3);
  await s.observe();
  await s.observe();
  await answerBlocked(s, {
    ...{ answer: "ask", because: "scope", question: "Which one?" },
    ...{ message: "The short one.", reason: "The task names two." },
  });
  await s.observe();
  const w = s as unknown as World;
  await asOwner(w, async () => {
    const { body } = await read(w);
    assert.match(body.workflow, /send an answer to its designer/);
    assert.equal(body.design.says, "Which one?");
    assert.equal(body.design.waitsForTheOwner, true);
    for (const action of ["again", "resume", "check", "stop"]) {
      const { status, body } = await act(w, { do: action });
      assert.equal(status, 409, action);
      assert.match(body.error, /still at its design/);
    }
    const done = await act(w, { do: "send", message: "The long one." });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  });
  await s.observe();
  const sent = s.state.sent.at(-1)!;
  assert.equal(sent.id, architect);
  assert.match(sent.prompt, /The long one\./);
});

for (const tool of ["paseo", "orca"] as const)
  test(`In a turn that Ducky began in ${tool}, it can only give its answer`, async (t) => {
    const w = await world(
      t,
      { ...automatic, review: undefined, final: lead },
      ...([tool] as const),
    );
    await w.launch();
    await w.observe();
    const agent = w.agent(w.state.talks[0].requestId);
    // As in its first turn.
    w.set(agent, { status: "running" });
    for (const action of ["stop", "again", "resume", "check"]) {
      const { status, body } = await act(w, { do: action });
      assert.equal(status, 409, action);
      assert.match(body.error, /message of Ducky began this turn/);
    }
    // It can still read.
    assert.equal((await read(w)).status, 200);
    assert.deepEqual(await actionsOf(w), []);
    assert.equal((await w.run()).dismissed, undefined);
    w.end(agent);
    await w.observe();
    // Its tool does not say who began the turn.
    w.talk();
    w.state.askers[agent] = undefined;
    assert.equal((await act(w, { do: "stop" })).status, 409);
    w.talk();
    assert.equal((await act(w, { do: "stop" })).status, 200);
  });

test("When Ducky cannot read who began a turn, the owner uses the buttons", async (t) => {
  const w = await asking(t);
  const tool = w.services.orchestrators.find((o) => o.id === "paseo")!;
  const { asker } = tool;
  w.talk();
  for (const broken of [() => Promise.reject(Error("private")), undefined]) {
    tool.asker = broken;
    const { status, body } = await act(w, { do: "stop" });
    assert.equal(status, 409);
    assert.match(body.error, /could not read in Paseo.*buttons of the task/);
  }
  assert.equal((await read(w)).status, 200);
  tool.asker = asker;
  assert.equal((await act(w, { do: "stop" })).status, 200);
});

test("Orca cannot tell who began a turn, so Ducky first sees its own turn end", async (t) => {
  const w = await checking(t, { by: "you", tool: "orca" });
  // The owner writes in the middle of the check.
  w.talk();
  const refused = await act(w, { do: "stop" });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /cannot tell/);
  await answer(w, question);
  await w.observe();
  w.talk();
  assert.equal((await act(w, { do: "stop" })).status, 200);
});

test("The key opens nothing when its conversation is at rest, or for another task", async (t) => {
  const w = await asking(t);
  const { status, body } = await act(w, { do: "stop" });
  assert.equal(status, 409);
  assert.match(body.error, /does not see that this conversation works/);
  assert.equal((await read(w, "", "x".repeat(43))).status, 401);
  // A merged task has no key any more.
  const key = keyOf(w);
  await asOwner(w, () => act(w, { do: "answer", answer: verdictOf(w, merge) }));
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  await w.observe();
  w.talk();
  assert.equal((await read(w, "", key)).status, 401);
  assert.equal((await act(w, { do: "stop" }, key)).status, 401);
});

test("A bad action says what is wrong, and how to send it", async (t) => {
  const w = await asking(t);
  w.talk();
  const { status, body } = await act(w, { do: "merge" });
  assert.equal(status, 400);
  assert.ok(body.problems.length && body.how.rules);
});

test("The clean up knows which agent of a worktree is the conversation", async (t) => {
  const w = await asking(t);
  const { body } = await w.get("worktrees");
  const tree = body.worktrees.find((x: { id: string }) =>
    x.id.endsWith(w.request.requestId),
  );
  assert.deepEqual(
    tree.agents.map((a: { talk?: string }) => a.talk),
    [undefined, w.request.requestId],
  );
});

test("An agent planned for the task starts, whatever its conversation does", async (t) => {
  const w = await world(t, { ...automatic, final: lead });
  const alone = { ...w.approved(), workflow: undefined };
  await w.launch(alone);
  await w.post("talks", { work: alone.requestId, id: crypto.randomUUID() });
  w.end(w.agent(alone.requestId));
  await w.observe();
  await w.plan("earlier");
  const agent = w.talk();
  // As when its tool did not list it yet.
  w.sql(
    "UPDATE assignments SET record = json_remove(record, '$.ended') WHERE requestId = ?",
    w.state.talks[0].requestId,
  );
  w.end("earlier");
  w.set(agent, { status: "running" });
  await w.observe();
  assert.equal(
    w.state.started.length,
    2,
    JSON.stringify((await w.read()).plans),
  );
});
