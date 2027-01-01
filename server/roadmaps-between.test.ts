import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { topicOf } from "../shared/roadmaps.ts";
import { type Until } from "../shared/schema/roadmaps.ts";
import { losers } from "../shared/state/plans-between.ts";
import { earlyWorld } from "./early.fixture.ts";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";
import { accepted, refusedWith, several } from "./roadmaps-several.fixture.ts";

const untils: Until[] = ["finished", "code", "merged"];

// "Speed" has a step that runs and one after it. A step of "Search" waits for one of them.
async function waiting(t: TestContext, until: Until, n: number) {
  const l = await earlyWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [step(3, await p.waits("Speed", n, until))]);
  assert.equal(await p.states("Search"), "3 waiting");
  return { l, p };
}

type Waiting = Awaited<ReturnType<typeof waiting>>;

const fail = async ({ l }: Pick<Waiting, "l">, n: number) => {
  l.w.end(l.w.agent((await l.step(n)).launchId), { status: "failed" });
  await l.look();
};

// What the plan with the step says after each act of the owner on the other plan.
const acts: Record<string, [n: number, (w: Waiting) => Promise<void>, RegExp]> =
  {
    "is stopped": [
      2,
      ({ p }) => p.act("Speed", "stop"),
      /^The plan “Speed” was stopped before “Issue 2” was over\.$/,
    ],
    "leaves the step out": [
      1,
      async (w) => {
        await fail(w, 1);
        accepted(await w.p.solve("Speed", 1, "leave"));
      },
      /^“Issue 1” in the plan “Speed” was left out\.$/,
    ],
    "gets a version without the step": [
      2,
      async ({ l, p }) => {
        await p.version("Speed", [step(4)]);
        const { loses } = await p.proposal("Speed");
        const plan = topicOf(await p.plan("Search"));
        assert.deepEqual(loses, [{ plan, step: "step-3" }]);
        accepted(await p.approve("Speed"));
        assert.equal(l.started().length, 1);
      },
      /^“Issue 2” is not in the plan “Speed” any more\.$/,
    ],
    "is stopped and dismissed": [
      2,
      async ({ p }) => {
        await p.act("Speed", "stop");
        await p.act("Speed", "dismiss");
      },
      /^The plan “Speed” was stopped before “Issue 2” was over\.$/,
    ],
  };

for (const until of untils)
  for (const [name, [n, act, text]] of Object.entries(acts))
    test(`A step that waits for one that is ${until} needs the owner at once when its plan ${name}`, async (t) => {
      const w = await waiting(t, until, n);
      const { l, p } = w;
      await act(w);
      // Without another look of Ducky.
      const { state } = await p.step("Search", 3);
      assert.equal(state.kind, "stopped", JSON.stringify(state));
      assert.ok(state.kind === "stopped" && state.lost);
      assert.match(state.reason, text);
      const { launchId } = await p.step("Search", 3);
      await l.look();
      assert.equal(await p.states("Search"), "3 stopped");
      assert.ok(!l.started().includes(launchId));
      refusedWith(
        await p.solve("Search", 3, "retry"),
        /Choose Go on without it, or leave it out/,
      );
      accepted(await p.solve("Search", 3, "without"));
      await l.look();
      await l.look();
      assert.equal(await p.states("Search"), "3 working");
      assert.equal(l.started().filter((id) => id === launchId).length, 1);
    });

test("A step starts from the code of the other plan, and one that needs the merge waits for it", async (t) => {
  const l = await earlyWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1, "code"))]);
  await p.run("Themes", [
    step(3, await p.waits("Speed", 1, "merged")),
    step(4, { after: after("step-3") }),
  ]);
  assert.equal(await p.states("Search"), "2 waiting");
  const one = await l.code(1, { "src/a.ts": "one" });
  await l.look();
  assert.equal(await p.states("Search"), "2 working");
  assert.equal(await p.states("Themes"), "3 waiting, 4 waiting");
  const two = await l.task(2);
  assert.equal(two.head(), one.head());
  // Its workflow brings the merged code in later.
  const { prompt } = l.w.state.started.at(-1)!;
  assert.match(prompt, /already has the code of these tasks.*"Issue 1"/);
  const { steps: following } = await two.shown();
  assert.ok(following.some((s) => s.id === "update"));
  await one.approved();
  await l.land(1);
  await l.look();
  await l.look();
  assert.equal(await p.states("Speed"), "1 done");
  assert.equal(await p.states("Themes"), "3 working, 4 waiting");
});

test("A step that waits until the other one is finished does not wait for its merge", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1, "finished"))]);
  assert.equal(await p.states("Search"), "2 waiting");
  await l.write(1);
  await l.openPull(1);
  await l.look();
  assert.equal(await p.states("Search"), "2 working");
  assert.notEqual((await p.step("Speed", 1)).state.kind, "done");
});

test("A wait that is met stays met when the other plan is stopped", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2)]);
  // Both work before there is only one place. Otherwise either of them can take it first.
  assert.equal(await p.states("Speed"), "1 working, 2 working");
  await l.ok("limits", { type: "mac", running: 1 });
  await p.run("Search", [step(3, await p.waits("Speed", 1))]);
  await l.finish(1);
  // Step 2 keeps the only place.
  assert.equal(await p.states("Speed"), "1 done, 2 working");
  await p.act("Speed", "stop");
  assert.equal(await p.states("Search"), "3 waiting");
  await l.finish(2);
  await l.look();
  assert.equal(await p.states("Search"), "3 working");
});

test("Without the lost wait, the step still waits for its other steps", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [
    step(3),
    step(4, { after: after("step-3"), ...(await p.waits("Speed", 2)) }),
  ]);
  await p.act("Speed", "stop");
  assert.equal(await p.states("Search"), "3 working, 4 stopped");
  accepted(await p.solve("Search", 4, "without"));
  await l.look();
  assert.equal(await p.states("Search"), "3 working, 4 waiting");
  // A second click changes nothing.
  refusedWith(await p.solve("Search", 4, "without"), /This step changed/);
  await l.finish(3);
  assert.equal(await p.states("Search"), "3 done, 4 working");
  assert.equal(l.started().length, 3);
});

test("What waited for a step that is left out does not get its lost wait", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  await p.run("Search", [
    step(3, await p.waits("Speed", 2)),
    step(4, { after: after("step-3") }),
  ]);
  await p.act("Speed", "stop");
  assert.equal(await p.states("Search"), "3 stopped, 4 waiting");
  accepted(await p.solve("Search", 3, "leave"));
  await l.look();
  assert.equal(await p.states("Search"), "3 left, 4 working");
});

test("What waited for a step that is left out waits for the other plan too", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [
    step(2, await p.waits("Speed", 1)),
    step(3, { after: after("step-2") }),
  ]);
  // Both waited too long.
  l.w.pass(15 * 24 * 60);
  await l.look();
  assert.equal(await p.states("Search"), "2 stopped, 3 stopped");
  accepted(await p.solve("Search", 2, "leave"));
  accepted(await p.solve("Search", 3, "retry"));
  await l.look();
  assert.equal(await p.states("Search"), "2 left, 3 waiting");
  await l.finish(1);
  await l.look();
  assert.equal(await p.states("Search"), "2 left, 3 working");
});

test("A new try does not ask again about a wait that was met before the start", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1)]);
  await p.run("Search", [step(2, await p.waits("Speed", 1))]);
  await l.finish(1);
  assert.equal(await p.states("Search"), "2 working");
  await p.act("Speed", "dismiss");
  l.w.end(l.w.agent((await l.step(2)).launchId), { status: "failed" });
  await l.look();
  accepted(await p.solve("Search", 2, "retry"));
  await l.look();
  assert.equal(await p.states("Search"), "2 working");
  assert.equal(l.started().length, 3);
});

// "Speed" ended with its first step done. A new plan with the same topic has another task there.
async function reused(l: Awaited<ReturnType<typeof leadWorld>>) {
  const p = several(l);
  l.addTasks(7);
  await p.run("Speed", [step(1), step(2)]);
  const topic = topicOf(await p.plan("Speed"));
  await l.finish(1);
  await p.version("Speed", [step(3)]);
  await p.act("Speed", "stop");
  const again = () =>
    l.propose([{ ...step(4), key: "step-1" }], { changes: topic });
  const waits = {
    afterPlans: [{ plan: topic, step: "step-1", until: "merged" }],
  };
  return { again, p, waits };
}

test("A step waits for the plan that runs, not for an older one with the same key", async (t) => {
  const l = await leadWorld(t);
  const { again, p, waits } = await reused(l);
  accepted(await again());
  accepted(await p.approve("Speed"));
  await l.look();
  assert.equal(await p.states("Speed"), "1 working");
  await p.run("Search", [step(5, waits)]);
  await l.look();
  assert.equal(await p.states("Search"), "5 waiting");
  // Also once that plan ended. The step of the older one is another task.
  await p.act("Speed", "stop");
  assert.equal(await p.states("Search"), "5 stopped");
});

test("A new plan cannot use the key of a step that another plan waits for", async (t) => {
  const l = await leadWorld(t);
  const { again, p, waits } = await reused(l);
  await l.ok("plans", { type: "pause", paused: true });
  await p.run("Search", [step(5, waits)]);
  assert.equal(await p.states("Search"), "5 waiting");
  refusedWith(await again(), /A step of another plan waits for this one/);
});

test("The page names the steps that a stop takes a wait from, and no others", async (t) => {
  const l = await earlyWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2)]);
  await l.code(1, { "src/a.ts": "one" });
  await l.ok("plans", { type: "pause", paused: true });
  await p.run("Search", [
    step(3, await p.waits("Speed", 1, "code")),
    step(4, await p.waits("Speed", 2, "code")),
  ]);
  const named = losers(await p.plan("Speed"), await l.w.read());
  assert.deepEqual(
    named.map(({ step }) => step.key),
    ["step-4"],
  );
  await p.act("Speed", "stop");
  await l.look();
  assert.equal(await p.states("Search"), "3 waiting, 4 stopped");
});
