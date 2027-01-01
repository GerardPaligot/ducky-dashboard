import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chatMessage } from "../shared/chat.ts";
import { askProposal, type Proposal } from "../shared/discuss.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Compass } from "../shared/schema/compass.ts";
import { type GardenCleanup } from "../shared/schema/garden.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type TeamLesson } from "../shared/schema/team-lessons.ts";
import { talks, world, type World } from "./chats.fixture.ts";
import { openCompass } from "./storage/compass.ts";
import { openGarden } from "./storage/garden.ts";
import { openLessons } from "./storage/lessons.ts";
import { fixture } from "./worktrees.fixture.ts";

// Discuss is a message to an Assistant, as an idea. `chats-ideas.test.ts` has the rest of it.

const at = "2026-01-01T00:00:00.000Z";

// One proposal of each kind that waits for the owner, and the records that Ducky keeps.
function proposed({ f, linked }: World) {
  const projectId = linked.id;
  const ids = () => ({ id: crypto.randomUUID(), projectId, createdAt: at });
  const look = { ...ids(), pulls: [], read: at };
  const cleanup: GardenCleanup = {
    ...{ ...ids(), look: look.id, state: { kind: "proposed", at } },
    ...{ kind: "comment", title: "An old comment", wrong: "It is not true." },
    ...{ what: "Remove it.", gain: "Less to read.", risk: "Nothing." },
    places: [{ file: "src/app.ts", line: 3 }],
  };
  const lesson: Lesson = {
    ...{ ...ids(), pulls: [], state: { kind: "proposed", at } },
    rules: [
      {
        ...{ id: crypto.randomUUID(), type: "remove", text: "Use tabs." },
        ...{ file: "AGENTS.md", reason: "The formatter does it." },
      },
    ],
  };
  const compass = {
    ...{ ...ids(), state: { kind: "proposed", at }, goals: [], questions: [] },
    principles: [
      {
        ...{ id: crypto.randomUUID(), name: "Offline first", change: "new" },
        fields: { when: "A page needs data", choose: "The phone" },
        ...{ sources: [], single: false },
      },
    ],
  } as unknown as Compass;
  const source = () => ({
    ...{ projectId, repository: "example/app", rule: crypto.randomUUID() },
  });
  const teamLesson: TeamLesson = {
    ...{ id: crypto.randomUUID(), team: "my-team", at, state: "proposed" },
    ...{ text: "Say what you did not check.", owner: "github:example" },
    ...{ personal: true, sources: [source(), source()] },
  };
  const path = f.state.dbPath;
  const stores = {
    garden: openGarden(path),
    lessons: openLessons(path),
    compass: openCompass(path),
  };
  stores.garden.looks.add({ ...look, state: { kind: "proposed", at } });
  stores.garden.cleanups.add(cleanup);
  stores.lessons.add(lesson);
  stores.lessons.saveTeamLessons([teamLesson]);
  stores.compass.proposals.add(compass);
  const proposals: Record<string, Proposal> = {
    cleanup: { kind: "cleanup", value: cleanup },
    rule: { kind: "rule", value: lesson.rules[0] },
    principle: {
      ...{ kind: "line", of: "principles" },
      value: compass.principles[0],
    },
    "lesson of a team": { kind: "teamLesson", value: teamLesson },
  };
  return {
    proposals,
    records: () => [
      stores.garden.cleanups.get(cleanup.id),
      stores.lessons.get(lesson.id),
      stores.compass.proposals.get(compass.id),
      stores.lessons.teamLesson(teamLesson.id),
    ],
  };
}

const askOf = (w: World, chat: string, proposal: Proposal, question = "") => {
  const instructions = askProposal(proposal, question);
  return {
    ...{ type: "ask", id: crypto.randomUUID(), projectId: w.linked.id, chat },
    instructions,
    prompt: chatMessage(w.linked, { bot: w.bot as Bot, instructions }, false),
  };
};

async function open(t: TestContext) {
  const f = fixture();
  talks(f, "mine");
  const w = await world(t, f);
  const linked = w.link("mine", { botId: w.bot.id });
  assert.equal((await w.send(linked)).status, 200);
  const agent = (f.paseo.agents as { id: string }[]).find(
    (a) => a.id === "mine",
  ) as unknown as {
    status: string;
    updatedAt: string;
  };
  return { ...{ agent, f, w }, chat: linked.id, ...proposed(w) };
}

for (const name of ["cleanup", "rule", "principle", "lesson of a team"]) {
  test(`A ${name} reaches the open conversation, and still waits for the owner`, async (t) => {
    const { chat, f, proposals, records, w } = await open(t);
    const before = records();
    assert.ok(before.every(Boolean));
    const ask = askOf(w, chat, proposals[name], "Is it worth it?");
    // The same click twice.
    const both = await Promise.all([w.send(ask), w.send(ask)]);
    assert.deepEqual(
      both.map(({ status, body }) => [status, body.assignment.status]),
      [
        [200, "started"],
        [200, "started"],
      ],
    );
    assert.equal(f.state.writes.length, 1);
    assert.equal(f.state.writes[0].at(-1), ask.prompt);
    assert.deepEqual(records(), before);
  });

  test(`A ${name} starts a conversation when there is none, and still waits for the owner`, async (t) => {
    const w = await world(t);
    const { proposals, records } = proposed(w);
    const before = records();
    const instructions = askProposal(proposals[name], "Is it worth it?");
    const { body, status } = await w.send(w.start({ instructions }));
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(w.f.state.writes.length, 1);
    assert.ok(w.f.state.writes[0].at(-1)!.endsWith(instructions));
    assert.deepEqual(records(), before);
  });
}

test("An Assistant that works or waits gets nothing, and the reason fits any message", async (t) => {
  const { agent, chat, f, proposals, w } = await open(t);
  for (const status of ["running", "waiting"]) {
    agent.status = status;
    const answer = await w.send(askOf(w, chat, proposals.rule));
    assert.equal(answer.status, 409);
    assert.match(
      answer.body.error,
      /then send your message\. Ducky sent nothing\.$/,
    );
  }
  assert.deepEqual(f.state.writes, []);
});

test("The same words arrive once, from another device and after a lost answer", async (t) => {
  const { agent, chat, f, proposals, w } = await open(t);
  f.state.fails = true;
  const ask = askOf(w, chat, proposals.cleanup);
  assert.equal((await w.send(ask)).body.assignment.status, "uncertain");
  f.state.fails = false;
  // The same form tries again, and another device has a form of its own.
  assert.equal((await w.send(ask)).body.assignment.status, "uncertain");
  agent.updatedAt = "2026-01-02";
  const other = await w.send(askOf(w, chat, proposals.cleanup));
  assert.equal(other.status, 409);
  assert.match(other.body.error, /write them there/);
  assert.equal(f.state.writes.length, 1);
  // Another question about the same proposal is another message.
  const more = askOf(w, chat, proposals.cleanup, "And later?");
  assert.equal((await w.send(more)).status, 200);
  assert.equal(f.state.writes.length, 2);
});
