import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { topicOf } from "../shared/roadmaps.ts";
import { after, leadWorld, step, task } from "./roadmaps.fixture.ts";
import {
  accepted,
  recordsOf,
  refusedWith,
  several,
} from "./roadmaps-several.fixture.ts";

test("A circle through two plans is refused, and names each plan", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  const changes = topicOf(await p.plan("Speed"));
  const [problem] = await l.problems(
    [step(2, { after: after("step-1"), ...(await p.waits("Search", 3)) })],
    { changes },
  );
  assert.match(problem, /wait for each other/);
  assert.match(problem, /Search/);
  // Two plans can wait for each other without a circle.
  await p.version("Speed", [
    step(2, { after: after("step-1") }),
    step(4, await p.waits("Search", 3)),
  ]);
  accepted(await p.approve("Speed"));
});

test("A circle through three plans is refused", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  await p.run("Themes", [step(4, await p.waits("Search", 3))]);
  const [problem] = await l.problems(
    [step(2, { after: after("step-1"), ...(await p.waits("Themes", 4)) })],
    { changes: topicOf(await p.plan("Speed")) },
  );
  assert.match(problem, /wait for each other/);
  assert.match(problem, /Search/);
  assert.match(problem, /Themes/);
});

test("Of two versions that make a circle only together, the second cannot be approved", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3), step(4, { after: after("step-3") })]);
  await p.version("Speed", [
    step(2, { after: after("step-1"), ...(await p.waits("Search", 4)) }),
  ]);
  await p.version("Search", [
    step(4, { after: after("step-3"), ...(await p.waits("Speed", 2)) }),
  ]);
  accepted(await p.approve("Speed"));
  refusedWith(await p.approve("Search"), /wait for each other/);
  assert.deepEqual((await p.plan("Search")).steps[1].afterPlans, undefined);
});

test("A wait for what is not there is refused", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  const plan = topicOf(await p.plan("Speed"));
  const waits = (more: object) =>
    l.problems(
      [
        step(3, {
          afterPlans: [{ plan, step: "step-2", until: "merged", ...more }],
        }),
      ],
      { name: "Search" },
    );
  for (const [more, text] of [
    [{ plan: crypto.randomUUID() }, /plan/],
    [{ step: "step-9" }, /step-9/],
  ] as const) {
    const [problem] = await waits(more);
    assert.match(problem, /^step-3: /);
    assert.match(problem, text);
  }
  // A new version cannot give the awaited key to another task.
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  const [problem] = await l.problems([{ ...step(4), key: "step-2" }], {
    changes: plan,
  });
  assert.match(problem, /Keep its task, or give the new step another key/);
});

test("The check every five minutes keeps the waits and the files of a proposal", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  const files = ["src/a.ts", "docs"];
  await p.propose("Search", [
    step(2, { ...(await p.waits("Speed", 1)), files }),
  ]);
  const { version, steps } = await p.proposal("Search");
  l.w.pass(6);
  await l.look();
  assert.equal((await p.proposal("Search")).version, version);
  // It is written again after a change of the task.
  l.tasks.get(task(2))!.digest = "second";
  l.w.pass(6);
  await l.look();
  const next = await p.proposal("Search");
  assert.notEqual(next.version, version);
  for (const { afterPlans, files: guess } of [steps[0], next.steps[0]]) {
    assert.deepEqual(afterPlans, (await p.waits("Speed", 1)).afterPlans);
    assert.deepEqual(guess, files);
  }
});

test("An edit keeps, changes or removes the waits for other plans", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  const { afterPlans } = await p.waits("Speed", 1);
  await p.propose("Search", [step(2, { afterPlans })]);
  const edit = async (more: object) => {
    const { id, steps, version } = await p.proposal("Search");
    const [{ after, botId, direction, key }] = steps;
    accepted(
      await l.send({
        ...{ type: "edit", id, version, message: false },
        steps: [{ key, botId, direction, after, ...more }],
      }),
    );
    return (await p.proposal("Search")).steps[0].afterPlans;
  };
  // A page from before the update does not send them.
  assert.deepEqual(await edit({}), afterPlans);
  const finished = [{ ...afterPlans[0], until: "finished" }];
  assert.deepEqual(await edit({ afterPlans: finished }), finished);
  assert.equal(await edit({ afterPlans: [] }), undefined);
});

test("A step that ends without a pull request needs the owner when another plan waits for its merge", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1))]);
  l.w.end(l.w.agent((await l.step(1)).launchId));
  l.w.pass(10);
  await l.look();
  assert.equal(await p.states("Speed"), "1 held");
  // The owner is asked there, so this one only waits.
  assert.equal(await p.states("Search"), "2 waiting");
});

test("The fourteen days of a step begin at the last move of the other plan", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  const days = (n: number) => l.w.pass(n * 24 * 60);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  days(13);
  await l.finish(1);
  assert.equal(await p.states("Speed"), "1 done, 2 working");
  days(13);
  await l.look();
  assert.equal(await p.states("Search"), "3 waiting");
  days(2);
  await l.look();
  assert.equal(await p.states("Search"), "3 stopped");
  const { state } = await p.step("Search", 3);
  assert.ok(state.kind === "stopped" && !state.lost);
});

test("A dismissed plan stays only as long as a step still reads it", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1))]);
  await l.ok("plans", { type: "pause", paused: true });
  await l.finish(1);
  await l.look();
  assert.equal((await p.plan("Speed")).state.kind, "done");
  assert.equal(await p.states("Search"), "2 waiting");
  await p.act("Speed", "dismiss");
  assert.deepEqual(
    (await p.all()).map((r) => r.name),
    ["Search"],
  );
  const kept = () => recordsOf(l.w.dbPath).map((r) => r.name);
  assert.equal(kept().length, 2);
  // Its task is free, and the Chief of Staff does not see it.
  const { body } = await l.ask("GET");
  assert.deepEqual(
    body.plans.map((r: { name: string }) => r.name),
    ["Search"],
  );
  await l.ok("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(await p.states("Search"), "2 working");
  await l.look();
  assert.deepEqual(kept(), ["Search"]);
});

test("A dismissed plan also goes when no other plan is left", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1))]);
  await l.ok("plans", { type: "pause", paused: true });
  await l.finish(1);
  await l.look();
  await p.act("Speed", "dismiss");
  await p.act("Search", "stop");
  await p.act("Search", "dismiss");
  await l.look();
  assert.deepEqual(recordsOf(l.w.dbPath), []);
});

test("A stop of the other plan while the agent starts does not undo the start", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await l.ok("limits", { type: "mac", running: 1 });
  await p.run("Speed", [step(1), step(2)]);
  await p.run("Search", [step(3, await p.waits("Speed", 1))]);
  await l.finish(1);
  await l.ok("limits", { type: "mac", running: 3 });
  l.w.state.answer = async () => {
    l.w.state.answer = undefined;
    await p.act("Speed", "stop");
  };
  await l.look();
  await l.look();
  assert.equal(await p.states("Search"), "3 working");
  assert.equal(l.started().length, 3);
});

test("A stop just before the start holds the agent back", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2)]);
  await p.run("Search", [step(3, await p.waits("Speed", 1, "finished"))]);
  // Ducky reads the task again just before the start, and the owner leaves its step out.
  const { readTaskDetail } = l.w.services;
  let isStopped = false;
  l.w.services.readTaskDetail = async (...asked) => {
    if (asked[0] === task(3) && !isStopped) {
      isStopped = true;
      await p.act("Speed", "stop");
    }
    return readTaskDetail(...asked);
  };
  l.w.pass(6);
  await l.look();
  await p.act("Speed", "stop").catch(() => {});
  await l.look();
  assert.equal(await p.states("Search"), "3 stopped");
  assert.equal(l.started().length, 2);
});

test("After a crash between the stop and the question, the next look asks", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", 2))]);
  const { id } = await p.plan("Speed");
  await l.ok("plans", { type: "pause", paused: true });
  await l.w.restart(() =>
    l.w.sql(
      `UPDATE roadmaps SET record = json_set(record, '$.state.kind', 'stopped') WHERE id = '${id}'`,
    ),
  );
  // Also while planned starts are paused.
  await l.look();
  const { state } = await p.step("Search", 3);
  assert.ok(state.kind === "stopped" && state.lost, JSON.stringify(state));
});

test("A proposal keeps what it waits for in a plan that the owner dismisses", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.propose("Search", [step(2, await p.waits("Speed", 1))]);
  await l.finish(1);
  await l.look();
  await p.act("Speed", "dismiss");
  await l.look();
  accepted(await p.approve("Search"));
  await l.look();
  assert.equal(await p.states("Search"), "2 working");
  await l.look();
  // Nothing reads it any more.
  assert.equal(recordsOf(l.w.dbPath).length, 1);
});
