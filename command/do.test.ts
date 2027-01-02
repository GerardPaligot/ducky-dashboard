import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { garden, many, principle } from "../server/compass.fixture.ts";
import { approving } from "../server/designs.fixture.ts";
import { answer, merge, checking } from "../server/final.fixture.ts";
import { cleanup, gardener } from "../server/garden.fixture.ts";
import { rule, start } from "../server/lessons.fixture.ts";
import { found, inFix } from "../server/local.fixture.ts";
import { jobOf, ownWorld, reader } from "../server/own-bots.fixture.ts";
import { leadWorld, step, task } from "../server/roadmaps.fixture.ts";
import { part, proposal, splitWorld } from "../server/splits.fixture.ts";
import {
  taskId,
  uuid,
  world,
  type World,
} from "../server/workflows.fixture.ts";
import { refuses, shown, terminal, twice } from "./flow.fixture.ts";

// An action without a code, and one that reads JSON.
function deciding(w: Pick<World, "page" | "root" | "services">) {
  const json: { value: object } = { value: {} };
  const t = terminal(w, {
    input: async () => Buffer.from(JSON.stringify(json.value)),
  });
  return {
    ...t,
    async once(...args: string[]) {
      const { code, text } = await t.act(...args);
      assert.equal(code, 0, text);
      return text.trim();
    },
    async sends(value: object, ...args: string[]) {
      json.value = value;
      return twice(t.act, ...args, "--stdin");
    },
  };
}

test("do tried and do secret-replaced say what the owner states, and retry never does", async (t) => {
  const l = await inFix(t, [
    found("A token is in it.", { secret: true }),
    found("Another token is in it.", { secret: true, line: 9 }),
  ]);
  const { act } = terminal(l);
  await refuses(act, ["do", "tried", "1"], /nothing that only you can check/);
  const [one, two] = await l.findings();
  await refuses(
    act,
    ["do", "secret-replaced", "1"],
    new RegExp(`${one.id}.*${two.id}`),
  );
  const { shown } = await twice(act, "do", "secret-replaced", "1", one.id);
  assert.equal(
    shown.title,
    "You say that you replaced the secret that this finding is about.",
  );
  assert.doesNotMatch(JSON.stringify(shown), /token/);
  assert.match(shown.warnings[0], /can then go on/);
  assert.equal((await l.task()).local!.secrets, 1);
  l.end(l.author);
  await l.observe();
  await l.observe();
  // The history would show the other one.
  await refuses(act, ["do", "anyway", "1"], /Replace the secret first/);
  await twice(act, "retry", "1");
  assert.equal((await l.task()).local!.secrets, 1);
});

test("do tried shows the text that the last check left for the owner", async (t) => {
  const w = await checking(t);
  const toTry = "Open the list on your phone.";
  await answer(w, { ...merge, toTry });
  await w.observe();
  const { act } = terminal(w);
  const { shown } = await twice(act, "do", "tried", "1");
  assert.match(shown.title, /^You say that you tried/);
  assert.ok(shown.lines.includes("To try yourself: " + toTry));
  await refuses(act, ["do", "tried", "1"], /nothing that only you can check/);
});

test("The marks need no code", async (t) => {
  const w = await world(t, { on: false });
  w.state.listed = true;
  const one = await w.launch({ ...w.approved(), workflow: undefined });
  w.openPull(one, { mine: true, updatedAt: "2026-01-01T00:00:00.000Z" });
  w.end(w.agent(one.requestId));
  await shown(w);
  const { act, once } = deciding(w);
  const agent = w.agent(one.requestId);
  assert.equal(await once("do", "star"), "Project starred");
  assert.deepEqual((await w.read()).starred, [w.project.id]);
  await once("do", "star", "off");
  assert.deepEqual((await w.read()).starred ?? [], []);
  assert.match(await once("do", "quiet", "7"), /^#7 is quiet/);
  assert.match(await once("do", "finished", agent), /^Marked as finished/);
  await once("do", "show-again", agent);
  await refuses(act, ["do", "quiet", "8"], /#8 is not an open pull request/);
  await refuses(act, ["do", "seen", agent], /refused no command/);
  await refuses(act, ["do", "dismiss-worktree"], /no result of a removal/);
  assert.match(await once("pause"), /^Planned starts paused, in every project/);
  assert.equal((await w.read()).plans!.paused, true);
  assert.match(await once("continue"), /Planned agents can start now/);
  assert.match(await once("pause", "tasks"), /does not use the task list now/);
  assert.match(
    await once("continue", "--project", "app"),
    /uses the task list/,
  );
});

test("The owner changes a split, then approves it", async (t) => {
  const s = await splitWorld(t);
  await s.proposes(proposal(part(1), part(2), part(3)));
  const { act, sends } = deciding(s.w);
  await twice(act, "do", "split-goal", "1", "Nobody loses a tab.");
  assert.equal((await s.shown()).goal, "Nobody loses a tab.");
  const parts = async () => (await s.shown()).parts.map((p) => p.title);
  const before = await parts();
  await sends({ title: "Another name" }, "do", "split-edit", "1", "1");
  assert.equal((await parts())[0], "Another name");
  await twice(act, "do", "split-move", "1", "1", "down");
  assert.deepEqual(await parts(), [before[1], "Another name", before[2]]);
  await twice(act, "do", "split-merge", "1", "1");
  assert.equal((await parts()).length, 2);
  await refuses(
    act,
    ["do", "split-remove", "1", "9"],
    /number of one sub task/,
  );
  const { result } = await twice(act, "approve", "1");
  assert.equal(result.state, "done");
  assert.equal((await s.shown()).state.kind, "running");
});

test("The owner changes a plan, approves it with its prompts, and stops it", async (t) => {
  const l = await leadWorld(t, { openPR: true, review: undefined });
  const { body, status } = await l.propose([step(1), step(2)]);
  assert.equal(status, 200, JSON.stringify(body));
  const { id, steps } = (await l.proposed())!;
  const { act, once, sends } = deciding(l.w);
  await once("do", "roadmap-rename", id, "First steps");
  const kept = steps.map(({ after, botId, key }) => ({ after, botId, key }));
  await sends(
    { steps: kept.map((s) => ({ ...s, direction: "Keep it small." })) },
    ...["do", "roadmap-edit", id],
  );
  const { shown } = await twice(act, "approve", id);
  assert.deepEqual(
    shown.prompts.map((p: { name: string }) => p.name),
    [1, 2].flatMap((n) => [
      `Issue ${n}, Bot 1 · Write the code`,
      `Issue ${n}, Open the pull request`,
    ]),
  );
  await l.look();
  assert.equal(l.w.state.started.length, 2);
  await twice(act, "do", "roadmap-stop", id);
  await once("do", "roadmap-dismiss", id);
  assert.deepEqual((await l.w.read()).roadmaps, []);
  // Its conversation has a key of its own, so Ducky does not write there.
  const asked = await act("plan", "What is next?");
  assert.equal(asked.code, 1);
  assert.match(asked.text, /already has a conversation/);
});

test("A teammate challenges a design, and a planned agent can be canceled", async (t) => {
  const s = await approving(t);
  const mine = { type: "approving", sourceId: s.root, by: "you" };
  assert.equal((await s.post("workflows", mine)).status, 200);
  const sage = {
    ...{ ...s.bots[0], id: uuid(8), name: "Sage", kind: "challenger" as const },
  };
  assert.equal((await s.save(sage)).status, 200);
  await s.designed();
  await s.look();
  const { act } = terminal(s);
  await refuses(act, ["do", "design-skip", "1"], /has a design/);
  await twice(act, "do", "design-challenge", "1");
  assert.match(s.state.started.at(-1)!.prompt, /design/i);
  await refuses(act, ["do", "design-challenge", "1"], /gives a second opinion/);
  const condition = { type: "task", id: taskId };
  const request = s.approved({ taskId: task(2) });
  const planned = await s.post("plans", { type: "create", request, condition });
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  const { shown } = await twice(act, "do", "plan-cancel", "2");
  assert.match(shown.lines[1], /^It waits for: /);
  assert.deepEqual((await s.read()).plans!.list, []);
});

test("The owner starts to learn, decides about a rule and closes the rest", async (t) => {
  const l = await start(t);
  const { act, once } = deciding(l.w);
  await twice(act, "do", "learn");
  assert.equal(l.learners().length, 1);
  await refuses(act, ["do", "learn"], /already reads/);
  const rules = [
    rule([101, 102, 103], { text: "Name each list." }),
    rule([102, 103, 104], { text: "Use tabs." }),
  ];
  const { body, status } = await l.ask({ rules });
  assert.equal(status, 200, JSON.stringify(body));
  l.w.end(l.w.agent(l.learners()[0].requestId));
  await l.w.observe();
  const ids = (await l.last())!.rules.map((r) => r.id);
  await twice(act, "approve", ids[0]);
  await twice(act, "refuse", ids[1]);
  assert.deepEqual(
    (await l.last())!.rules.map((r) => r.answer),
    ["accepted", "refused"],
  );
  assert.match(await once("do", "weekly", "on"), /Planned agents can start/);
  await twice(act, "do", "lesson-close");
});

test("The owner decides about the cleanups", async (t) => {
  const g = await gardener(t);
  g.merge(2);
  const { act, once } = deciding(g);
  await twice(act, "do", "garden-look");
  await g.askGardener({ cleanups: [cleanup("One name"), cleanup("Two")] });
  g.end(g.agent(g.gardeners()[0].requestId));
  await g.observe();
  const [one, two] = (await g.read()).garden!.cleanups;
  await refuses(act, ["do", "garden-look"], /Decide about the last cleanups/);
  await twice(act, "do", "garden-change", one.id, "Use one name.");
  await twice(act, "do", "garden-refuse", two.id);
  const { cleanups } = (await g.read()).garden!;
  assert.equal(cleanups.find((c) => c.id === one.id)!.what, "Use one name.");
  assert.ok(cleanups.find((c) => c.id === two.id)!.refused);
  assert.match(await once("do", "garden-starts", "20"), /after 20 merges/);
  assert.match(await once("do", "garden-starts", "never"), /only when you ask/);
  await refuses(act, ["do", "garden-starts", "2"], /Check the values/);
});

test("The owner decides about the principles", async (t) => {
  const g = await garden(t);
  g.decided(many(6));
  const { act, once } = deciding(g);
  await twice(act, "do", "compass-propose");
  const { body } = await g.askAs();
  const [choice] = body.decisions as { id: string }[];
  const sent = await g.askAs({
    principles: [principle("Offline first", [{ choice: choice.id }])],
    ...{ goals: [], questions: [] },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.observe();
  const { proposal: value } = (await g.view()) as never as {
    proposal: { principles: { id: string }[] };
  };
  const [line] = value.principles;
  const { shown } = await twice(
    ...([act, "do", "compass-decide", line.id, "accepted"] as const),
  );
  assert.equal(shown.title, "Accepts “Offline first”.");
  await once("do", "compass-paths", "docs/rules.md", "docs/targets.md");
  await twice(act, "do", "compass-close");
});

test("The owner starts, allows and pauses a bot with a job", async (t) => {
  const o = await ownWorld(t, { jobs: { [reader]: jobOf({ asks: true }) } });
  const { act, once } = deciding(o.w);
  o.newTask();
  await o.look();
  await o.answer();
  const { shown } = await twice(act, "do", "own-allow");
  assert.match(shown.title, /^Lets Reader start/);
  await refuses(act, ["do", "own-start", "Reader"], /Say which task/);
  await once("do", "own-pause", "Reader");
  assert.deepEqual((await o.shown()).paused, [reader]);
  await once("do", "own-pause", "Reader", "off");
  assert.deepEqual((await o.shown()).paused, []);
});
