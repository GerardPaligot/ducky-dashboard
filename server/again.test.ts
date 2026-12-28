import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { recommendationOf } from "../shared/asking.ts";
import { restarting } from "../shared/blocked.ts";
import { reviewPath } from "../shared/local.ts";
import {
  answer as decide,
  back,
  checkers,
  checking,
  lastState,
  merge,
  pushes,
  setMerger,
} from "./final.fixture.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { follow, found, setPlace } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { formatOf, restarts as newFormat } from "./storage/format.ts";
import {
  answer,
  asks,
  looks,
  planned,
  type Planned,
} from "./unblock.fixture.ts";
import { lead, thread, uuid, world, type World } from "./workflows.fixture.ts";

// A task whose Chief of Staff merges, and answers blocked agents or not.
const merging = (
  t: TestContext,
  {
    by = "lead" as "you" | "lead",
    settings = {} as NonNullable<Parameters<typeof planned>[1]>["settings"],
    prepare = undefined as undefined | ((w: World) => unknown),
  } = {},
) =>
  planned(t, {
    by,
    settings: { final: lead, ...settings },
    async prepare(w) {
      await setMerger(w, "lead");
      await prepare?.(w);
    },
  });

const fails = ({ w, author }: Pick<Planned, "w" | "author">) =>
  w.end(author, { status: "failed" });

// The record of the last message to this agent.
const messageOf = ({ assignments }: Snapshot, id: string) =>
  assignments!.findLast((a) => a.agentId === id && a.profile === "block-fixer");

const restarts = (w: World, id: string) =>
  w.state.sent.filter(
    (s) => s.id === id && s.prompt.startsWith("Ducky starts you again"),
  );

test("Ducky starts a failed agent again once, and the task goes on", async (t) => {
  const l = await merging(t);
  const { w, author } = l;
  fails(l);
  await l.look();
  const [message] = restarts(w, author);
  assert.match(message.prompt, /> The agent failed\. First look at what is/);
  assert.match(message.prompt, /in your worktree/);
  assert.deepEqual(looks(w), []);
  // The task says it, and needs nobody.
  const { blocks, state } = await l.task();
  assert.equal(state.kind, "waiting");
  assert.equal("you" in state, false);
  assert.deepEqual(
    blocks!.map((b) => [b.failed, b.events.map((e) => e.kind)]),
    [[true, ["sent"]]],
  );
  // Another look, or a restart of Ducky, starts it no second time.
  await w.restart();
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  memory.commit(join(w.trees, l.id), "Work after the failure");
  w.end(author);
  await l.look();
  assert.match(w.state.sent.at(-1)!.prompt, /pull request/);
  assert.equal(looks(w).length, 0);
});

test("An agent that fails twice goes to the Chief of Staff, who can ask", async (t) => {
  const l = await merging(t);
  const { w, author } = l;
  fails(l);
  await l.look();
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  assert.equal(looks(w).length, 1, JSON.stringify(await l.at()));
  await answer(w, asks);
  await l.look();
  assert.deepEqual((await l.at()).slice(0, 2), ["asks", "waiting code"]);
  // The owner sends the recommendation as it is.
  assert.equal(await l.reply(asks.message), 200);
  await l.look();
  assert.match(w.state.sent.at(-1)!.prompt, /\n> Keep the old photos\.\n/);
  // The owner answered it, so it can start again by itself once more.
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 2);
});

test("Without the Chief of Staff, the owner has an agent that failed twice", async (t) => {
  const l = await merging(t, { by: "you" });
  const { w, author } = l;
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  assert.deepEqual(await l.at(), [
    undefined,
    "stopped code",
    "The agent failed.",
  ]);
});

test("An agent that ends without its work starts again when nobody reads it", async (t) => {
  const l = await merging(t, { by: "you" });
  l.stops();
  await l.look();
  const [message] = restarts(l.w, l.author);
  assert.match(message.prompt, /no work to send/);
  assert.match(message.prompt, /end your turn with your question/);
});

test("An older release does not read the record of a restart", async (t) => {
  const l = await merging(t);
  // Its conversation started before, and raised it further.
  l.w.sql(`PRAGMA user_version = ${newFormat - 1}`);
  const format = () => {
    const db = new DatabaseSync(l.w.dbPath);
    const found = formatOf(db);
    db.close();
    return found;
  };
  assert.ok(format() < newFormat);
  fails(l);
  await l.look();
  assert.equal(format(), newFormat);
});

for (const [name, given, ends] of [
  ["failed", { by: "lead" }, { status: "failed" }],
  ["ended", { by: "you" }, {}],
] as const) {
  test(`Ducky starts an agent that ${name} again without all of its answer`, async (t) => {
    const l = await merging(t, given);
    l.w.state.answers[l.author] = "The last part.";
    l.w.state.cut = true;
    l.w.end(l.author, ends);
    await l.look();
    assert.equal(restarts(l.w, l.author).length, 1);
    // The task shows what there is.
    assert.equal((await l.block())!.said, "The last part.");
  });

  test(`Ducky starts an agent that ${name} again when it cannot read its answer`, async (t) => {
    const l = await merging(t, given);
    l.w.end(l.author, ends);
    await l.look();
    assert.equal(restarts(l.w, l.author).length, 1);
  });
}

test("A question goes to the Chief of Staff before Ducky starts anything", async (t) => {
  const l = await merging(t);
  l.stops();
  await l.look();
  assert.deepEqual(restarts(l.w, l.author), []);
  assert.equal(looks(l.w).length, 1);
});

for (const [name, happen] of [
  [
    "that the owner stopped",
    ({ w, author }: Planned) => {
      w.state.completed = false;
      w.end(author);
    },
  ],
  [
    "that waits for a permission",
    ({ w, author }: Planned) => w.set(author, { status: "waiting" }),
  ],
  [
    "that can still work",
    ({ w, author }: Planned) => {
      w.state.completed = Error("private");
      w.end(author);
    },
  ],
  [
    "that is not in its tool any more",
    ({ w, author }: Planned) => {
      w.state.agents = w.state.agents.filter((a) => a.id !== author);
    },
  ],
] as const)
  test(`Ducky never starts an agent again ${name}`, async (t) => {
    const l = await merging(t);
    happen(l);
    await l.look();
    l.w.pass(3);
    await l.look();
    assert.deepEqual([l.w.state.sent, looks(l.w)], [[], []]);
  });

test("Only a project where the Chief of Staff merges starts an agent again", async (t) => {
  const l = await merging(t, { by: "you" });
  await setMerger(l.w, "you");
  fails(l);
  await l.look();
  assert.deepEqual(l.w.state.sent, []);
  assert.equal((await l.at())[1], "stopped code");
});

test("A failed agent waits for its account, then starts again", async (t) => {
  const l = await merging(t);
  const { w } = l;
  await w.limit({ type: "mac", running: "none" });
  const uses = (used: number) => {
    const at = new Date().toISOString();
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    const windows = [{ kind: "session" as const, used, resetsAt }];
    w.state.quotas.paseo = [
      { provider: "codex", account: "codex", at, windows },
    ];
  };
  uses(95);
  await l.look();
  fails(l);
  await l.look();
  assert.deepEqual(restarts(w, l.author), []);
  assert.deepEqual(looks(w), []);
  assert.equal((await l.at())[1], "waiting code");
  w.pass(2);
  uses(5);
  await l.look();
  await l.look();
  assert.equal(restarts(w, l.author).length, 1);
});

test("A failed agent waits while Ducky is paused, then starts again", async (t) => {
  const l = await merging(t);
  const { w } = l;
  // Longer than what Ducky keeps of it.
  w.state.answers[l.author] = "It works. ".repeat(3000);
  await w.post("plans", { type: "pause", paused: true });
  fails(l);
  await l.look();
  assert.deepEqual(w.state.sent, []);
  assert.equal((await l.at())[1], "waiting code");
  // Somebody opened the conversation, and wrote nothing.
  w.pass(1);
  w.set(l.author, { updatedAt: new Date().toISOString() });
  await w.post("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(restarts(w, l.author).length, 1);
});

test("Ducky starts nothing again once the owner merges by themselves", async (t) => {
  const l = await merging(t);
  const { w } = l;
  await w.post("plans", { type: "pause", paused: true });
  fails(l);
  await l.look();
  assert.equal(restarting(await l.task())?.step, "code");
  await setMerger(w, "you");
  await w.post("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(w.state.sent.length, 0);
  // The owner can still send it.
  assert.equal((await l.at())[0], "asks");
  assert.equal(await l.reply("Go on."), 200);
  await l.look();
  assert.match(w.state.sent.at(-1)!.prompt, /> Go on\./);
});

test("Each reviewer on GitHub that failed starts again, with its own prompt", async (t) => {
  const w = await world(t, {
    ...{ openPR: true, final: lead },
    review: [uuid(2), uuid(5)],
  });
  await setMerger(w, "lead");
  const request = await w.reviewing();
  const [first, second] = request.workflow!.review!.map((r) =>
    w.agent(r.requestId),
  );
  w.end(first, { status: "failed" });
  w.set(second, { status: "failed", updatedAt: new Date().toISOString() });
  for (const id of [first, second]) {
    // They share a worktree, so the second one waits for the end of the first one.
    for (const _ of [1, 2]) await w.observe();
    const [message, ...more] = restarts(w, id);
    assert.deepEqual(more, []);
    assert.match(message.prompt, /pull\/7 at [0-9a-f]{40}/);
    assert.doesNotMatch(message.prompt, /<(number|commit|new or shared)/);
    // They work in the worktree of the author, as the approved prompt said.
    assert.match(message.prompt, /This worktree is shared\./);
    assert.equal(messageOf(await w.read(), id)!.prNumber, 7);
    assert.equal(await w.at(), "waiting review");
    w.end(id);
  }
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pull({ conflicts: false });
  await w.observe();
  // The first one went on, although the step still waited for the other one.
  const ends = (await w.run()).blocks!.map((b) => b.events.at(-1));
  assert.deepEqual(
    ends.map((e) => e?.kind === "over" && e.how),
    ["on", "on"],
  );
});

test("The bot that fixes the comments starts again with the same comments", async (t) => {
  const w = await world(t, {
    ...{ openPR: true, final: lead, fix: uuid(3) },
  });
  await setMerger(w, "lead");
  const request = await w.reviewing();
  w.state.threads = [thread(41)];
  w.end(w.agent(request.workflow!.review![0].requestId));
  w.pass(3);
  await w.observe();
  const fixer = w.agent(request.workflow!.fix!.requestId);
  assert.equal(await w.at(), "waiting fix");
  w.end(fixer, { status: "failed" });
  await w.observe();
  const [message] = restarts(w, fixer);
  assert.match(message.prompt, /pull\/7/);
  assert.doesNotMatch(message.prompt, /<[A-Zn]/);
  assert.equal(messageOf(await w.read(), fixer)!.prNumber, 7);
});

test("A reviewer in Ducky that failed starts again with a new key", async (t) => {
  const l = await merging(t, {
    settings: { review: [uuid(2)] },
    prepare: setPlace,
  });
  const { w } = l;
  const f = follow(w, l.id);
  await f.writes();
  await f.commits();
  const reviewer = w.state.started.at(-1)!.requestId;
  w.end(w.agent(reviewer), { status: "failed" });
  await l.look();
  const [message] = restarts(w, w.agent(reviewer));
  assert.ok(message.prompt.includes(reviewPath));
  const key = /Bearer ([\w-]{43})/.exec(message.prompt)![1];
  assert.equal((await f.sends([found("A test is missing.")], key)).status, 200);
});

test("Ducky does a final check again once when its agent fails", async (t) => {
  const w = await checking(t);
  w.end(w.agent(checkers(w)[0].requestId), { status: "failed" });
  w.pass(3);
  await w.observe();
  // The next look asks again, in another conversation.
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(w.state.talks.length, 2);
  const [first] = (await w.run()).checks!;
  assert.match(JSON.stringify(first.events), /"again".*The agent failed/);
  // The second one that says nothing leaves it to the owner.
  w.end(w.agent(checkers(w)[1].requestId));
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.match(await lastState(w), /^asks: The final check gave no answer/);
  assert.deepEqual(recommendationOf(await w.run()), { do: "check" });
});

test("The agent that got the work back starts again with what is missing", async (t) => {
  const w = await checking(t);
  const author = w.agent(w.request.requestId);
  await decide(w, { ...back, reason: "The error has no message." });
  await w.observe();
  w.end(author, { status: "failed" });
  w.pass(3);
  await w.observe();
  const [message] = restarts(w, author);
  assert.match(message.prompt, /> The error has no message\./);
  w.end(author);
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  await decide(w, merge);
  await w.observe();
  assert.equal(w.state.pullState, "MERGED");
});

test("After a restore, no agent starts again by itself", async (t) => {
  const l = await merging(t, { by: "you" });
  const { w } = l;
  const copy = "before.sqlite";
  backUp(w.dbPath, copy);
  await w.restart(() => void restore(w.dbPath, copy));
  fails(l);
  await l.look();
  assert.deepEqual(w.state.sent, []);
});

test("After a restore, no final check starts again by itself", async (t) => {
  const w = await checking(t);
  const copy = "check.sqlite";
  backUp(w.dbPath, copy);
  await w.restart(() => void restore(w.dbPath, copy));
  w.end(w.agent(checkers(w)[0].requestId), { status: "failed" });
  for (const _ of [1, 2, 3]) {
    w.pass(2);
    await w.observe();
  }
  assert.equal(checkers(w).length, 1);
  assert.deepEqual(w.state.merges, []);
});

test("Where the owner opens the pull requests, an agent starts again only without work", async (t) => {
  const l = await merging(t, { by: "you", settings: { openPR: false } });
  const { w, author } = l;
  l.stops();
  // GitHub can show a pull request late.
  w.pass(3);
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  memory.commit(join(w.trees, l.id), "The work");
  w.end(author);
  w.pass(3);
  await l.look();
  assert.deepEqual((await l.at()).slice(1), [
    "waiting open",
    "Choose Open PR.",
  ]);
  assert.equal(restarts(w, author).length, 1);
});

test("An agent that fails after its work, before its pull request, goes on with its first message", async (t) => {
  const l = await merging(t, { settings: { openPR: false } });
  const { w, author } = l;
  memory.commit(join(w.trees, l.id), "The work");
  w.end(author);
  await l.look();
  assert.equal((await l.at())[1], "waiting open");
  // The owner wrote to it in its tool.
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  assert.equal((await l.block())!.step, "code");
});

test("In Ducky, an agent that fails before it was asked for its commit goes on with its first message", async (t) => {
  const l = await merging(t, {
    settings: { review: [uuid(2)] },
    prepare: setPlace,
  });
  const { w, author } = l;
  await w.post("plans", { type: "pause", paused: true });
  memory.commit(join(w.trees, l.id), "The work");
  w.end(author);
  await l.look();
  assert.equal((await l.at())[1], "waiting commit");
  fails(l);
  await w.post("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(restarts(w, author).length, 1);
  assert.equal((await l.block())!.step, "code");
});

test("An agent that fails while it opens the pull request gets its message with the branch", async (t) => {
  const l = await merging(t);
  const { w, author } = l;
  memory.commit(join(w.trees, l.id), "The work");
  w.end(author);
  await l.look();
  assert.equal((await l.at())[1], "waiting open");
  // Another agent works on the same branch, so nothing goes out yet.
  const other = { ...w.state.agents.find((a) => a.id === author)! };
  w.state.agents.push({ ...other, id: "other", status: "running" });
  fails(l);
  await l.look();
  assert.equal(restarts(w, author).length, 0);
  w.state.agents = w.state.agents.filter((a) => a.id !== "other");
  await l.look();
  const [message] = restarts(w, author);
  assert.match(message.prompt, /pull request/);
  assert.ok(message.prompt.includes(w.branchOf({ requestId: l.id } as never)));
  assert.doesNotMatch(message.prompt, /undefined/);
});

test("An agent that still shows its failure after the message did not fail again", async (t) => {
  const l = await merging(t);
  const { w, author } = l;
  fails(l);
  await l.look();
  // Its tool wrote something, and did not start the turn yet.
  w.state.agents.find((a) => a.id === author)!.status = "failed";
  w.state.agents.find((a) => a.id === author)!.updatedAt = new Date(
    Date.now() + 1,
  ).toISOString();
  await l.look();
  assert.equal(looks(w).length, 0);
  assert.equal((await l.block())!.events.at(-1)!.kind, "sent");
  w.pass(2);
  await l.look();
  assert.equal(looks(w).length, 1);
});

test("A reviewer that started again and ended well can leave its tool", async (t) => {
  const w = await world(t, {
    ...{ openPR: true, final: lead },
    review: [uuid(2), uuid(5)],
  });
  await setMerger(w, "lead");
  const request = await w.reviewing();
  const [first, second] = request.workflow!.review!.map((r) =>
    w.agent(r.requestId),
  );
  w.end(first, { status: "failed" });
  w.set(second, { status: "failed", updatedAt: new Date().toISOString() });
  for (const _ of [1, 2]) await w.observe();
  assert.equal(restarts(w, first).length, 1);
  w.end(first);
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  // Each check asks its tool once how it ended, also after a message.
  const [tool] = w.services.orchestrators;
  const { completed } = tool;
  const asked: string[] = [];
  tool.completed = (id) => {
    asked.push(id);
    return completed(id);
  };
  await w.observe();
  assert.equal(asked.filter((id) => id === first).length, 1);
  // The other one works when the first one leaves.
  assert.equal(restarts(w, second).length, 1);
  w.state.agents = w.state.agents.filter((a) => a.id !== first);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "waiting review");
  w.end(second);
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "waiting final");
});

test("Another agent that fails at the same step starts again too", async (t) => {
  const w = await checking(t, { heal: true });
  for (const n of [1, 2]) {
    await decide(w, { ...back, to: "ci" });
    await w.observe();
    const fixer = w.agent(w.state.started.at(-1)!.requestId);
    assert.equal(w.state.started.length, 1 + n);
    w.end(fixer, { status: "failed" });
    w.pass(3);
    await w.observe();
    assert.equal(restarts(w, fixer).length, 1);
    w.end(fixer);
    pushes(w);
    await w.observe();
  }
});

test("A reviewer that still shows its failure after the message did not fail again", async (t) => {
  const w = await world(t, {
    ...{ openPR: true, final: lead },
    review: [uuid(2)],
  });
  await setMerger(w, "lead");
  const request = await w.reviewing();
  const reviewer = w.agent(request.workflow!.review![0].requestId);
  w.end(reviewer, { status: "failed" });
  await w.observe();
  assert.equal(restarts(w, reviewer).length, 1);
  w.set(reviewer, {
    status: "failed",
    updatedAt: new Date(Date.now() + 1).toISOString(),
  });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal((await w.run()).blocks!.at(-1)!.events.at(-1)!.kind, "sent");
});
