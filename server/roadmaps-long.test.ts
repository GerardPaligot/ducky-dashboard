import "../testing/setup.ts";
import {
  after,
  leadWorld,
  otherLead,
  step,
  task,
  type LeadWorld,
} from "./roadmaps.fixture.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { launchBranch } from "../shared/launch.ts";
import { memory } from "./repositories.fixture.ts";
import { createOutcomes } from "../services/github/outcomes.ts";

const day = 24 * 60;

// The steps for the tasks with these numbers.
const steps = (from: number, to: number, more: object = {}) =>
  Array.from({ length: to - from + 1 }, (_, i) => step(from + i, more));

const accepted = (answer: { status: number; body: unknown }) =>
  assert.equal(answer.status, 200, JSON.stringify(answer.body));

const kindsOf = async (l: LeadWorld) => {
  const count: Record<string, number> = {};
  for (const { state } of (await l.approved())!.steps)
    count[state.kind] = (count[state.kind] ?? 0) + 1;
  return count;
};

const canAdd = async (l: LeadWorld): Promise<number> =>
  (await l.ask("GET")).body.plans.find(
    (p: { state: string }) => p.state === "running",
  )?.stepsThatYouCanAdd ?? 30;

const solve = async (l: LeadWorld, type: "retry" | "leave", n: number) => {
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(n);
  accepted(await l.send({ type, id, launchId }));
};

test("The plan of a project does not hold back a longer one of another project", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(40);
  const other = await otherLead(l);
  await l.ok("limits", { type: "mac", running: 10 });
  await l.run(steps(1, 10));
  assert.deepEqual(await kindsOf(l), { working: 10 });
  accepted(await other.propose(steps(11, 40)));
  accepted(await other.approve());
  await l.look();
  assert.equal((await other.approved())!.state.kind, "running");
  assert.equal(l.started().length, 10);
  l.w.end(l.w.agent(l.started()[0]));
  l.w.pass(10);
  await l.look();
  assert.equal(l.started().length, 11);
  assert.ok(
    (await other.approved())!.steps.some((s) => s.launchId === l.started()[10]),
  );
});

test("A plan has at most 30 steps that are not over, and the refusal says how many to remove", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(34);
  assert.equal(await canAdd(l), 30);
  for (const [last, remove] of [
    [31, 1],
    [34, 4],
  ])
    assert.deepEqual(await l.problems(steps(1, last)), [
      `A plan has at most 30 steps that are not over. This one has ${last}. Remove ${remove}.`,
    ]);
  assert.equal(await l.proposed(), undefined);
  accepted(await l.propose(steps(1, 30)));
  // Only an approved one takes from what the lead can add.
  assert.equal(await canAdd(l), 30);
  accepted(await l.approve());
  assert.equal(await canAdd(l), 0);
});

test("A new version adds a step for each one that is done or left out", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(35);
  await l.ok("limits", { type: "mac", running: 6 });
  const waiting = steps(7, 10, { after: after("step-6") });
  await l.run([...steps(1, 6), ...waiting]);
  for (const n of [1, 2, 3]) await l.finish(n);
  l.w.end(l.w.agent((await l.step(4)).launchId), { status: "failed" });
  await l.look();
  // It needs the owner, so it is not over.
  assert.equal(await canAdd(l), 23);
  await solve(l, "leave", 4);
  assert.deepEqual(await kindsOf(l), {
    ...{ done: 3, left: 1, working: 2, waiting: 4 },
  });
  assert.equal(await canAdd(l), 24);
  assert.deepEqual(await l.problems([...waiting, ...steps(11, 35)]), [
    "A plan has at most 30 steps that are not over. This one has 31. Remove 1.",
  ]);
  accepted(await l.propose([...waiting, ...steps(11, 34)]));
  accepted(await l.approve());
  assert.equal((await l.approved())!.steps.length, 34);
  assert.equal(await canAdd(l), 0);
});

test("A new version that became too long cannot be approved", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(32);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  await l.ok("plans", { type: "pause", paused: true });
  await l.finish(1);
  // Without step 2, which then starts.
  accepted(await l.propose(steps(3, 32)));
  await l.ok("plans", { type: "pause", paused: false });
  await l.look();
  assert.equal(await l.states(), "1 done, 2 working");
  assert.equal((await l.approve()).status, 409);
  const answer = await l.approve();
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /This one has 31\. Remove 1\.$/);
  assert.equal(await l.states(), "1 done, 2 working");
});

test("Two plans that are approved at the same time start each step once, also after a restart", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(24);
  const other = await otherLead(l);
  await l.ok("limits", { type: "mac", running: "none" });
  accepted(await l.propose(steps(1, 12)));
  accepted(await other.propose(steps(13, 24)));
  const answers = await Promise.all([
    ...[l.approve(), other.approve()],
    ...[l.approve(), other.approve()],
  ]);
  answers.forEach(accepted);
  await Promise.all([l.w.observe(), l.w.observe()]);
  await l.w.restart();
  await l.look();
  assert.equal(l.started().length, 24);
  assert.equal(new Set(l.started()).size, 24);
  assert.deepEqual(await kindsOf(l), { working: 12 });
});

test("The 14 days of a step start again each time a step of its plan is over", async (t) => {
  const l = await leadWorld(t);
  l.addTasks(7);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
    step(4, { after: after("step-3") }),
  ]);
  // The owner planned this one alone.
  await l.w.plan("before", {
    ...{ ...l.w.approved({ taskId: task(5) }), workflow: undefined },
  });
  l.w.pass(10 * day);
  await l.finish(1);
  l.w.pass(10 * day);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 held, 3 waiting, 4 waiting");
  const [alone] = (await l.w.read()).plans!.list;
  assert.deepEqual(alone.state, {
    ...{ kind: "stopped", reason: "14 days have passed." },
  });
  // A step that the owner leaves out is over too.
  l.w.end(l.w.agent((await l.step(2)).launchId), { status: "failed" });
  await l.look();
  await solve(l, "leave", 2);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 left, 3 working, 4 waiting");
  l.w.pass(13 * day);
  await l.look();
  assert.equal((await l.step(4)).state.kind, "waiting");
  await l.finish(3);
  assert.equal((await l.step(4)).state.kind, "working");
});

test("When no step ends for 14 days, those that wait stop, and Try again works", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  l.w.pass(3 * day);
  await l.finish(1);
  // Its pull request opens, and is not merged.
  await l.write(2);
  const pull = await l.openPull(2);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 ready, 3 waiting");
  l.w.pass(15 * day);
  await l.look();
  assert.deepEqual((await l.step(3)).state, {
    ...{ kind: "stopped", reason: "14 days have passed." },
  });
  await solve(l, "retry", 3);
  l.w.pass(13 * day);
  await l.look();
  assert.equal((await l.step(3)).state.kind, "waiting");
  l.merge(pull);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 done, 3 working");
});

test("A plan from before the update gets its 14 days once", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  await l.finish(1);
  l.w.pass(13 * day);
  await l.w.restart(() =>
    l.w.sql("UPDATE roadmaps SET record=json_remove(record, '$.movedAt')"),
  );
  await l.look();
  l.w.pass(10 * day);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 held, 3 waiting");
  l.w.pass(5 * day);
  await l.look();
  assert.equal(await l.states(), "1 done, 2 held, 3 stopped");
});

test("The 14 days that started again stay in a new version", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2), step(3, { after: after("step-1") })]);
  l.w.pass(15 * day);
  await l.look();
  assert.equal(await l.states(), "1 held, 2 held, 3 stopped");
  // A new version keeps a step that the owner tried again.
  await solve(l, "retry", 3);
  l.w.pass(10 * day);
  await l.finish(2);
  accepted(await l.propose([step(4, { after: after("step-1") })]));
  accepted(await l.approve());
  l.w.pass(10 * day);
  await l.look();
  assert.equal(await l.states(), "1 held, 2 done, 3 waiting, 4 waiting");
});

test("A check that changes nothing does not write the plans again", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    ...[step(1), step(2)],
    step(3, { after: after("step-1") }),
    step(4, { after: after("step-2") }),
  ]);
  // Step 4 only waits for the switch.
  await l.ok("plans", { type: "pause", paused: true });
  await l.finish(2);
  const db = new DatabaseSync(l.w.dbPath);
  t.after(() => db.close());
  db.exec(`CREATE TABLE written (id TEXT);
    CREATE TRIGGER watch AFTER UPDATE ON roadmaps
      BEGIN INSERT INTO written VALUES (new.id); END`);
  const writes = () =>
    db.prepare("SELECT count(*) AS n FROM written").get()!.n as number;
  await l.look();
  assert.equal(writes(), 0);
  await l.finish(1);
  assert.ok(writes() > 0);
});

test("One check asks GitHub and the tracker once for each thing, and nothing for a step that must wait", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  const { services, state } = w;
  l.addTasks(100);
  await l.ok("limits", { type: "mac", running: 4 });
  const leads = [
    { propose: l.propose, approve: l.approve, approved: l.approved },
    await otherLead(l, 40),
    await otherLead(l, 50),
  ];
  // Ten wait for the merge of the first, nine for the end of its agent, and ten also for
  // a step that is not over.
  const plan = (from: number) => [
    step(from),
    ...steps(from + 1, from + 10, { after: after("step-" + from) }),
    ...steps(from + 11, from + 19, {
      after: after(["step-" + from, "finished"]),
    }),
    ...steps(from + 20, from + 29, {
      after: after("step-" + from, "step-" + (from + 1)),
    }),
  ];
  const firsts = [1, 32, 63];
  for (const [i, lead] of leads.entries()) {
    accepted(await lead.propose(plan(firsts[i])));
    accepted(await lead.approve());
  }
  const alone = { ...w.approved({ taskId: task(99) }), workflow: undefined };
  await w.plan("before", alone);
  w.end("before");
  await l.look();
  assert.equal(l.started().length, 4);
  // The agent that the owner planned alone keeps the only place.
  await l.ok("limits", { type: "mac", running: 1 });
  for (const [i, lead] of leads.entries()) {
    const [{ launchId }] = (await lead.approved())!.steps;
    memory.commit(join(w.trees, launchId), "Work");
    w.end(w.agent(launchId));
    const pull = {
      ...{ number: 70 + i, branch: launchBranch(launchId), title: "Change" },
      ...{ state: "OPEN" as const, base: "main" },
    };
    l.pulls.push(pull);
    l.merge(pull);
  }
  await l.look();
  // One more for the first that is over, so that 30 wait in each project.
  for (const [i, lead] of leads.entries()) {
    const [, ...rest] = plan(firsts[i]);
    accepted(await lead.propose([...rest, step(firsts[i] + 30)]));
    accepted(await lead.approve());
    const { steps } = (await lead.approved())!;
    const waiting = steps.filter((s) => s.state.kind === "waiting");
    assert.deepEqual([waiting.length, steps.length], [30, 31]);
  }
  await l.look();
  const { readMerge, readOpenPR, readProjectSources, readTaskDetail } =
    services;
  let asked: string[] = [];
  let [now, most] = [0, 0];
  const watch =
    <Args extends unknown[], T>(
      name: string,
      read: (...args: Args) => Promise<T>,
    ) =>
    async (...args: Args) => {
      asked.push(
        [name, ...args.slice(0, 2).map((a) => JSON.stringify(a))].join(" "),
      );
      most = Math.max(most, ++now);
      try {
        await new Promise((resolve) => setImmediate(resolve));
        return await read(...args);
      } finally {
        now--;
      }
    };
  Object.assign(services, {
    readMerge: watch("merge", readMerge),
    readOpenPR: watch("pull", readOpenPR),
    readProjectSources: watch("project", readProjectSources),
    readTaskDetail: watch("task", readTaskDetail),
  });
  const quoted = (value: unknown) => JSON.stringify(value);
  const merges = [70, 71, 72].map((n) => `merge "example/app" ${n}`);
  // Ready but for a place.
  const ready = firsts.flatMap((first) =>
    [...steps(first + 1, first + 19), step(first + 30)].map(
      ({ taskId }) => `task ${quoted(taskId)} "example/app"`,
    ),
  );
  await w.observe();
  assert.deepEqual(asked.toSorted(), [...merges, ...ready].toSorted());
  assert.ok(most > 1 && most <= 8, String(most));
  assert.equal(l.started().length, 4);
  // A failure is shared too.
  asked = [];
  state.githubDown = true;
  await w.observe();
  assert.deepEqual(
    asked.filter((a) => a.startsWith("merge")).toSorted(),
    merges,
  );
  assert.equal(new Set(asked).size, asked.length);
});

test("A step starts at the first check after the merge that it waits for", async (t) => {
  const l = await leadWorld(t);
  // With the real cache, which gives an older answer while it reads a new one.
  l.w.services.readOutcomes = createOutcomes(async (_, args) => {
    const shown = (p: (typeof l.pulls)[number]) => ({
      ...{ number: p.number, title: p.title, state: p.state },
      url: "https://github.com/example/app/pull/" + p.number,
      isCrossRepository: false,
    });
    const wanted = args
      .at(-1)!
      .matchAll(/(p\d+): \w+\((?:number: (\d+)|headRefName: "([^"]+)")/g);
    return {
      data: {
        repository: Object.fromEntries(
          [...wanted].map(([, name, number, branch]) => [
            name,
            number
              ? shown(l.pulls.find((p) => p.number === Number(number))!)
              : {
                  nodes: l.pulls.filter((p) => p.branch === branch).map(shown),
                },
          ]),
        ),
      },
    };
  });
  await l.run([
    step(1),
    step(2, { after: after("step-1") }),
    step(3, { after: after("step-2") }),
  ]);
  const check = async () => {
    l.w.pass(1);
    await l.w.observe();
  };
  for (const n of [1, 2]) {
    await l.write(n);
    const pull = await l.openPull(n);
    for (let i = 0; i < 3; i++) await check();
    assert.equal((await l.step(n)).state.kind, "ready");
    assert.equal(l.started().length, n);
    l.merge(pull);
    await check();
    assert.equal(l.started().length, n + 1);
  }
});

test("A step asks nothing about a merge while another step before it is not over", async (t) => {
  const l = await leadWorld(t);
  await l.run([
    ...[step(1), step(2)],
    step(3, { after: after("step-1", "step-2") }),
  ]);
  const { services } = l.w;
  const { readMerge } = services;
  const asked = new Set<number>();
  services.readMerge = (repository, number) => {
    asked.add(number);
    return readMerge(repository, number);
  };
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 working, 3 waiting");
  assert.deepEqual([...asked], []);
  await l.finish(2);
  assert.equal(await l.states(), "1 done, 2 done, 3 working");
  assert.deepEqual([...asked], [71, 72]);
});

test("Steps that start together read the tasks of their project once, and each one looks again before it starts", async (t) => {
  const l = await leadWorld(t);
  const { services } = l.w;
  const { forgetTasks, readTaskDetail } = services;
  let lists = 0;
  const tasks: string[] = [];
  accepted(await l.propose(steps(1, 3)));
  accepted(await l.approve());
  services.forgetTasks = (...asked) => {
    lists++;
    forgetTasks(...asked);
  };
  services.readTaskDetail = (...asked) => {
    tasks.push(asked[0]);
    return readTaskDetail(...asked);
  };
  await l.w.observe();
  assert.equal(l.started().length, 3);
  assert.equal(lists, 1);
  for (const n of [1, 2, 3])
    assert.ok(tasks.filter((id) => id === task(n)).length > 1);
});

test("A step whose task is done while Ducky prepares it does not start", async (t) => {
  const l = await leadWorld(t);
  accepted(await l.propose([step(1), step(2)]));
  accepted(await l.approve());
  const { services } = l.w;
  const { forgetTasks } = services;
  services.forgetTasks = (...asked) => {
    l.tasks.get(task(1))!.completed = true;
    forgetTasks(...asked);
  };
  await l.look();
  assert.equal(await l.states(), "1 stopped, 2 working");
});
