import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { lateLine } from "../shared/schema/later.ts";
import { type Results } from "../shared/schema/results.ts";
import { type AskReason } from "../shared/schema/checks.ts";
import { aloneWorld } from "./alone.fixture.ts";
import {
  answer,
  ask,
  back,
  checkers,
  checking,
  keyOf,
  lastState,
  merge,
  pushes,
  question,
  written,
} from "./final.fixture.ts";
import { goes, minutesTo, sleeps } from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { pair, reminders, until, wanted } from "./reminders.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { lead, type World } from "./workflows.fixture.ts";

// A question about finished work, when the owner does not answer.

const last = async (w: World) => (await w.run()).checks!.at(-1)!;

const kinds = async (w: World) =>
  (await w.run()).checks!.map((c) => c.events.map((e) => e.kind));

const prompts = (w: World) => w.state.sent.map((s) => s.prompt);

async function asked(
  t: TestContext,
  verdict: Parameters<typeof answer>[1] = question,
  by: "you" | "later" | "lead" = "later",
  given: Parameters<typeof written>[1] = {},
) {
  const w = await checking(t, given);
  await setAnswerer(w, by);
  pair(w, wanted);
  until(w, 9);
  await answer(w, verdict);
  await w.observe();
  // The time begins at the first check after it is ready.
  await w.observe();
  reminders(w);
  assert.equal(await w.at(), "ready");
  return w;
}

// The author pushes something after the message, and ends.
async function corrects(w: World & { request: { requestId: string } }) {
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
}

for (const by of ["later", "lead"] as const)
  test(`With "${by}", the author gets the recommendation after 4 hours, as it is and once`, async (t) => {
    const w = await asked(t, question, by);
    assert.equal(minutesTo((await last(w)).later!.until), 240);
    await goes(w, 18);
    assert.match(
      reminders(w)[0].body,
      /^Question of the Chief of Staff, 1\d minutes\. Ducky sends the work back at 13:\d\d\.$/,
    );
    await goes(w, 216);
    assert.deepEqual(prompts(w), []);
    await goes(w, 9);
    assert.equal(w.state.sent.length, 1);
    assert.ok(prompts(w)[0].includes(lateLine + "\n> Keep the old rows."));
    assert.doesNotMatch(prompts(w)[0], /The owner says/);
    assert.deepEqual(reminders(w), []);
    const { events } = await last(w);
    assert.deepEqual(
      events.map((e) => [e.kind, "late" in e && e.late]),
      [["sent", true]],
    );
    // Only the owner merges after it, also for an older release.
    await corrects(w);
    assert.equal((await w.run()).byYou, true);
    await answer(w, question);
    await goes(w, 300);
    assert.equal(w.state.sent.length, 1);
    assert.equal((await last(w)).later, undefined);
    assert.equal(await w.at(), "ready");
    // The owner wrote nothing, so the results count no change of theirs.
    const { body } = await w.get("results?project=" + w.project.id);
    const [work] = (body as Results).works;
    assert.deepEqual([work.sentBack, work.changes], [1, 0]);
  });

for (const [name, verdict] of [
  ...(["cost", "injection"] satisfies AskReason[]).map(
    (because) => [because, { ...question, because }] as const,
  ),
  ["a merge", { ...question, recommend: { do: "merge" } }],
] as const)
  test(`A question about ${name} waits for the owner without an end`, async (t) => {
    const w = await asked(t, verdict);
    await goes(w, 300);
    assert.deepEqual(prompts(w), []);
    assert.equal((await last(w)).later, undefined);
  });

for (const because of ["scope", "access"] as const)
  test(`The recommendation of a question about ${because} goes out`, async (t) => {
    const w = await asked(t, { ...question, because });
    await goes(w, 245);
    assert.equal(w.state.sent.length, 1);
  });

test("Ducky merges nothing after a message without the owner", async (t) => {
  const w = await asked(t);
  await goes(w, 245);
  await corrects(w);
  await answer(w, merge);
  await goes(w, 20);
  assert.deepEqual(w.state.merges, []);
  assert.equal(await w.at(), "ready");
});

test("What the owner answers in the last minutes counts", async (t) => {
  const w = await asked(t);
  await goes(w, 236);
  const { status } = await w.post("workflows", {
    ...{ type: "reply", id: (await w.run()).id, text: "Drop the old rows." },
    check: (await last(w)).requestId,
  });
  assert.equal(status, 200);
  await goes(w, 20);
  assert.equal(w.state.sent.length, 1);
  assert.match(prompts(w)[0], /The owner says:\n> Drop the old rows\./);
  assert.notEqual((await w.run()).byYou, true);
});

test("A sleep over the end gives the owner 15 minutes", async (t) => {
  const w = await asked(t);
  await sleeps(w, 600);
  assert.equal(minutesTo((await last(w)).later!.until), 15);
  await goes(w, 13);
  assert.deepEqual(prompts(w), []);
  await goes(w, 4);
  assert.equal(w.state.sent.length, 1);
});

test("A question from before the update gets its 4 hours", async (t) => {
  const w = await asked(t, question, "you");
  await goes(w, 300);
  assert.equal((await last(w)).later, undefined);
  await setAnswerer(w, "later");
  await w.observe();
  assert.equal(minutesTo((await last(w)).later!.until), 240);
  assert.deepEqual(prompts(w), []);
});

for (const [name, change] of [
  ["the choice changes", (w: World) => setAnswerer(w, "you")],
  [
    "the workflow is off",
    (w: World) =>
      w.post("workflows", {
        type: "save",
        workflow: { ...w.workflow, on: false },
      }),
  ],
  [
    "the Chief of Staff is gone",
    (w: World) => w.post("bots", { type: "delete", id: lead }),
  ],
  ["somebody else wrote the task", async (w: World) => void outsideIn(w)],
] as const)
  test(`Nothing goes out once ${name}`, async (t) => {
    const w = await asked(t);
    await goes(w, 100);
    await change(w);
    await goes(w, 200);
    assert.deepEqual(prompts(w), []);
    assert.equal((await last(w)).later, undefined);
  });

test("The time does not begin for a task from outside", async (t) => {
  const w = await checking(t);
  outsideIn(w);
  await setAnswerer(w, "later");
  await answer(w, question);
  await goes(w, 20);
  assert.equal((await last(w)).later, undefined);
});

test("Ducky rarely asks again who wrote the task of a question", async (t) => {
  const w = await checking(t);
  await setAnswerer(w, "later");
  const texts = outsideIn(w);
  await answer(w, question);
  for (let n = 0; n < 3; n++) await goes(w, 1);
  const { reads } = texts;
  assert.ok(reads > 0);
  for (let n = 0; n < 10; n++) await goes(w, 1);
  assert.equal(texts.reads, reads);
  // It can change, so an answer does not count forever.
  await goes(w, 65);
  assert.ok(texts.reads > reads);
});

test("One failed read as the time ends gives no new hours", async (t) => {
  const w = await asked(t);
  await goes(w, 230);
  const texts = outsideIn(w);
  texts.all = Error("private");
  await goes(w, 20);
  assert.deepEqual(prompts(w), []);
  texts.all = "inside";
  await goes(w, 1);
  assert.equal(w.state.sent.length, 1);
});

test("A push just before the end sends nothing, and keeps the one time of the task", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  await goes(w, 232);
  // The page read the pull request before the push.
  w.services.readMergeFacts = async (...about) => {
    pushes(w);
    w.services.readMergeFacts = readMergeFacts;
    return readMergeFacts(...about);
  };
  await goes(w, 18);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [["outdated"], []]);
  assert.notEqual((await w.run()).byYou, true);
  await answer(w, question);
  await goes(w, 265);
  assert.equal(w.state.sent.length, 1);
});

test("A head that nobody can read sends nothing until the next check", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async () => {
    throw Error("private");
  };
  await goes(w, 260);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
  w.services.readMergeFacts = readMergeFacts;
  await goes(w, 1);
  assert.equal(w.state.sent.length, 1);
});

test("What the owner changes while Ducky reads the pull request counts", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async (...about) => {
    await setAnswerer(w, "you");
    return readMergeFacts(...about);
  };
  await goes(w, 265);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
});

for (const by of ["later", "lead"] as const)
  test(`After a restore with "${by}", nothing goes out without the owner`, async (t) => {
    const w = await asked(t, question, by);
    const copy = "late.sqlite";
    backUp(w.dbPath, copy);
    await w.restart(() => void restore(w.dbPath, copy));
    // A restore gives the choice back to the owner.
    await setAnswerer(w, by);
    await w.post("plans", { type: "pause", paused: false });
    await goes(w, 300);
    assert.deepEqual(prompts(w), []);
    assert.equal((await last(w)).later, undefined);
  });

test("A pull request that closed gets nothing", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async (...about) => ({
    ...(await readMergeFacts(...about)),
    state: "CLOSED",
  });
  await goes(w, 260);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
});

test("A recommendation that cannot start needs the owner, who then merges", async (t) => {
  const w = await asked(t);
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(w.request.requestId),
  );
  await goes(w, 245);
  assert.deepEqual(prompts(w), []);
  assert.match(
    await lastState(w),
    /^asks: Ducky could not send the recommendation/,
  );
  const { requestId: check } = await last(w);
  const { status } = await w.post("workflows", {
    ...{ type: "recheck", id: (await w.run()).id, check },
  });
  assert.equal(status, 200);
  await goes(w, 2);
  await answer(w, merge);
  await goes(w, 20);
  assert.deepEqual(w.state.merges, []);
});

// The event is there, and its message waits.
async function held(t: TestContext) {
  const w = await asked(t);
  await goes(w, 232);
  await w.post("plans", { type: "pause", paused: true });
  await goes(w, 12);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [["sent"]]);
  assert.notEqual((await w.run()).byYou, true);
  return w;
}

const goesOn = async (w: World) => {
  await w.post("plans", { type: "pause", paused: false });
  await goes(w, 2);
};

test("A restart between the change and the message sends it once", async (t) => {
  const w = await held(t);
  await w.restart();
  await goesOn(w);
  await w.restart();
  await goes(w, 2);
  assert.equal(w.state.sent.length, 1);
  assert.ok(prompts(w)[0].includes(lateLine));
  assert.equal((await w.run()).byYou, true);
});

test("A push between the change and the message ends it, and it counts for nothing", async (t) => {
  const w = await held(t);
  pushes(w);
  await goesOn(w);
  const [check] = (await w.run()).checks!;
  assert.deepEqual(
    check.events.map((e) => [e.kind, "unsent" in e && e.unsent]),
    [
      ["sent", false],
      ["outdated", true],
    ],
  );
  assert.deepEqual(prompts(w), []);
  assert.equal(checkers(w).length, 2);
  assert.notEqual((await w.run()).byYou, true);
  await answer(w, question);
  await goes(w, 265);
  assert.equal(w.state.sent.length, 1);
});

test("The next check reads who recommended it, and not the words of the owner", async (t) => {
  const w = await asked(t);
  await goes(w, 245);
  await corrects(w);
  const { body } = await ask(w);
  const text = JSON.stringify(body);
  assert.match(text, /"recommended":"Keep the old rows\."/);
  assert.doesNotMatch(text, /"fromTheOwner":"Keep/);
});

test("Work that stays on its branch gets it too, and only for the same commit", async (t) => {
  const w = await aloneWorld(t, { settings: { final: lead } });
  await setAnswerer(w, "later");
  const l = await w.start();
  await l.writes();
  const first = await l.commits();
  await l.reviews();
  await l.observe();
  await l.observe();
  const asks = async (commit: string) => {
    const check = l.state.asked.at(-1)!;
    const { status } = await ask(
      ...([
        l,
        { ...question, commit, decisions: [], reason: "Read it." },
      ] as const),
      keyOf(check.prompt),
    );
    assert.equal(status, 200);
    l.end(l.agent(check.requestId));
    await l.observe();
  };
  await asks(first);
  const before = l.state.sent.length;
  const late = () =>
    l.state.sent.filter((s) => s.prompt.includes(lateLine)).length;
  await goes(l, 100);
  l.change("src/more.ts");
  const second = l.commit("More");
  await goes(l, 200);
  assert.equal(late(), 0);
  assert.equal(l.state.sent.length, before);
  await asks(second);
  await goes(l, 255);
  assert.equal(late(), 1);
  // An answer of the check merges nothing here either.
  assert.deepEqual(l.state.merges, []);
  assert.equal((await l.task()).byYou, true);
});

test("A check that sends the work back is as before", async (t) => {
  const w = await checking(t);
  await setAnswerer(w, "later");
  await answer(w, back);
  await w.observe();
  assert.match(prompts(w)[0], /The final check says:/);
});
