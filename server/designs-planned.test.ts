import "../testing/setup.ts";
import { unfilled, uuid } from "./workflows.fixture.ts";
import {
  approval,
  approving,
  file,
  plan as text,
  readers,
  refused,
  studio,
  type Studio,
} from "./designs.fixture.ts";
import {
  after,
  leadWorld,
  step,
  task,
  type LeadWorld,
} from "./roadmaps.fixture.ts";
import { ask as asks, keyOf } from "./final.fixture.ts";
import { withWorkbench } from "./harness.fixture.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { approvePath } from "../shared/approval.ts";
import { cannotWork, fileBlank } from "../shared/designs.ts";
import { withoutSkill } from "../shared/launch-methods.ts";
import {
  asBefore,
  beforeHelpers,
  beforeSharing,
} from "../shared/project-first.ts";
import { type Bot } from "../shared/schema/bots.ts";

// A start of the form with a design, that waits for another agent.
async function planned(s: Studio) {
  await withWorkbench(s);
  const { request, build } = s.form();
  await s.plan("earlier", { ...build, designer: request });
  s.ids = { design: request.requestId, build: build.requestId };
  s.tree = join(s.trees, request.requestId);
  s.state.answers[s.agent(s.ids.build)] = "The work is done.";
  return { request, build };
}

const startedIn = (s: Studio) => s.state.started.map((a) => a.requestId);

test("A planned start with a design starts its designer, then its builder once", async (t) => {
  const s = await studio(t);
  const { request, build } = await planned(s);
  const [waiting] = (await s.read()).plans!.list;
  assert.equal(waiting.id, build.requestId);
  assert.equal(waiting.request.designer!.prompt, request.prompt);
  await s.observe();
  assert.deepEqual(startedIn(s), []);
  await s.restart();
  s.end("earlier");
  await s.observe();
  await s.observe();
  assert.deepEqual(startedIn(s), [s.ids.design]);
  assert.equal(s.state.started[0].prompt.includes("specs/"), true);
  assert.deepEqual((await s.read()).plans!.list, []);
  // The code did not start, and a restart does not forget it.
  await s.restart();
  s.write(text());
  s.rest();
  await s.observe();
  await s.observe();
  assert.equal((await s.shown())[0].state.kind, "review");
  assert.deepEqual(startedIn(s), [s.ids.design]);
  assert.equal((await s.approve()).status, 200);
  await s.restart();
  await s.observe();
  await s.observe();
  assert.deepEqual(startedIn(s), [s.ids.design, s.ids.build]);
  assert.match(s.builds()[0].prompt, /^\$workbench:build Build the approved/);
});

// Starts what the owner planned with this older prompt, and gives what its builder got.
async function startedAs(t: TestContext, olderOf: (prompt: string) => string) {
  const s = await studio(t);
  const { build } = await planned(s);
  const older = olderOf(build.prompt);
  assert.notEqual(older, build.prompt);
  s.sql("UPDATE plans SET record=json_set(record,'$.request.prompt',?)", older);
  s.end("earlier");
  await s.observe();
  await s.observe();
  assert.deepEqual(startedIn(s), [s.ids.design]);
  s.write(text());
  s.rest();
  await s.observe();
  assert.equal((await s.approve()).status, 200);
  assert.equal(
    unfilled(s.builds()[0].prompt),
    older.replaceAll(fileBlank, file),
  );
  return older;
}

test("A planned start from before the update keeps its prompt without the skill, and starts", async (t) => {
  const older = await startedAs(t, (now) => withoutSkill(asBefore(now)));
  assert.match(older, /^Build the approved design/);
});

test("A planned start from before the project came first keeps its exact prompt", async (t) => {
  const older = await startedAs(t, asBefore);
  assert.match(older, /^\$workbench:build Build the approved design/);
});

test("A planned start from when helpers only read keeps its exact prompt", async (t) => {
  const older = await startedAs(t, beforeSharing);
  assert.match(older, /give no code to another agent\./);
});

test("A planned start from before a builder had helpers keeps its exact prompt", async (t) => {
  const older = await startedAs(t, beforeHelpers);
  assert.match(older, /and start no other agent\./);
  assert.match(older, /How you work comes from/);
});

test("A planned start without a design keeps its exact prompt from before too", async (t) => {
  const s = await studio(t);
  await withWorkbench(s);
  const { build } = s.form({}, { design: undefined });
  await s.plan("earlier", build);
  const older = asBefore(build.prompt);
  s.sql("UPDATE plans SET record=json_set(record,'$.request.prompt',?)", older);
  s.end("earlier");
  await s.observe();
  await s.observe();
  assert.equal(unfilled(s.state.started[0].prompt), older);
});

test("Without an approval from before, a prompt of before is refused", async (t) => {
  const s = await studio(t);
  await withWorkbench(s);
  const { request, build } = s.form();
  const answer = await s.send({
    ...{ type: "start", request },
    build: { ...build, prompt: asBefore(build.prompt) },
  });
  refused(answer, 409, /prompt would now be different/);
  assert.deepEqual(startedIn(s), []);
});

test("No other difference is accepted, and an older prompt only in a start that was approved before", async (t) => {
  const s = await studio(t);
  await withWorkbench(s);
  const { request, build } = s.form();
  const older = withoutSkill(asBefore(build.prompt));
  const answer = await s.send({
    ...{ type: "start", request },
    build: { ...build, prompt: older },
  });
  refused(answer, 409, /prompt would now be different/);
  await planned(s);
  s.sql(
    "UPDATE plans SET record=json_set(record,'$.request.prompt',?)",
    older.replace("#1", "#2"),
  );
  s.end("earlier");
  await s.observe();
  await s.observe();
  assert.deepEqual(startedIn(s), []);
  const [{ state }] = (await s.read()).plans!.list;
  assert.match(JSON.stringify(state), /prompt would now be different/);
});

test("A planned start whose designer nobody confirmed starts nothing again", async (t) => {
  const s = await studio(t);
  await planned(s);
  s.state.answer = () => Promise.reject(Error("private"));
  s.end("earlier");
  await s.observe();
  await s.observe();
  s.state.answer = undefined;
  await s.restart();
  await s.observe();
  await s.observe();
  const asked = startedIn(s);
  assert.deepEqual(asked, [s.ids.design]);
});

test("A planned start with a design needs one tool for both bots", async (t) => {
  const s = await studio(t);
  const { request, build } = s.form({ orchestrator: "orca" });
  const answer = await s.post("plans", {
    ...{ type: "create", request: { ...build, designer: request } },
    condition: { type: "task", id: task(2) },
  });
  assert.notEqual(answer.status, 200);
  assert.match(answer.body.error, /same tool/);
  assert.deepEqual((await s.read()).plans!.list, []);
});

test("The Chief of Staff approves the design of a planned start", async (t) => {
  const s = await approving(t);
  await planned(s);
  s.end("earlier");
  await s.observe();
  await s.observe();
  s.write(text());
  s.rest();
  await s.look();
  await s.answer(approval);
  await s.observe();
  await s.observe();
  assert.equal(s.builds().length, 1);
});

const architect = uuid(7);

// A project whose tasks start with a design, and whose Chief of Staff plans its work.
async function plans(t: TestContext, more: Partial<Bot> = {}) {
  const l = await leadWorld(t, {});
  const { w } = l;
  await withWorkbench(w);
  const designer: Bot = {
    ...{ ...w.bots[0], id: architect, name: "Sage", kind: "architect" },
    ...{ instructions: "Draw.", ...more },
  };
  await l.ok("bots", { type: "save", bots: [designer] });
  const workflow = { ...w.workflow, design: architect };
  await l.ok("workflows", { type: "save", workflow });
  const designOf = async (n: number) =>
    (await w.read()).designs!.find((d) => d.taskId === task(n))!;
  return {
    ...l,
    designOf,
    async write(n: number) {
      const { id, path } = await designOf(n);
      const file = join(w.trees, id, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text());
      w.end(w.agent(id));
      await l.look();
    },
    // The Chief of Staff reads the design of this step and approves it.
    async approveDesign() {
      const key = keyOf(readers(w as unknown as Studio).at(-1)!.prompt);
      const { version } = (await asks(w, undefined, key, approvePath)).body
        .design;
      const answer = await asks(w, { version, ...approval }, key, approvePath);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      await l.look();
    },
  };
}

const launched = ({ w }: Pick<LeadWorld, "w">) =>
  w.state.started.map((a) => a.requestId);

test("A step starts with a design, and what waits for it waits for its code", async (t) => {
  const l = await plans(t);
  await l.propose([
    step(1, { direction: "Keep it small." }),
    step(2, { after: after(["step-1", "finished"]) }),
  ]);
  const [first] = (await l.proposed())!.steps;
  assert.equal(first.designerId, architect);
  const { id } = (await l.proposed())!;
  const { prompts } = (await l.w.get(`roadmaps/${id}/prompts`)).body.steps[0];
  assert.match(prompts[0].title, /^Sage · Design/);
  // The direction is for the one who chooses the approach.
  assert.match(prompts[0].prompt, /Keep it small\./);
  assert.doesNotMatch(prompts[1].prompt, /Keep it small\./);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  const design = await l.designOf(1);
  assert.deepEqual(launched(l), [design.id]);
  assert.equal((await l.step(1)).state.kind, "working");
  await l.w.restart();
  // The design ended, and the task did not.
  await l.write(1);
  assert.equal(await l.states(), "1 working, 2 waiting");
  assert.deepEqual(launched(l), [design.id]);
  await l.approveDesign();
  const { launchId } = await l.step(1);
  assert.deepEqual(launched(l), [design.id, launchId]);
  assert.equal(await l.states(), "1 working, 2 waiting");
  assert.match(
    l.w.state.started[1].prompt,
    /^\$workbench:build Build the approved design/,
  );
  await l.w.restart();
  await l.look();
  assert.equal(launched(l).length, 2);
});

// Approves a plan, as it was with this older prompt, and gives what its builder got.
async function builtAs(t: TestContext, olderOf: (prompt: string) => string) {
  const l = await plans(t);
  await l.propose([step(1)]);
  const { id } = (await l.proposed())!;
  const { prompts } = (await l.w.get(`roadmaps/${id}/prompts`)).body.steps[0];
  await l.ok("plans", { type: "pause", paused: true });
  assert.equal((await l.approve()).status, 200);
  const older = olderOf(prompts[1].prompt);
  l.w.sql(
    "UPDATE roadmaps SET record=json_set(record,'$.steps[0].launch.prompt',?)",
    older,
  );
  await l.w.restart();
  await l.ok("plans", { type: "pause", paused: false });
  await l.look();
  await l.write(1);
  await l.approveDesign();
  const { path } = await l.designOf(1);
  const got = unfilled(l.w.state.started.at(-1)!.prompt);
  assert.equal(got, older.replaceAll(fileBlank, path));
  return older;
}

test("A step that was approved before the update keeps its prompt without the skill, and starts", async (t) => {
  const older = await builtAs(t, (now) => withoutSkill(asBefore(now)));
  assert.match(older, /^Build the approved design/);
});

test("A step that was approved before the project came first keeps its exact prompt", async (t) => {
  const older = await builtAs(t, asBefore);
  assert.match(older, /^\$workbench:build Build the approved design/);
  assert.doesNotMatch(older, /How you work comes from/);
});

test("A plan whose designer started cannot be cancelled", async (t) => {
  const s = await studio(t);
  const { build } = await planned(s);
  s.end("earlier");
  await s.observe();
  await s.observe();
  assert.deepEqual(startedIn(s), [s.ids.design]);
  const answer = await s.post("plans", { type: "cancel", id: build.requestId });
  refused(answer, 409, /already started/);
});

test("A step is not tried again while its design has no approval", async (t) => {
  const l = await plans(t);
  await l.run([step(1)]);
  const design = await l.designOf(1);
  l.w.end(l.w.agent(design.id), { status: "failed" });
  await l.look();
  const { launchId, state } = await l.step(1);
  assert.equal(state.kind, "held");
  const { id } = (await l.approved())!;
  refused(
    await l.send({ type: "retry", id, launchId }),
    409,
    /has no approval yet/,
  );
  await l.look();
  assert.deepEqual(launched(l), [design.id]);
});

test("A step whose design cannot work is not finished", async (t) => {
  const l = await plans(t);
  await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  await l.write(1);
  await l.approveDesign();
  const { launchId } = await l.step(1);
  const builder = l.w.agent(launchId!);
  l.w.state.answers[builder] = cannotWork + " the table has no such column.";
  l.w.end(builder);
  await l.look();
  await l.look();
  assert.equal(await l.states(), "1 working, 2 waiting");
  assert.equal(launched(l).length, 2);
});

test("A builder that goes on after an answer of the owner did not finish its step", async (t) => {
  const l = await plans(t);
  const { w } = l;
  await l.run([step(1), step(2, { after: after(["step-1", "finished"]) })]);
  await l.write(1);
  await l.approveDesign();
  const design = await l.designOf(1);
  const builder = w.agent((await l.step(1)).launchId!);
  w.state.agents = w.state.agents.filter((a) => a.id !== w.agent(design.id));
  w.state.answers[builder] = cannotWork + " the table has no such column.";
  w.end(builder);
  await l.look();
  await l.look();
  assert.equal((await l.step(1)).state.kind, "held");
  // The owner answers it in its tool.
  Object.assign(
    w.state.agents.find((a) => a.id === builder)!,
    {
      ...{ status: "running", updatedAt: new Date().toISOString() },
    },
  );
  await l.look();
  assert.equal(launched(l).length, 2);
  assert.equal((await l.step(1)).state.kind, "working");
});

test("A plan keeps why a step has no design while the project has no Architect", async (t) => {
  const l = await plans(t);
  const reason = "It changes one word.";
  await l.propose([step(1, { without: reason })]);
  const design = async (id?: string) => {
    const workflow = { ...l.w.workflow, design: id };
    await l.ok("workflows", { type: "save", workflow });
    // The card is checked again after some minutes.
    l.w.pass(6);
    await l.look();
    const [first] = (await l.proposed())!.steps;
    return [first.without, first.designerId];
  };
  assert.deepEqual(await design(), [undefined, undefined]);
  assert.deepEqual(await design(architect), [reason, undefined]);
});

test("The Chief of Staff leaves out the design of a small task, and the owner can change it", async (t) => {
  const l = await plans(t);
  const reason = "It changes one word.";
  await l.propose([step(1, { without: reason }), step(2, { without: reason })]);
  const seen = async () =>
    (await l.proposed())!.steps.map((s) => [s.without, s.designerId]);
  assert.deepEqual(await seen(), [
    [reason, undefined],
    [reason, undefined],
  ]);
  const { id, version } = (await l.proposed())!;
  const answer = await l.send({
    ...{ type: "edit", id, version, message: true },
    steps: [
      {
        key: "step-1",
        botId: uuid(1),
        direction: "",
        after: [],
        without: reason,
      },
      { key: "step-2", botId: uuid(1), direction: "", after: [] },
    ],
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(await seen(), [
    [reason, undefined],
    [undefined, architect],
  ]);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  const { launchId } = await l.step(1);
  assert.deepEqual(launched(l), [launchId, (await l.designOf(2)).id]);
  // The task keeps the reason, and its code starts as today.
  const run = (await l.w.read()).workflows!.runs.find((r) => r.id === launchId);
  assert.equal(run!.undesigned, reason);
  assert.match(l.w.state.started[0].prompt, /workbench:build/);
});

test("A design that was stopped holds its step, and starts no code", async (t) => {
  const l = await plans(t);
  await l.run([step(1)]);
  await l.write(1);
  const { id } = await l.designOf(1);
  assert.equal((await l.w.post("designs", { type: "stop", id })).status, 200);
  await l.look();
  assert.match(
    JSON.stringify((await l.step(1)).state),
    /The design of its task was stopped\./,
  );
  assert.deepEqual(launched(l), [id]);
});

test("A step whose teammate has another tool than the Architect says so", async (t) => {
  const l = await plans(t, {
    settings: { orchestrator: "orca", account: "codex", provider: "codex" },
  });
  const [problem] = await l.problems([step(1)]);
  assert.match(problem, /Sage uses Orca and Bot 1 uses Paseo/);
  assert.match(problem, /Leave out the design of this step/);
  assert.equal(
    (await l.propose([step(1, { without: "One word." })])).status,
    200,
  );
});

test("While the trigger is empty, a step starts with its code", async (t) => {
  const l = await leadWorld(t, {});
  assert.doesNotMatch(
    JSON.stringify((await l.ask("GET")).body),
    /without a design/i,
  );
  await l.run([step(1)]);
  assert.deepEqual(launched(l), [(await l.step(1)).launchId]);
  assert.deepEqual((await l.w.read()).designs, []);
});
