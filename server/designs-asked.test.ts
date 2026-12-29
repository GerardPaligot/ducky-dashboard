import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { cannotWork } from "../shared/designs.ts";
import { backUp, restore } from "./storage/backups.ts";
import {
  approval,
  approving,
  change,
  plan,
  readers,
} from "./designs.fixture.ts";
import {
  answer,
  ask,
  asks,
  go,
  looks,
  setAnswerer,
} from "./unblock.fixture.ts";

// A designer that asks something, in a project whose Chief of Staff also approves the designs.
const stuck = cannotWork + " the table has no such column.";

async function both(t: TestContext) {
  const s = await approving(t);
  await setAnswerer(s, "lead");
  const architect = () => s.agent(s.ids.design);
  return Object.assign(s, {
    architect,
    builder: () => s.agent(s.ids.build),
    // Its builder said that the design cannot work, and its designer works on that.
    async returned() {
      await s.reading();
      await s.answer(approval);
      await s.look();
      s.stops(stuck);
      await s.look();
      assert.match(s.said(0)!, /bot that builds your design stopped/);
    },
    state: s.state,
    async reply(...answers: string[]) {
      const { blocks } = await s.one();
      const { status, body } = await s.post("workflows", {
        ...{ type: "answer", id: s.ids.build, answers },
        block: blocks!.at(-1)!.id,
      });
      assert.equal(status, 200, JSON.stringify(body));
    },
  });
}

test("The Chief of Staff answers the designer, then approves its design in the same conversation", async (t) => {
  const s = await both(t);
  await s.start();
  s.state.answers[s.architect()] = "Which list must it change?";
  s.rest();
  s.pass(3);
  await s.look();
  assert.deepEqual([looks(s).length, readers(s).length], [1, 0]);
  await answer(s);
  await s.look();
  assert.match(s.said(0)!, /> Run them again\./);
  // An answer is no approval.
  assert.equal(s.builds().length, 0);
  await s.redraw(plan());
  assert.deepEqual([looks(s).length, readers(s).length], [1, 1]);
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
  const asked = [looks(s)[0], readers(s)[0]].map((a) => a.requestId);
  const { assignments } = await s.read();
  const talks = asked.map(
    (id) => assignments!.find((a) => a.requestId === id)!.existingAgentId,
  );
  assert.ok(talks[0]);
  assert.equal(talks[0], talks[1]);
});

test("A designer that changes its design can ask inside its turn", async (t) => {
  const s = await both(t);
  await s.reading();
  await s.answer(change);
  await s.look();
  assert.match(s.said(0)!, /asks for changes/);
  s.asks(s.architect(), ["Which file?"]);
  await s.look();
  assert.equal(looks(s).length, 1);
  assert.deepEqual((await s.one()).state, { kind: "working", looked: true });
  await answer(s);
  await s.look();
  assert.deepEqual(
    s.state.replies.map((r) => r.id),
    [s.architect()],
  );
  // Then its new version needs an approval, as without a question.
  await s.redraw(plan("Change `app.ts`."));
  assert.equal(readers(s).length, 2);
  assert.equal(s.builds().length, 0);
});

test("The designer of a design that came back can ask, and its builder waits", async (t) => {
  const s = await both(t);
  await s.returned();
  s.asks(s.architect(), ["Can I add a column?"]);
  await s.look();
  assert.equal(looks(s).length, 1);
  assert.deepEqual((await ask(s)).body.questions, ["Can I add a column?"]);
  await answer(s);
  await s.look();
  assert.equal(s.state.replies.length, 1);
  // The builder gets the new version only after its approval.
  assert.equal(s.said(0, s.builder()), undefined);
  assert.equal(await s.at(), "waiting code");
  await s.redraw(plan("Add the column first."));
  await s.answer(approval);
  await s.look();
  assert.match(s.said(0, s.builder())!, /has a new version/);
  assert.equal(s.builds().length, 1);
});

test("The owner answers the designer of a design that came back, on the design", async (t) => {
  const s = await both(t);
  await s.returned();
  s.asks(s.architect(), [asks.question]);
  await s.look();
  await answer(s, asks);
  await s.look();
  const { decides, state } = await s.one();
  assert.equal(decides, "you");
  assert.ok(state.kind === "missing" && state.asks, JSON.stringify(state));
  assert.equal(state.reason, asks.question);
  assert.ok((await s.news()).includes("workflow-asks"));
  await s.reply("Keep them all.");
  await s.look();
  assert.match(s.state.replies[0].answers[0], /Keep them all\./);
  assert.equal((await s.one()).state.kind, "working");
  // Its question belongs to the design, and not to the builder.
  assert.equal((await s.run()).blocks, undefined);
});

test("Nobody answers the designer once its workflow was stopped", async (t) => {
  const s = await both(t);
  await s.returned();
  s.asks(s.architect(), ["Can I add a column?"]);
  await s.look();
  const { status } = await s.post("workflows", {
    ...{ type: "stop", id: s.ids.build },
  });
  assert.equal(status, 200);
  assert.equal((await ask(s, go)).status, 401);
  await s.look();
  assert.equal(s.state.replies.length, 0);
});

test("A builder that got an answer can still say that its design cannot work", async (t) => {
  const s = await both(t);
  await s.reading();
  await s.answer(approval);
  await s.look();
  s.stops("Which name must the column have?");
  s.pass(3);
  await s.look();
  assert.equal(looks(s).length, 1);
  await answer(s);
  await s.look();
  assert.match(s.said(0, s.builder())!, /> Run them again\./);
  s.stops(stuck);
  await s.look();
  // The designer gets it, and nobody looks at it as a question.
  assert.match(s.said(0)!, /bot that builds your design stopped/);
  assert.equal(looks(s).length, 1);
});

const copy = "copy.sqlite";

test("After a restore, the owner answers the designer of a design that came back", async (t) => {
  const s = await both(t);
  await s.returned();
  backUp(s.dbPath, copy);
  await s.restart(() => void restore(s.dbPath, copy));
  s.asks(s.architect(), ["Can I add a column?"]);
  await s.look();
  assert.equal(looks(s).length, 0);
  const { state } = await s.one();
  assert.ok(state.kind === "missing" && state.asks, JSON.stringify(state));
  assert.match(state.reason, /restored from a copy/);
});

test("A restore keeps an answer to the designer since the copy, and sends it once", async (t) => {
  const s = await both(t);
  await s.start();
  // An older copy does not get what its release cannot read.
  s.sql("PRAGMA user_version = 23");
  backUp(s.dbPath, copy);
  s.state.answers[s.architect()] = "Which list must it change?";
  s.rest();
  s.pass(3);
  await s.look();
  await answer(s);
  await s.look();
  assert.ok(s.said(0));
  await s.restart(() => void restore(s.dbPath, copy));
  await s.look();
  const { blocks } = await s.one();
  assert.deepEqual(
    blocks!.map((b) => b.events.map((e) => e.kind)),
    [["sent"]],
  );
  assert.equal(
    blocks![0].events[0].kind === "sent" && blocks![0].events[0].unsent,
    undefined,
  );
  assert.equal(s.said(1), undefined);
});

test("A copy of an older release does not get a question that it cannot read", async (t) => {
  const s = await both(t);
  await s.start();
  s.sql("PRAGMA user_version = 22");
  backUp(s.dbPath, copy);
  s.state.answers[s.architect()] = "Which list must it change?";
  s.rest();
  s.pass(3);
  await s.look();
  assert.equal(s.version(), 23);
  restore(s.dbPath, copy);
  assert.equal(s.version(), 22);
  await s.restart();
  assert.deepEqual((await s.one()).blocks ?? [], []);
});
