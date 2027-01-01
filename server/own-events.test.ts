import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type OwnStart } from "../shared/schema/own-bots.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { launchBranch } from "../shared/launch.ts";
import { withServices } from "../shared/services.ts";
import { listKey, withoutList } from "../shared/tasks.ts";
import { pullOf, reader, writer } from "./own-bots.fixture.ts";
import { type OpenNews } from "./open-news.ts";
import { createOwnEvents } from "./own-events.ts";
import { type Services } from "./services.ts";
import { NotThere } from "./sources/roles.ts";
import { openStores } from "./storage/index.ts";
import { broken, mainAt, uuid } from "./workflows.fixture.ts";

const project = withServices({
  ...{ id: uuid(1), name: "App", sourceId: "/app", workspaceId: "/app" },
  ...{ repository: "example/app", tasks: { tracker: "github" } },
} as Omit<LinkedProject, "services">);

const taskOf = (n: number, more: Partial<Task> = {}): Task => ({
  ...{ id: "example/app#" + n, title: "Issue " + n, url: "" },
  ...more,
});

const launchOf = (
  requestId: string,
  more: Partial<Assignment> = {},
): Assignment => ({
  ...{ requestId, projectId: project.id, profile: "auto", provider: "codex" },
  ...{ orchestrator: "paseo", status: "started" },
  ...{ createdAt: new Date().toISOString(), ...more },
});

const agentOf = (
  launchId: string,
  status: Agent["status"],
  more: Partial<Agent> = {},
) =>
  ({
    ...{ id: "agent-" + launchId, launchId, status, title: "Work" },
    ...{ orchestrator: "paseo", ...more },
  }) as Agent;

const blockedBy = (n: number): Task["relations"] =>
  ({
    blockedBy: { tasks: [taskOf(n)] },
    blocking: { tasks: [] },
  }) as unknown as Task["relations"];

function openedAt(data: Snapshot): OpenNews {
  const projects = data.projects ?? [];
  return {
    ...{ projects, prs: data.prs, tasks: data.tasks },
    taskLists: Object.fromEntries(
      projects.map((p) => [listKey(p), data.tasks.map((t) => t.id)]),
    ),
    pulls: Object.fromEntries(projects.map((p) => [p.id, data.prs])),
    health: data.health ?? [],
  };
}

function known(t: TestContext, more: Partial<LinkedProject> = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const path = newDatabase(join(folder("db"), "ducky.sqlite"));
  let stores = openStores(path);
  t.after(() => stores.close());
  const reads: string[] = [];
  const services = {
    readTaskDetail: async (id: string) => {
      reads.push(id);
      throw new NotThere("It is gone.");
    },
    readPRState: async (url: string) => {
      reads.push(url);
      return "OPEN";
    },
  } as unknown as Pick<Services, "readPRState" | "readTaskDetail">;
  let engine = createOwnEvents({ services, stores });
  const data = {
    ...{ agents: [], errors: {}, prs: [], tasks: [], assignments: [] },
    projects: [{ ...project, ...more }],
  } as unknown as Snapshot;
  let last = 0;
  const e = {
    ...{ data, reads, services },
    stores: () => stores,
    // What is new since the last look: its kinds and causes.
    // With `atWork`, no page is open and `data` is only what is at work. Else the page of
    // the project is open, and `data` is what it read.
    async look(change: Partial<Snapshot> = {}, atWork = false) {
      Object.assign(data, change);
      await engine.noteEvents(data, {
        open: atWork ? undefined : openedAt(data),
      });
      const found = stores.ownBots.eventsAfter(project.id, {
        ...{ after: last, most: 100, since: 0 },
      });
      last = found.at(-1)?.id ?? last;
      return found;
    },
    kinds: async (change?: Partial<Snapshot>, atWork?: boolean) =>
      (await e.look(change, atWork)).map((event) => event.kind),
    restart() {
      stores.close();
      stores = openStores(path);
      engine = createOwnEvents({ services, stores });
    },
    // A start of a bot of the owner, with the work that Ducky wrote for it.
    start(id: string, botId: string, taskId: string, causes = [botId]) {
      const value: OwnStart = {
        ...{ id, projectId: project.id, botId, on: "project", by: "chief" },
        ...{ why: "It fits.", events: [], causes, taskId },
        ...{ createdAt: new Date().toISOString(), state: { kind: "working" } },
      };
      stores.ownBots.take([value]);
      return value;
    },
  };
  return e;
}

test("The first look at a project says nothing about what is there", async (t) => {
  const e = known(t);
  const launch = launchOf(uuid(5));
  const all: Partial<Snapshot> = {
    tasks: [taskOf(1), taskOf(2, { relations: blockedBy(1) })],
    prs: [pullOf(7, { ci: "failed" })],
    agents: [agentOf(launch.requestId, "failed")],
    assignments: [launch],
    health: [mainAt("b", broken())],
  };
  assert.deepEqual(await e.look(all), []);
  assert.deepEqual(await e.look(), []);
});

test("A task that is new, blocked and closed", async (t) => {
  const e = known(t);
  await e.look({ tasks: [taskOf(1)] });
  const [added] = await e.look({ tasks: [taskOf(1), taskOf(2)] });
  assert.deepEqual(
    [added.kind, added.task, added.title, added.causes],
    ["task-new", "example/app#2", "Issue 2", []],
  );
  const [blocked] = await e.look({
    tasks: [taskOf(1), taskOf(2, { relations: blockedBy(1) })],
  });
  assert.equal(blocked.kind, "task-blocked");
  assert.match(blocked.detail!, /Issue 1/);
  assert.deepEqual(
    await e.kinds({ tasks: [taskOf(1), taskOf(2, { completed: true })] }),
    ["task-closed"],
  );
  // It is opened and closed again, so both are new.
  assert.deepEqual(await e.kinds({ tasks: [taskOf(1), taskOf(2)] }), []);
  assert.deepEqual(
    await e.kinds({ tasks: [taskOf(1), taskOf(2, { completed: true })] }),
    ["task-closed"],
  );
});

test("A task that left the list is closed only when its service says so", async (t) => {
  const e = known(t);
  const tasks = [1, 2, 3].map((n) => taskOf(n));
  await e.look({ tasks });
  e.services.readTaskDetail = async (id) => {
    e.reads.push(id);
    if (id.endsWith("#1"))
      return { ...taskOf(1, { completed: true }), digest: "" };
    if (id.endsWith("#2")) throw new NotThere("It is gone.");
    throw Error("private");
  };
  const [closed, ...rest] = await e.look({ tasks: [] });
  assert.deepEqual(
    [closed.kind, closed.title, rest],
    ["task-closed", "Issue 1", []],
  );
  assert.equal(e.reads.length, 3);
  // Only the one without an answer is asked again.
  await e.look();
  assert.deepEqual(e.reads.slice(3), ["example/app#3"]);
});

test("One check asks about 10 of them at most, and later about the others", async (t) => {
  const e = known(t);
  const tasks = Array.from({ length: 25 }, (_, n) => taskOf(n + 1));
  await e.look({ tasks });
  e.services.readTaskDetail = async (id) => {
    e.reads.push(id);
    return { ...taskOf(1, { id, completed: true }), digest: "" };
  };
  const counts = [];
  for (const _ of [1, 2, 3, 4]) {
    counts.push((await e.look({ tasks: [] })).length);
    t.mock.timers.tick(60_000);
  }
  assert.deepEqual(counts, [10, 10, 5, 0]);
  assert.equal(new Set(e.reads).size, 25);
});

test("A pull request that is opened, fails, passes and is merged", async (t) => {
  const e = known(t);
  await e.look();
  const pulls = (more: Partial<PR>) => ({ prs: [pullOf(7, more)] });
  const [opened] = await e.look({
    tasks: [taskOf(1)],
    ...pulls({ ci: "pending" }),
  });
  assert.ok(opened);
  assert.deepEqual(await e.kinds(pulls({ ci: "passed" })), []);
  const [failed] = await e.look(
    pulls({
      ci: "failed",
      checks: [{ name: "Tests", status: "failed" }] as PR["checks"],
    }),
  );
  assert.deepEqual(
    [failed.kind, failed.pull, failed.detail],
    ["ci-failed", 7, "Failed: Tests"],
  );
  assert.deepEqual(await e.kinds(pulls({ ci: "pending" })), []);
  assert.deepEqual(await e.kinds(pulls({ ci: "unknown" })), []);
  assert.deepEqual(await e.kinds(pulls({ ci: "passed" })), ["ci-passed"]);
  // It left the list, but it is open.
  assert.deepEqual(await e.kinds({ prs: [] }), []);
  e.services.readPRState = async () => "MERGED";
  await e.look(pulls({ ci: "passed" }));
  const [merged] = await e.look({ prs: [] });
  assert.deepEqual(
    [merged.kind, merged.pull, merged.title],
    ["pull-merged", 7, "Change 7"],
  );
});

test("Each commit whose CI fails is an event, and the same one is not", async (t) => {
  const e = known(t);
  await e.look();
  const at = (letter: string, ci: PR["ci"]) => ({
    prs: [pullOf(7, { ci, headRefOid: letter.repeat(40) })],
  });
  assert.deepEqual(await e.kinds(at("a", "failed")), [
    "pull-opened",
    "ci-failed",
  ]);
  assert.deepEqual(await e.kinds(at("a", "pending")), []);
  assert.deepEqual(await e.kinds(at("a", "failed")), []);
  assert.deepEqual(await e.kinds(at("b", "pending")), []);
  assert.deepEqual(await e.kinds(at("b", "failed")), ["ci-failed"]);
  assert.deepEqual(await e.kinds(at("c", "passed")), ["ci-passed"]);
  assert.deepEqual(await e.kinds(at("d", "passed")), []);
});

test("Only an error of an agent tool hides the agents", async (t) => {
  const e = known(t);
  await e.look();
  const launch = launchOf(uuid(5));
  const at = (status: Agent["status"], errors: object) =>
    e.kinds({
      ...{ assignments: [launch], errors: errors as Snapshot["errors"] },
      agents: [agentOf(launch.requestId, status)],
    });
  const others = { backup: undefined, findings: "Not read.", paseo: undefined };
  assert.deepEqual(await at("running", others), []);
  assert.deepEqual(await at("done", { paseo: "It is off." }), []);
  assert.deepEqual(await at("done", others), ["agent-finished"]);
});

test("An agent that finished, failed and asks", async (t) => {
  const e = known(t);
  await e.look();
  const launch = launchOf(uuid(5), { taskId: "example/app#1" });
  const at = (status: Agent["status"], more?: Partial<Agent>) => ({
    ...{ assignments: [launch] },
    agents: [agentOf(launch.requestId, status, more)],
  });
  assert.deepEqual(await e.kinds(at("running")), []);
  const [asks] = await e.look(at("waiting"));
  assert.deepEqual([asks.kind, asks.task], ["agent-asks", "example/app#1"]);
  assert.deepEqual(await e.kinds(at("running")), []);
  assert.deepEqual(await e.kinds(at("failed")), ["agent-failed"]);
  assert.deepEqual(await e.kinds(at("running")), []);
  assert.deepEqual(await e.kinds(at("done")), ["agent-finished"]);
  // The owner read it.
  assert.deepEqual(await e.kinds(at("idle")), []);
});

test("The agents that answer the owner or Ducky give no event", async (t) => {
  const e = known(t);
  await e.look();
  const launches = [
    launchOf(uuid(5), { profile: "start-chooser" }),
    launchOf(uuid(6), { profile: "final-checker" }),
    launchOf(uuid(7)),
    launchOf(uuid(8)),
  ];
  const agents = [
    ...launches.slice(0, 2).map((l) => agentOf(l.requestId, "done")),
    agentOf(uuid(7), "done", {
      chat: uuid(7),
    }),
    agentOf(uuid(8), "done", {
      talk: uuid(8),
    }),
    // Nobody started it from Ducky.
    agentOf(uuid(9), "done"),
  ];
  assert.deepEqual(await e.look({ assignments: launches, agents }), []);
});

test("Findings and a failed check of a report", async (t) => {
  const e = known(t);
  await e.look();
  const { local, projects } = e.stores();
  const launch = launchOf(uuid(5));
  projects.assignment = (id) => (id === launch.requestId ? launch : undefined);
  const report = (n: number, more: object) =>
    local.addReport(
      {
        ...{ id: uuid(n), runId: launch.requestId, profile: "tester" },
        ...{ at: new Date().toISOString(), commit: "a".repeat(40) },
        ...{ findings: 0, state: "checked", ...more },
      } as never,
      "digest-" + n,
    );
  report(60, {
    criteria: [{ number: 1, state: "not met", about: "It works offline." }],
  });
  report(61, { bugs: [{ about: "It adds one twice." }] });
  report(62, { bugs: [{ about: "It adds none.", caughtBy: "A test." }] });
  report(63, { findings: 2 });
  const events = await e.look();
  assert.deepEqual(
    events.map((x) => [x.kind, x.detail]),
    [
      ["check-failed", "It works offline."],
      ["check-failed", "No test fails with this bug: It adds one twice."],
      ["review-findings", "2 findings"],
    ],
  );
  assert.deepEqual(await e.look(), []);
});

test("The main branch that breaks, and is repaired", async (t) => {
  const e = known(t);
  const health = (letter: string, state: object) => ({
    health: [mainAt(letter, state as never)],
  });
  await e.look(health("a", { kind: "passed" }));
  const [down] = await e.look(health("b", broken()));
  assert.deepEqual(
    [down.kind, down.title, down.pull, down.detail],
    ["main-broken", "Rename the tabs", 3, "Failed: Tests"],
  );
  assert.deepEqual(await e.kinds(health("c", { kind: "running" })), []);
  assert.deepEqual(await e.kinds(health("c", { kind: "passed" })), [
    "main-repaired",
  ]);
  assert.deepEqual(await e.kinds(health("d", { kind: "passed" })), []);
});

test("The bots whose work was merged since the default branch broke led to its repair", async (t) => {
  const e = known(t);
  const health = (letter: string, state: object) => ({
    health: [mainAt(letter, state as never)],
  });
  await e.look(health("a", { kind: "passed" }));
  // A merge from before.
  const { written } = e.stores();
  const work = (n: number, doneAt?: string) => {
    const id = "work:" + uuid(n);
    written.save({
      ...{ id, projectId: project.id, sourceId: "/app", doneAt },
      ...{ title: "Work", text: "Do it.", createdAt: new Date().toISOString() },
    });
    return id;
  };
  const start = (n: number, bot: string, profile: string, doneAt?: string) => {
    const value = e.start(uuid(n), bot, work(n, doneAt));
    e.stores().ownBots.starts.save({
      ...value,
      request: {
        ...{ requestId: uuid(n), projectId: project.id, profile },
        ...{ orchestrator: "paseo", provider: "codex", prompt: "Do it." },
        ...{ instructions: "", taskId: value.taskId },
      } as never,
    });
  };
  start(80, uuid(90), "own-writer", new Date(Date.now() - 1000).toISOString());
  await e.look(health("b", broken()));
  t.mock.timers.tick(1000);
  const later = new Date().toISOString();
  start(81, writer, "own-writer", later);
  start(82, reader, "own-reader", later);
  start(83, uuid(91), "own-writer");
  const [repaired] = await e.look(health("c", { kind: "passed" }));
  assert.equal(repaired.kind, "main-repaired");
  assert.deepEqual(repaired.causes, [writer]);
});

test("A plan is over when each of its steps is", async (t) => {
  const e = known(t);
  await e.look();
  const plan = (...states: string[]) => {
    e.stores().roadmaps.list = () =>
      [
        {
          ...{
            id: uuid(70),
            projectId: project.id,
            state: { kind: "running" },
          },
          steps: states.map((kind) => ({ title: "Step", state: { kind } })),
        },
      ] as never;
  };
  plan("done", "working");
  assert.deepEqual(await e.kinds(), []);
  plan("done", "done");
  assert.deepEqual(await e.kinds(), ["plan-over"]);
  assert.deepEqual(await e.kinds(), []);
});

test("A source with an error, or a project that is away, changes nothing", async (t) => {
  const e = known(t);
  await e.look({ tasks: [taskOf(1)], prs: [] });
  const launch = launchOf(uuid(5));
  const now = {
    ...{ tasks: [], prs: [pullOf(7)], assignments: [launch] },
    agents: [agentOf(launch.requestId, "failed")],
  };
  const errors = { github: "No.", githubTasks: "No.", paseo: "No." };
  assert.deepEqual(await e.look({ ...now, errors }), []);
  e.data.projects = [
    { ...project, outage: { since: "", reason: "Away." } as never },
  ];
  assert.deepEqual(await e.look({ errors: {} }), []);
  assert.deepEqual(e.reads, []);
  e.data.projects = [project];
  assert.deepEqual((await e.kinds()).sort(), ["agent-failed", "pull-opened"]);
});

test("A restart repeats nothing, and sees what happened meanwhile", async (t) => {
  const e = known(t);
  await e.look({ tasks: [taskOf(1)] });
  assert.deepEqual(await e.kinds({ tasks: [taskOf(1), taskOf(2)] }), [
    "task-new",
  ]);
  e.restart();
  assert.deepEqual(await e.look(), []);
  e.restart();
  const tasks = [taskOf(1), taskOf(2), taskOf(3)];
  assert.deepEqual(await e.kinds({ tasks }), ["task-new"]);
});

test("Events go after 30 days, and a number is never used again", async (t) => {
  const e = known(t);
  await e.look();
  const [first] = await e.look({ tasks: [taskOf(1)] });
  t.mock.timers.tick(31 * 86_400_000);
  const [second] = await e.look({ tasks: [taskOf(1), taskOf(2)] });
  assert.ok(second.id > first.id);
  assert.deepEqual(e.stores().ownBots.events([first.id]), []);
});

for (const tasks of [{ tracker: "github" }, withoutList("/app")] as const)
  for (const bot of [reader, writer])
    test(`The work of a start has its bot as the cause, in ${tasks.tracker === "github" ? "a list" : "no list"}, for ${bot === reader ? "a reader" : "a writer"}`, async (t) => {
      const e = known(t, { tasks } as Partial<LinkedProject>);
      await e.look();
      const id = "work:" + uuid(80);
      e.start(uuid(81), bot, id);
      const work = (more: Partial<Task> = {}) =>
        taskOf(1, {
          ...{ id, projects: [{ id: project.id, name: "App" }] },
          ...more,
        });
      // Before any run exists.
      const [added] = await e.look({ tasks: [work()] });
      const [closed] = await e.look({ tasks: [work({ completed: true })] });
      assert.deepEqual(
        [added.kind, added.causes, closed.kind, closed.causes],
        ["task-new", [bot], "task-closed", [bot]],
      );
    });

test("The cause goes through a workflow, a pull request and a second bot", async (t) => {
  const e = known(t);
  await e.look();
  const { projects, workflows } = e.stores();
  const both = [writer, reader];
  const start = e.start(uuid(81), reader, "work:" + uuid(80), both);
  const url = "https://github.com/example/app/pull/7";
  const run = {
    ...{ id: start.id, projectId: project.id, taskId: start.taskId },
    ...{ createdAt: start.createdAt, pull: { url, number: 7 } },
  } as unknown as Run;
  workflows.runs = () => [run];
  const review = launchOf(uuid(82), { workflow: start.id });
  const { assignment } = projects;
  projects.assignment = (id) =>
    id === review.requestId ? review : assignment(id);
  const events = await e.look({
    prs: [pullOf(7, { url, ci: "failed", taskIds: [start.taskId!] })],
    tasks: [
      taskOf(1, {
        id: start.taskId!,
        projects: [{ id: project.id, name: "App" }],
      } as Partial<Task>),
    ],
    assignments: [review],
    agents: [agentOf(review.requestId, "done")],
  });
  assert.deepEqual(events.map((x) => x.kind).sort(), [
    "agent-finished",
    "ci-failed",
    "pull-opened",
    "task-new",
  ]);
  for (const event of events) assert.deepEqual(event.causes, both, event.kind);
  // Without its workflow, the branch says it.
  workflows.runs = () => [];
  projects.allAssignments = () => [launchOf(start.id)];
  const [opened] = await e.look({
    prs: [
      pullOf(8, { branch: launchBranch(start.id), taskIds: [start.taskId!] }),
    ],
  });
  assert.deepEqual([opened.kind, opened.causes], ["pull-opened", both]);
});

test("A project never opened gives no old task as new once it is opened", async (t) => {
  const e = known(t);
  const old = { tasks: [taskOf(1), taskOf(2)], prs: [pullOf(7)] };
  assert.deepEqual(
    await e.kinds({ tasks: [taskOf(1)], prs: old.prs }, true),
    [],
  );
  assert.deepEqual(await e.kinds(old), []);
  assert.deepEqual(await e.kinds(), []);
});

test("Leaving a project records nothing about what is not at work", async (t) => {
  const e = known(t);
  await e.look({
    tasks: [taskOf(1), taskOf(2)],
    prs: [pullOf(7)],
    health: [mainAt("a", { kind: "passed" })],
  });
  const left = { tasks: [], prs: [], health: [] };
  assert.deepEqual(await e.kinds(left, true), []);
  assert.deepEqual(e.reads, []);
  // Nothing came back as new, and nothing was taken for gone.
  assert.deepEqual(
    await e.kinds({
      tasks: [taskOf(1), taskOf(2)],
      prs: [pullOf(7)],
      health: [mainAt("a", { kind: "passed" })],
    }),
    [],
  );
});

test("A task and a pull request at work say how they change", async (t) => {
  const e = known(t);
  await e.look({ tasks: [taskOf(1)], prs: [] }, true);
  assert.deepEqual(
    await e.kinds({ tasks: [taskOf(1, { relations: blockedBy(9) })] }, true),
    ["task-blocked"],
  );
  assert.deepEqual(
    await e.kinds({ tasks: [taskOf(1, { completed: true })] }, true),
    ["task-closed"],
  );
  // Ducky never read the list of pull requests, so it cannot call this one new.
  assert.deepEqual(await e.kinds({ prs: [pullOf(7)] }, true), []);
  assert.deepEqual(
    await e.kinds({ prs: [pullOf(7, { ci: "failed" })] }, true),
    ["ci-failed"],
  );
});

test("What is new since the last read of a list is new", async (t) => {
  const e = known(t);
  await e.look({ tasks: [taskOf(1)], prs: [pullOf(7)] });
  // A new task is news only from its list. Its pull request is news at once.
  const more = {
    tasks: [taskOf(1), taskOf(2)],
    prs: [pullOf(7), pullOf(8, { ci: "failed" })],
  };
  assert.deepEqual(await e.kinds(more, true), ["pull-opened", "ci-failed"]);
  assert.deepEqual(await e.kinds(more), ["task-new"]);
});
