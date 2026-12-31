import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProposedPart } from "../shared/schema/splits.ts";
import { splitSpeaksFor } from "../shared/splits.ts";
import {
  criteria,
  found,
  goal,
  part,
  proposal,
  question,
  splitWorld,
} from "./splits.fixture.ts";

const errorOf = ({ body }: { body: { error: string } }) => body.error;

test("A big task becomes parts that start after one approval", async (t) => {
  const s = await splitWorld(t);
  const launch = await s.refine();
  // The Assistant comes first, and nobody writes code yet.
  assert.equal(s.w.state.started.length, 1);
  assert.equal((await s.shown()).state.kind, "research");
  await s.says(found);
  assert.equal((await s.shown()).state.kind, "splitting");
  await s.says(proposal());
  const proposed = await s.shown();
  assert.equal(proposed.state.kind, "proposed");
  assert.equal(proposed.goal, goal);
  assert.deepEqual(
    proposed.criteria.map((c) => c.text),
    criteria,
  );
  await s.w.observe();
  assert.deepEqual(s.startedParts(), []);
  // Nobody reads a part that nobody approved.
  assert.equal(s.works().length, 0);

  await s.clicks({ type: "approve" });
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  await s.merges(1);
  assert.deepEqual(s.startedParts(), ["Part 1", "Part 2"]);
  assert.equal(await s.parts(), "1 done, 2 working, 3 waiting");
  // The launch of the form starts only when the task stays whole.
  assert.equal(s.launchOf(launch.requestId), undefined);
});

test("A proposal that forgets a criterion is refused, and a corrected one is not", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  await s.says(found);
  const id = await s.current();
  const { body, status } = await s.ask(id, proposal(part(1), part(2)));
  assert.equal(status, 400);
  assert.deepEqual(body.problems, [
    "No sub task has criterion 3: The guide says it.",
  ]);
  assert.ok(body.how.split);
  assert.equal((await s.shown()).state.kind, "splitting");

  const good = proposal();
  assert.equal((await s.ask(id, good)).status, 200);
  // Its answer can have been lost.
  assert.equal((await s.ask(id, good)).status, 200);
  assert.equal((await s.ask(id, proposal(part(1), part(2)))).status, 409);
  assert.equal((await s.shown()).parts.length, 3);
});

test("Every problem of a proposal is named at once, also a missing goal", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  await s.says(found);
  const id = await s.current();
  const { goal: _, ...without } = proposal(
    part(1, { alongside: "Other files." }),
    part(9),
  );
  const { body, status } = await s.ask(id, without);
  assert.equal(status, 400);
  const problems = body.problems.join("\n");
  for (const expected of [
    /The goal of the whole task is missing/,
    /“Part 9” names criteria that the task does not have: 9/,
    /No sub task has criterion 2/,
    /No sub task has criterion 3/,
    /“Part 1” is the first one/,
  ])
    assert.match(problems, expected);
  const one = await s.ask(id, proposal(part(1)));
  assert.match(one.body.problems[0], /2 to 5 sub tasks. This one has 1/);
  // A field that does not exist is a problem too, and the key stays valid.
  assert.equal((await s.ask(id, { answer: "split", more: 1 })).status, 400);
  assert.equal((await s.ask(id, proposal())).status, 200);
});

test("The agents get the criteria, the findings and the answers of the owner", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const research = await s.current();
  const first = (await s.ask(research)).body;
  assert.deepEqual(
    first.criteria.map((c: { n: number }) => c.n),
    [1, 2, 3],
  );
  assert.ok(first.how.found);
  const wrong = { ...question, recommend: "Something else" };
  assert.equal(
    (await s.ask(research, { ...found, questions: [wrong] })).status,
    400,
  );
  await s.says({ ...found, questions: [question] });
  assert.equal((await s.shown()).state.kind, "questions");
  await s.w.observe();
  assert.equal(s.w.state.started.length, 1);

  const two = await s.click({ type: "answer", answers: ["All", "Both"] });
  assert.equal(two.status, 400);
  await s.clicks({ type: "answer", answers: ["All of them"] });
  const given = (await s.ask(await s.current())).body;
  assert.deepEqual(given.found.answers, ["All of them"]);
  assert.equal(given.found.findings, found.findings);
});

test("A task without a list gets the criteria that its agent read", async (t) => {
  const s = await splitWorld(t);
  delete s.tasks.get(s.task)!.criteria;
  await s.refine();
  const id = await s.current();
  assert.equal((await s.ask(id, found)).status, 400);
  await s.says({ ...found, criteria: ["First.", "Second."] });
  assert.deepEqual((await s.shown()).criteria, [
    { n: 1, text: "First." },
    { n: 2, text: "Second." },
  ]);
  // Ducky has them now, so the next agent cannot change them.
  const more = { ...proposal(part(1), part(2)), criteria: ["Another."] };
  assert.equal((await s.ask(await s.current(), more)).status, 400);
});

test("A small task starts as before, without one more agent", async (t) => {
  const s = await splitWorld(t);
  const launch = await s.w.launch(s.form());
  await s.look();
  assert.deepEqual(
    s.w.state.started.map((x) => x.requestId),
    [launch.requestId],
  );
  assert.deepEqual((await s.w.read()).splits, []);
});

test("A task that stays whole starts only after a click, with the findings", async (t) => {
  const s = await splitWorld(t);
  const launch = await s.refine();
  await s.says({ ...found, questions: [question] });
  await s.clicks({ type: "answer", answers: ["All of them"] });
  await s.says({ answer: "whole", reason: "It is one change." });
  const { parts, state, whyWhole } = await s.shown();
  assert.deepEqual(
    [parts, state.kind, whyWhole],
    [[], "proposed", "It is one change."],
  );
  await s.look();
  assert.equal(s.launchOf(launch.requestId), undefined);
  // There is nothing to approve.
  assert.equal((await s.click({ type: "approve" })).status, 409);

  await s.clicks({ type: "whole" });
  const { prompt } = s.launchOf(launch.requestId)!;
  assert.match(prompt, /> The tabs are in `tabs\.ts`\./);
  assert.match(prompt, /> - Which tabs count\? All of them/);
  const after = (await s.shown()).state;
  assert.ok(after.kind === "over");
  assert.equal(after.how, "whole");
});

test("Two approvals at the same time make one agent", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { id, version } = await s.shown();
  const click = { type: "approve", id, version };
  const both = await Promise.all([s.post(click), s.post(click)]);
  assert.deepEqual(
    both.map((b) => b.status),
    [200, 200],
  );
  await s.look();
  assert.deepEqual(s.startedParts(), ["Part 1"]);
  // Also much later.
  assert.equal((await s.post(click)).status, 200);
  const old = await s.post({ type: "whole", id, version });
  assert.equal(old.status, 409);
  assert.equal(errorOf(old), "This split changed. Refresh the page.");
});

test("Two starts of the same form make one split", async (t) => {
  const s = await splitWorld(t);
  const launch = s.form();
  const click = { type: "start", launch };
  const both = await Promise.all([s.post(click), s.post(click)]);
  assert.deepEqual(
    both.map((b) => b.status),
    [200, 200],
  );
  await s.look();
  assert.equal((await s.w.read()).splits!.length, 1);
  assert.equal(s.w.state.started.length, 1);
  const other = await s.post({ type: "start", launch: s.form() });
  assert.equal(other.status, 409);
});

test("The owner changes the parts before the approval", async (t) => {
  const s = await splitWorld(t);
  await s.proposes(
    proposal(
      part(1),
      part(2, { alongside: "It changes other files." }),
      part(3),
    ),
  );
  const titles = async () =>
    (await s.shown()).parts.map((p) => p.title).join(", ");
  const [first, second, third] = (await s.shown()).parts;
  assert.deepEqual([second.after, third.after.length], [[], 2]);

  await s.clicks({ type: "goal", goal: "Another goal." });
  assert.equal((await s.shown()).goal, "Another goal.");
  const edited: Omit<ProposedPart, "alongside"> = {
    ...part(1),
    title: "New title",
  };
  const edit = { type: "edit", key: first.key, design: false } as const;
  await s.clicks({ ...edit, ...edited });
  const wrong = { ...edited, criteria: [{ text: "No.", covers: [8] }] };
  assert.equal((await s.click({ ...edit, ...wrong })).status, 400);

  // It was beside the first one, and not beside any other.
  await s.clicks({ type: "move", key: third.key, to: "up" });
  assert.equal(await titles(), "New title, Part 3, Part 2");
  assert.equal((await s.shown()).parts[2].alongside, undefined);
  assert.equal(
    (await s.click({ type: "move", key: first.key, to: "up" })).status,
    409,
  );

  await s.clicks({ type: "merge", key: third.key });
  const [, joined] = (await s.shown()).parts;
  assert.equal(joined.title, "Part 3 + Part 2");
  assert.equal(joined.key, third.key);
  assert.deepEqual(
    joined.criteria.flatMap((c) => c.covers),
    [3, 2],
  );
  // Two stay, because one alone is the whole task.
  for (const type of ["merge", "remove"] as const) {
    const { body, status } = await s.click({ type, key: first.key });
    assert.equal(status, 409);
    assert.match(body.error, /at least 2 sub tasks/);
  }
});

test("The same click twice changes the parts once", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const { id, parts, version } = await s.shown();
  const click = { type: "remove", id, version, key: parts[0].key };
  assert.equal((await s.post(click)).status, 200);
  assert.equal((await s.post(click)).status, 200);
  assert.equal((await s.shown()).parts.length, 2);
});

test("The owner asks for another proposal, which knows the old one", async (t) => {
  const s = await splitWorld(t);
  await s.proposes();
  const old = await s.shown();
  const key = old.propose!.launchId;
  await s.clicks({ type: "again", text: "Two parts are enough." });
  const { body } = await s.ask(await s.current());
  assert.equal(body.again, "Two parts are enough.");
  assert.equal(body.before.parts.length, 3);
  // The old key opens nothing.
  assert.equal((await s.ask(key)).status, 401);
  const both = part(2, { criteria: [{ text: "Both.", covers: [2, 3] }] });
  await s.says(proposal(part(1), both));
  assert.equal((await s.shown()).parts.length, 2);
});

test("A task that cannot be split is refused before anything starts", async (t) => {
  const s = await splitWorld(t);
  const refused = async (reason: RegExp, launch = s.form()) => {
    const { body, status } = await s.post({ type: "start", launch });
    assert.match(body.error, reason);
    assert.ok(status >= 400 && status < 500, body.error);
  };
  const task = s.tasks.get(s.task)!;
  task.completed = true;
  await refused(/completed/);
  task.completed = false;
  task.openSubtasks = 1;
  await refused(/already has sub tasks/);
  task.openSubtasks = 0;
  const reads = { profile: "investigator", workflow: undefined } as const;
  await refused(/cannot do the sub tasks/, {
    ...s.w.approved({ taskId: s.task, profile: "investigator" }),
    ...reads,
  });
  await s.busy(1);
  await refused(/this task/);
  assert.deepEqual((await s.w.read()).splits, []);
});

test("Without its bots, a project cannot refine a task", async (t) => {
  const s = await splitWorld(t);
  const { bots } = await s.w.read();
  // The Assistant comes first, so both are missing at the end.
  for (const kind of ["architect", "assistant"] as const) {
    const { id, name } = bots!.find((b) => b.kind === kind)!;
    await s.ok("bots", { type: "delete", id });
    const { body, status } = await s.post({ type: "start", launch: s.form() });
    assert.equal(status, 409, name);
    assert.match(
      body.error,
      kind === "architect" ? /no Architect/ : /no Assistant/,
    );
  }
});

test("An agent that ends without an answer needs the owner, who can try again", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const first = await s.current();
  s.w.end(s.w.agent(first));
  s.w.pass(5);
  await s.look();
  const { state } = await s.shown();
  assert.ok(state.kind === "failed");
  assert.equal(state.during, "research");
  // Two clicks start one agent.
  const both = await Promise.all([
    s.solve("retry", first),
    s.solve("retry", first),
  ]);
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409]);
  await s.look();
  assert.equal((await s.shown()).state.kind, "research");
  assert.notEqual(await s.current(), first);
  assert.equal(s.w.state.started.length, 2);
  await s.says(found);
  assert.equal((await s.shown()).state.kind, "splitting");
});

test("Only a split starts its two agents", async (t) => {
  const s = await splitWorld(t);
  for (const profile of ["task-researcher", "task-splitter"] as const) {
    const request = s.w.approved({ profile, taskId: s.task, bot: undefined });
    const alone = { ...request, workflow: undefined };
    const { body, status } = await s.w.post("launch", alone);
    assert.equal(status, 400, JSON.stringify(body));
    assert.equal(s.w.state.started.length, 0);
  }
});

test("A project can keep the suggestion off", async (t) => {
  const s = await splitWorld(t);
  const { sourceId } = s.w.project;
  const turn = async (on: boolean, folder = sourceId) => {
    const request = { type: "refining", sourceId: folder, on };
    const { status } = await s.w.post("workflows", request);
    return [status, (await s.w.read()).workflows!.refining];
  };
  assert.deepEqual(await turn(false), [200, [{ sourceId }]]);
  assert.deepEqual(await turn(true), [200, []]);
  assert.deepEqual(await turn(false, "/other"), [403, []]);
});

test("The split speaks for every agent that prepared it, also after another proposal", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const lost = await s.current();
  s.w.end(s.w.agent(lost));
  s.w.pass(5);
  await s.look();
  await s.solve("retry", lost);
  await s.look();
  const reader = await s.current();
  await s.says(found);
  const first = await s.current();
  await s.says(proposal());
  await s.clicks({ type: "again", text: "Two parts are enough." });
  await s.says(proposal());
  const { splits } = await s.w.read();
  for (const launchId of [lost, reader, first, await s.current()])
    assert.ok(splitSpeaksFor({ launchId, status: "done" }, splits), launchId);
  assert.deepEqual(splits![0].earlier, [lost, first]);
});
