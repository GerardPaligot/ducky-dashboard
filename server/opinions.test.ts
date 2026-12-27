import "../testing/setup.ts";
import { uuid } from "./workflows.fixture.ts";
import { file, kindOf, refused, studio } from "./designs.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileBlank, opinionBlank } from "../shared/designs.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { NotStarted } from "./orchestrators/index.ts";

const first = "specs/issue-1-opinion.md";
const second = "specs/issue-1-opinion-2.md";

// A design that waits for the owner, in a project with a teammate who challenges it.
async function critic(t: TestContext, options?: Parameters<typeof studio>[1]) {
  const s = await studio(t, options);
  const challenger: Bot = {
    ...{ ...s.bots[0], id: uuid(8), name: "Bot 8", kind: "challenger" },
    instructions: "Doubt.",
  };
  assert.equal((await s.save(challenger)).status, 200);
  await s.designed();
  const c = {
    ...s,
    // What the form sends for the version on screen.
    async question(more: Partial<LaunchRequest> = {}) {
      const version = (await s.detail()).now?.version ?? "0".repeat(64);
      const { workflow: _, ...request } = s.approved({
        profile: "challenger",
        design: { kind: "challenge", version },
        bot: { id: challenger.id, instructions: challenger.instructions },
        ...more,
      });
      return { type: "challenge", id: s.ids.design, request };
    },
    // The ID of the launch.
    async ask() {
      const question = await c.question();
      const { status, body } = await s.send(question);
      assert.equal(status, 200, JSON.stringify(body));
      return question.request.requestId;
    },
    async answered(text = "1. It loses the last page.", path = first) {
      const id = await c.ask();
      s.write(text, path);
      s.end(s.agent(id));
      return id;
    },
    async message(more: object = {}) {
      const { opinion } = await s.detail();
      return {
        ...{ type: "send", id: s.ids.design, requestId: crypto.randomUUID() },
        ...{ version: opinion!.version, message: opinion!.message, ...more },
      };
    },
  };
  return c;
}

for (const tool of ["paseo", "orca"] as const)
  test(`A teammate challenges a design in its worktree in ${tool}, and the owner decides after it`, async (t) => {
    const s = await critic(t, { tool });
    await s.observe();
    const question = await s.question();
    const [answer, again] = [await s.send(question), await s.send(question)];
    assert.deepEqual([answer.status, again.status], [200, 200]);
    const { requestId, prompt } = question.request;
    assert.equal(s.state.started.length, 2);
    const asked = s.state.started.at(-1)!;
    assert.equal(
      asked.prompt,
      prompt.replaceAll(fileBlank, file).replaceAll(opinionBlank, first),
    );
    assert.equal(answer.body.assignment.workspaceId, s.tree);

    // What it wrote until now is not its opinion yet.
    s.write("1. It lo", first);
    const working = await s.detail();
    assert.deepEqual(working.design.opinion, {
      ...{ id: requestId, version: working.now!.version },
      by: {
        ...{ agentId: s.agent(requestId), botId: uuid(8), orchestrator: tool },
      },
      state: { kind: "working" },
    });
    assert.equal(working.opinion, undefined);
    assert.equal(working.design.state.kind, "review");
    for (const decide of [s.approve, s.skip])
      refused(await decide(), 409, /Bot 8 gives a second opinion/);
    refused(await s.send(await s.question()), 409, /Bot 8 gives a second/);
    await s.observe();

    s.write("1. It loses the last page.", first);
    s.end(s.agent(requestId));
    await s.observe();
    const { design, opinion, blocked, notes } = await s.detail();
    assert.deepEqual(design.opinion!.state, { kind: "ready" });
    assert.equal(opinion!.text, "1. It loses the last page.");
    assert.deepEqual([blocked, notes], [undefined, []]);
    assert.deepEqual(await s.status(), []);
    // Its end is news about the design, and not another one about the agent.
    assert.deepEqual(await s.news(), ["design-ready", "design-ready"]);
    assert.equal((await s.approve()).status, 200);
    assert.equal(s.builds().length, 1);
    // Then the page of the design still has it, and the overview only who gave it.
    const decided = await s.detail();
    assert.equal(decided.opinion!.text, opinion!.text);
    assert.deepEqual(decided.design.opinion, design.opinion);
    const { state: _, ...given } = design.opinion!;
    assert.deepEqual((await s.shown())[0].opinion, given);
  });

test("The designer gets the opinion once, with the message that the owner saw", async (t) => {
  const s = await critic(t);
  await s.answered();
  const sent = await s.message();
  assert.match(sent.message, /`specs\/issue-1-opinion\.md`/);
  assert.match(sent.message, /changing the design in `specs\/issue-1\.md`/);
  for (const other of [{ message: "Push it." }, { version: "0".repeat(64) }])
    refused(await s.send({ ...sent, ...other }), 409, /opinion changed since/);
  const answers = await Promise.all([s.send(sent), s.send(sent)]);
  assert.deepEqual(
    answers.map((a) => a.status),
    [200, 200],
  );
  assert.deepEqual(s.state.sent, [
    { id: s.agent(s.ids.design), prompt: sent.message },
  ]);
  const { design, opinion } = await s.detail();
  assert.equal(design.state.kind, "working");
  assert.ok(design.opinion!.sentAt);
  assert.match(opinion!.unsendable!, /already sent/);
  refused(await s.approve(), 409, /designer is working/);

  // The opinion stays, about the version that it read.
  s.write("# Plan\n\nKeep the last page.\n");
  s.rest();
  const later = await s.detail();
  assert.notEqual(later.design.opinion!.version, later.now!.version);
  assert.equal(later.opinion!.text, opinion!.text);
  refused(await s.send(await s.message()), 409, /already sent/);

  // A new one takes its place, in a file of its own.
  await s.answered("Nothing serious.", second);
  const last = await s.detail();
  assert.equal(last.opinion!.text, "Nothing serious.");
  assert.equal(last.design.opinion!.sentAt, undefined);
  assert.deepEqual(last.notes, []);
  assert.deepEqual(await s.status(), []);
});

test("An opinion that cannot be sent says why, and stays there to copy", async (t) => {
  const s = await critic(t);
  await s.answered();
  const sent = await s.message();
  s.state.sent = [];
  writeFileSync(join(s.tree, "other.txt"), "x");
  assert.match((await s.detail()).opinion!.unsendable!, /other changes/);
  refused(await s.send(sent), 409, /other changes/);
  rmSync(join(s.tree, "other.txt"));
  s.set(s.agent(s.ids.design), { reusable: false });
  const { opinion } = await s.detail();
  assert.match(opinion!.unsendable!, /Bot 7 cannot take a message.*in Paseo/);
  assert.equal(opinion!.text, "1. It loses the last page.");
  refused(await s.send(sent), 409, /Bot 7 cannot take a message/);
  s.set(s.agent(s.ids.design), { reusable: true });
  // The tool refuses, so nothing was sent and the owner can try again.
  s.state.answer = () => Promise.reject(new NotStarted("Nothing was sent."));
  refused(await s.send(sent), 409, /Nothing was sent/);
  assert.equal((await s.detail()).design.opinion!.sentAt, undefined);
  s.state.answer = undefined;
  assert.equal((await s.send(sent)).status, 200);
});

test("Only the version on screen of a design that waits is challenged", async (t) => {
  const s = await critic(t, { tool: "orca" });
  const stale = await s.question();
  s.write("Another plan.");
  refused(await s.send(stale), 409, /changed since the page showed it/);
  for (const more of [
    { profile: "investigator" as const },
    { design: { kind: "without" as const } },
    { taskId: "example/app#2" },
    { existingAgentId: s.agent(s.ids.design) },
  ])
    refused(await s.send(await s.question(more)), 400, /Check the teammate/);
  // Also when it changes while the start waits for its turn.
  s.state.queue = async () => s.write("A third plan.");
  refused(await s.send(await s.question()), 409, /changed just now/);
  s.state.queue = undefined;
  assert.equal(s.state.started.length, 1);
  assert.equal((await s.detail()).design.opinion, undefined);
  s.set(s.agent(s.ids.design), { status: "running" });
  refused(await s.send(await s.question()), 409, /designer is working/);
  s.rest();
  // No other form can start it.
  const { request } = await s.question();
  refused(await s.post("launch", request), 400, /from the form of a task/);
  assert.equal((await s.approve()).status, 200);
  s.end(s.agent(s.ids.build));
  refused(await s.send(await s.question()), 409, /waits for you/);
  assert.equal(s.state.started.length, 2);
});

test("Without an opinion, for any reason, the owner can still approve", async (t) => {
  const s = await critic(t);
  s.end(s.agent(await s.ask()), { status: "failed" });
  const { blocked, design, opinion } = await s.detail();
  assert.deepEqual(design.opinion!.state, {
    ...{ kind: "missing", failed: true },
    reason: `The worktree has no file ${first}.`,
  });
  assert.deepEqual([blocked, opinion], [undefined, undefined]);
  assert.equal(await kindOf(s), "review");
  refused(
    await s.send({
      ...{ type: "send", id: s.ids.design, requestId: crypto.randomUUID() },
      ...{ version: "0".repeat(64), message: "Hi." },
    }),
    409,
    /opinion changed since/,
  );
  // The failed one could still write its file.
  await s.answered("One point.", second);
  assert.equal((await s.detail()).opinion!.text, "One point.");
  // A start that reached no agent keeps the opinion that was there.
  s.state.answer = () => Promise.reject(new NotStarted("Not now."));
  refused(await s.send(await s.question()), 409, /Not now/);
  s.state.answer = undefined;
  assert.equal((await s.detail()).opinion!.text, "One point.");
  assert.equal((await s.approve()).status, 200);
});

test("An opinion stays hidden once the project has files in the folder", async (t) => {
  const s = await critic(t);
  await s.answered();
  const { tree } = s;
  mkdirSync(join(s.github, "specs"));
  writeFileSync(join(s.github, "specs/guide.md"), "Guide.");
  memory.add(s.github);
  memory.commit(s.github, "guide");
  memory.fetch(s.root);
  // The next design makes Git show the other files of the folder again.
  const other = { taskId: "example/app#2" };
  assert.equal((await s.send(s.form(other, other))).status, 200);
  assert.deepEqual(s.rules().slice(0, 4), [
    "/specs/",
    "!/specs/",
    "/" + file,
    "/" + first,
  ]);
  assert.deepEqual(await memory.git.uncommittedFiles(tree), []);
});
