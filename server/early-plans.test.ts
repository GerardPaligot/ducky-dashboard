import "../testing/setup.ts";
import {
  earlyWorld,
  linkedTo,
  pair,
  type EarlyWorld,
} from "./early.fixture.ts";
import { found } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { after, step, task } from "./roadmaps.fixture.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { misshaped } from "./roadmaps-shape.ts";
import { plan } from "./designs.fixture.ts";
import { openWorkflows } from "./storage/workflows.ts";
import { uuid } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

const code = (...keys: string[]) =>
  after(...keys.map((key) => [key, "code"] as [string, "code"]));

const noteOf = async (l: EarlyWorld, n: number) => {
  const { state } = await l.step(n);
  return "note" in state ? state.note : undefined;
};

test("A step starts from the committed code of an earlier one, before its merge", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  assert.equal(await l.states(), "1 working, 2 waiting");
  const first = await l.code(1, { "src/a.ts": "one" });
  assert.equal(await l.states(), "1 review, 2 working");
  const second = await l.task(2);
  assert.equal(second.head(), first.head());
  const { prompt } = l.w.state.started.at(-1)!;
  assert.match(prompt, new RegExp(`worktree starts at ${first.head()}`));
  assert.match(prompt, /already has the code of these tasks.*"Issue 1"/);
  assert.match(prompt, /Do not fetch or merge the default branch/);
  assert.doesNotMatch(prompt, /origin\/HEAD/);
});

test("The owner reads the messages about the merged code before the approval", async (t) => {
  const l = await earlyWorld(t);
  await l.propose(pair());
  const { id } = (await l.proposed())!;
  const { body } = await l.w.get(`roadmaps/${id}/prompts`);
  const about = (at: number) =>
    body.steps[at].prompts
      .filter((p: { title: string }) => p.title.includes("Get the merged code"))
      .map((p: { prompt: string }) => p.prompt);
  // Only the step that starts early can get them.
  assert.deepEqual(about(0), []);
  assert.ok(about(1).length);
  for (const prompt of about(1))
    assert.match(
      prompt,
      /The tasks whose code this work started from are merged/,
    );
});

test("Two steps that are ready give one start, also with one that is merged", async (t) => {
  const l = await earlyWorld(t);
  await l.run([
    ...[step(1), step(2), step(3)],
    step(4, {
      after: after(
        ["step-1", "code"],
        ["step-2", "code"],
        ["step-3", "merged"],
      ),
    }),
  ]);
  const one = await l.code(1, { "a.ts": "one" });
  const two = await l.code(2, { "b.ts": "two" });
  assert.equal(await l.states(), "1 review, 2 review, 3 working, 4 waiting");
  const three = await l.task(3);
  await three.write({ "c.ts": "three" });
  const { commit } = await l.land(3);
  await three.ready();
  await l.look();
  await l.look();
  const four = await l.task(4);
  const { git } = memory;
  for (const below of [one.head(), two.head(), commit!])
    assert.ok(await git.contains(l.w.root, four.head(), below));
  const names = [`example/app#1 "Issue 1"`, `example/app#2 "Issue 2"`];
  const { prompt } = l.w.state.started.at(-1)!;
  assert.ok(prompt.includes(names.join(", ")), prompt);
  assert.equal(prompt.includes("Issue 3"), false);
});

test("A plan refuses an early start that cannot work, and says why", async (t) => {
  const l = await earlyWorld(t);
  const waits = step(2, { after: code("step-1") });
  const refused = (steps: object[]) => l.problems(steps);
  l.tasks.get(task(2))!.relations = linkedTo(task(1));
  assert.deepEqual(await refused([step(1), waits]), [
    "step-2: Its task and the one of “step-1” block each other in GitHub, so it needs the finished result. Wait for the merge instead.",
  ]);
  l.tasks.get(task(2))!.relations = {
    ...linkedTo()!,
    blocking: { tasks: [], unchecked: 1 },
  };
  assert.deepEqual(await refused([step(1), waits]), [
    "step-2: Ducky cannot read every task that blocks this one or waits for it in GitHub. Wait for the merge instead.",
  ]);
  // It can be read later, so this is no refusal.
  l.tasks.get(task(2))!.relations = undefined;
  const unread = await l.propose([step(1), waits]);
  assert.equal(unread.status, 502, JSON.stringify(unread.body));
  l.tasks.get(task(2))!.relations = linkedTo();
  // The merge closes the issue, so its next step could never start.
  const [closes] = await refused([
    step(1),
    { ...step(2, { after: code("step-1") }), key: "middle" },
    {
      ...step(1, { after: code("middle") }),
      key: "again",
      use: "investigator",
    },
  ]);
  assert.match(closes, /again: .*writes no code|again: The merge of “step-1”/);
  await l.w.post("workflows", {
    ...{ type: "place", sourceId: l.w.root, in: "github", summary: true },
  });
  const [here] = await refused([step(1), waits]);
  assert.match(here, /step-2: This project reviews on GitHub, so/);
});

test("Both teammates of the wait write code, and the earlier step is reviewed in Ducky", async () => {
  const bot = { id: uuid(1), kind: "implementer" } as Bot;
  const own = (n: number, use?: string) =>
    ({
      ...{ key: "step-" + n, taskId: task(n), botId: bot.id, use },
      after: n === 1 ? [] : code("step-1"),
    }) as unknown as Parameters<typeof misshaped>[0][number];
  const problems = (...given: Parameters<typeof misshaped>) =>
    misshaped(...given).map((p) => p.problem);
  assert.deepEqual(problems([own(1), own(2)], [], [bot]), []);
  assert.deepEqual(problems([own(1, "investigator"), own(2)], [], [bot]), [
    "It waits for the code of “step-1”, whose teammate writes no code.",
  ]);
  assert.deepEqual(problems([own(1), own(2, "investigator")], [], [bot]), [
    "Its teammate writes no code, so it cannot start from the code of “step-1”. Wait for the merge instead.",
  ]);
  // It started while the project still reviewed on GitHub.
  const fixed = {
    ...{ ...own(1), state: { kind: "working" } },
    launch: { profile: "auto", workflow: {} },
  } as unknown as Parameters<typeof misshaped>[1][number];
  assert.deepEqual(problems([own(2)], [fixed], [bot]), [
    "The bots do not review “step-1” in Ducky, so Ducky does not know when its code is ready. Wait for the merge instead.",
  ]);
});

test("An earlier step that changes nothing lets the next one start as usual", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  await l.say(1, { answer: "finished", result: "Nothing has to change." });
  await l.look();
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  const { prompt } = l.w.state.started.at(-1)!;
  assert.doesNotMatch(prompt, /not merged yet/);
});

test("A blocker that came after the proposal is refused at the approval", async (t) => {
  const l = await earlyWorld(t);
  assert.equal((await l.propose(pair())).status, 200);
  l.tasks.get(task(2))!.relations = linkedTo(task(1));
  const { body, status } = await l.approve();
  assert.equal(status, 409, JSON.stringify(body));
  const { steps } = (await l.proposed())!;
  assert.match(steps[1].problem!, /block each other/);
  assert.deepEqual(l.started(), []);
});

test("While an agent fixes the earlier step, the start takes the reviewed commit", async (t) => {
  const l = await earlyWorld(t);
  await l.run([step(1), step(2), step(3, { after: code("step-1", "step-2") })]);
  const first = await l.code(1, { "a.ts": "one" });
  await first.reviews([found("The list is empty.")]);
  await l.look();
  assert.match(await first.where(), /waiting fix/);
  // The agent commits, and does not end.
  const reviewed = first.head();
  const fixed = await first.write({ "a.ts": "better" }, "Fix");
  await l.code(2, { "b.ts": "two" });
  const third = await l.task(3);
  const { git } = memory;
  assert.ok(await git.contains(l.w.root, third.head(), reviewed));
  assert.equal(await git.contains(l.w.root, third.head(), fixed), false);
});

test("Once the agent of the earlier step ended, the start takes its last commit", async (t) => {
  const l = await earlyWorld(t);
  await l.run([step(1), step(2), step(3, { after: code("step-1", "step-2") })]);
  const first = await l.code(1, { "a.ts": "one" });
  await first.reviews([found("The list is empty.")]);
  await l.look();
  await first.fixes();
  await l.look();
  await l.pull(1);
  l.w.end(first.author);
  await l.look();
  await l.code(2, { "b.ts": "two" });
  const third = await l.task(3);
  assert.ok(await memory.git.contains(l.w.root, third.head(), first.head()));
});

test("A step does not start early from one that started early", async (t) => {
  const l = await earlyWorld(t);
  await l.run([...pair(), step(3, { after: code("step-2") })]);
  const first = await l.code(1, { "a.ts": "one" });
  await l.code(2, { "b.ts": "two" });
  assert.equal(await l.states(), "1 review, 2 review, 3 waiting");
  assert.equal(
    await noteOf(l, 3),
    "“Issue 2” started early itself, so this step waits for its merge.",
  );
  // Then the next check sees that merge at once.
  const { services } = l.w;
  const { readOutcomes } = services;
  const { launchId } = await l.step(2);
  const fresh: unknown[] = [];
  services.readOutcomes = (repository, wanted, how) => {
    if (wanted.includes("ducky/" + launchId)) fresh.push(how);
    return readOutcomes(repository, wanted, how);
  };
  await l.look();
  assert.ok(fresh.includes("fresh"));
  assert.ok(first);
});

test("Code that conflicts starts nothing before the merges", async (t) => {
  const l = await earlyWorld(t);
  await l.run([step(1), step(2), step(3, { after: code("step-1", "step-2") })]);
  await l.code(1, { "a.ts": "one" });
  const two = await l.code(2, { "a.ts": "two" });
  assert.equal(
    await noteOf(l, 3),
    "The code of “Issue 2” conflicts with other code that this step needs, so it waits for the merges.",
  );
  assert.equal(l.started().length, 2 + l.w.workflow.review!.length * 2);
  await l.land(1);
  // The second task solves its conflict, and merges too.
  await two.write({ "a.ts": "both" });
  const pull = await l.pull(2);
  l.merge(pull);
  await l.look();
  await l.look();
  assert.match(await l.states(), /3 working/);
  const { prompt } = l.w.state.started.at(-1)!;
  assert.doesNotMatch(prompt, /not merged yet/);
});

test("An earlier step that needs the owner starts nothing early", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  const first = await l.task(1);
  await first.write({ "a.ts": "one" });
  l.w.end(first.author);
  await l.w.observe();
  // It names no commit, so nobody knows what is ready.
  first.says("Is this right?");
  await l.look();
  assert.match(await l.states(), /1 (held|review), 2 waiting/);
  assert.equal(await noteOf(l, 2), "“Issue 1” needs you first.");
});

test("Two checks at once, and a restart, start one agent", async (t) => {
  const l = await earlyWorld(t);
  await l.run(pair());
  const first = await l.task(1);
  await first.write({ "a.ts": "one" });
  await first.ready();
  await Promise.all([l.w.observe(), l.w.observe(), l.w.observe()]);
  await l.w.restart();
  await l.look();
  const { launchId } = await l.step(2);
  assert.equal(l.started().filter((id) => id === launchId).length, 1);
  assert.equal(await l.states(), "1 review, 2 working");
});

test("With a design, the builder keeps the start of the designer", async (t) => {
  const l = await earlyWorld(t);
  const { w } = l;
  const architect = uuid(7);
  await l.ok("bots", {
    type: "save",
    bots: [
      {
        ...{ ...w.bots[0], id: architect, name: "Sage", kind: "architect" },
        instructions: "Draw.",
      },
    ],
  });
  const workflow = { ...w.workflow, design: architect };
  await l.ok("workflows", { type: "save", workflow });
  await l.run([
    step(1, { without: "It is small." }),
    step(2, { after: code("step-1") }),
  ]);
  const first = await l.code(1, { "a.ts": "one" });
  const start = first.head();
  const design = (await w.read()).designs!.find((d) => d.taskId === task(2))!;
  const tree = l.treeOf(design.id);
  assert.equal(memory.id(tree), start);
  const starts = () => w.state.started.at(-1)!.prompt;
  assert.match(starts(), /already has the code of these tasks/);
  // Both can change before the approval, and the builder goes on from the same commit.
  await first.write({ "a.ts": "better" }, "Later");
  l.advance({ "other.ts": "other" });
  const { path } = design;
  mkdirSync(join(tree, dirname(path)), { recursive: true });
  writeFileSync(join(tree, path), plan());
  w.end(w.agent(design.id));
  await l.look();
  const { body } = await w.get("designs/" + design.id);
  const approved = await w.post("designs", {
    ...{ type: "approve", id: design.id, version: body.now.version },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await l.look();
  const { launchId } = await l.step(2);
  assert.equal(w.state.started.at(-1)!.requestId, launchId);
  assert.equal(memory.id(tree), start);
  assert.match(starts(), /already has the code of these tasks/);
  assert.match(starts(), /Fetch and merge nothing/);
  assert.doesNotMatch(starts(), /git merge --ff-only/);
  assert.deepEqual((await w.run(launchId)).updates, { ids: [] });
  // Only the run of the builder knows when the branch has the merged code.
  writeFileSync(join(tree, "own.ts"), "own");
  const files = async () => {
    const { body } = await w.get("changes?id=" + w.agent(launchId));
    return body.files.map((f: { path: string }) => f.path);
  };
  assert.ok(!(await files()).includes("a.ts"));
  const store = openWorkflows(w.dbPath);
  t.after(() => store.close());
  const { early } = store.run(launchId)!;
  const base = await memory.git.mergeBase(w.root, "origin/main", start);
  store.change(launchId, {
    early: {
      ...early!,
      end: {
        ...{ at: new Date().toISOString(), onto: base, commit: start },
        ...{ way: "merge", conflicts: [] },
      },
    },
  });
  assert.ok((await files()).includes("a.ts"));
});
