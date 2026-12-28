import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { type Agent } from "../shared/schema/agents.ts";
import {
  type DesignState,
  type OpinionState,
  type ShownDesign,
} from "../shared/schema/designs.ts";
import { type Health, type HealthState } from "../shared/schema/health.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type AccountRef } from "../shared/schema/quotas.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { compare, type Seen } from "./activity.ts";
import { messageFor } from "./push.ts";
import { openActivity } from "./storage/activity.ts";
import { withServices } from "../shared/services.ts";

const agent = (status: Agent["status"], more: Partial<Agent> = {}): Agent => ({
  id: "a1",
  title: "Fix focus",
  provider: "codex",
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  updatedAt: new Date().toISOString(),
  status,
  ...more,
});
const pr = (more: Partial<PR> = {}): PR => ({
  number: 7,
  title: "Fix focus",
  url: "https://github.com/Example/App/pull/7",
  branch: "fix",
  ci: "pending",
  review: "pending",
  ...more,
});
const task = (id: string, more: Partial<Task> = {}): Task => ({
  id,
  title: "Task " + id,
  url: "",
  ...more,
});
const data = (more: Partial<Snapshot>): Snapshot => ({
  agents: [],
  prs: [],
  tasks: [],
  issues: [],
  errors: {},
  ...more,
});

// Plays refreshes in order and returns what each one reported.
async function play(
  refreshes: Partial<Snapshot>[],
  state: "MERGED" | "CLOSED" | "OPEN" | "fails" = "OPEN",
) {
  let seen: Seen | undefined;
  const reports: string[][] = [];
  for (const refresh of refreshes) {
    const result = await compare(seen, data(refresh), async () => {
      if (state === "fails") throw Error("offline");
      return state;
    });
    seen = result.seen;
    reports.push(result.found.map((f) => f.kind + " " + f.item));
  }
  return reports;
}

test("The first refresh reports nothing", async () => {
  assert.deepEqual(
    await play([
      {
        agents: [agent("waiting")],
        prs: [pr({ ci: "failed" })],
        tasks: [task("1")],
      },
    ]),
    [[]],
  );
});

test("An agent is reported once each time it needs the owner", async () => {
  const waiting = { agents: [agent("waiting")] };
  const running = { agents: [agent("running")] };
  assert.deepEqual(
    await play([
      running,
      waiting,
      waiting,
      running,
      waiting,
      { agents: [agent("done", { unread: true })] },
      { agents: [agent("done", { unread: false })] },
    ]),
    [
      [],
      ["agent-waiting Agent:a1"],
      [],
      [],
      ["agent-waiting Agent:a1"],
      ["agent-finished Agent:a1"],
      [],
    ],
  );
});

test("The conversation of a project is never news, also once it is unlinked", async () => {
  const chat = { chat: "p1" };
  const done = { unread: true };
  assert.deepEqual(
    await play([
      { agents: [agent("running", chat)] },
      { agents: [agent("waiting", chat)] },
      { agents: [agent("done", { ...done, ...chat })] },
      { agents: [agent("done", done)] },
      { agents: [agent("failed")] },
    ]),
    [[], [], [], [], ["agent-failed Agent:a1"]],
  );
});

test("Clearing an agent and showing it again are not news", async () => {
  const done = { unread: true };
  const cleared = { ...done, cleared: "you started PR reviewer" };
  assert.deepEqual(
    await play([
      { agents: [agent("running")] },
      { agents: [agent("done", cleared)] },
      { agents: [agent("done", done)] },
      { agents: [agent("running")] },
      { agents: [agent("done", done)] },
    ]),
    [[], [], [], [], ["agent-finished Agent:a1"]],
  );
});

test("Enabling a project does not report the agents that finished before", async () => {
  const finished = (updatedAt: string) => ({
    agents: [agent("done", { unread: true, updatedAt })],
  });
  assert.deepEqual(await play([{}, finished("2026-01-01T00:00:00Z")]), [
    [],
    [],
  ]);
  assert.deepEqual(await play([{}, finished(new Date().toISOString())]), [
    [],
    ["agent-finished Agent:a1"],
  ]);
});

test("Pull requests report new failures, reviews and requests", async () => {
  assert.deepEqual(
    await play([
      { prs: [pr()] },
      { prs: [pr({ ci: "failed" })] },
      { prs: [pr({ ci: "failed", review: "changes" })] },
      { prs: [pr({ ci: "passed", review: "approved" })] },
      { prs: [pr({ ci: "passed", review: "approved" })] },
    ]),
    [
      [],
      ["pr-failed example/app#7"],
      ["pr-changes example/app#7"],
      ["pr-approved example/app#7"],
      [],
    ],
  );
  assert.deepEqual(
    await play([
      {},
      { prs: [pr({ ci: "failed", reviewRequestedFromMe: true })] },
    ]),
    [[], ["pr-requested example/app#7"]],
  );
});

test("A new conflict is news once, an old one or a quiet PR is not", async () => {
  const mine = (conflicts?: boolean, more: Partial<PR> = {}) => ({
    prs: [pr({ mine: true, conflicts, ...more })],
  });
  const conflict = ["pr-conflicts example/app#7"];
  assert.deepEqual(
    await play([
      mine(false),
      mine(true),
      mine(true),
      mine(false),
      // GitHub has not decided yet.
      mine(),
      mine(true),
    ]),
    [[], conflict, [], [], [], conflict],
  );
  // The first answer about a PR can be about an old conflict.
  assert.deepEqual(await play([mine(), mine(true), mine(true)]), [[], [], []]);
  assert.deepEqual(await play([{}, mine(true)]), [[], []]);
  const theirs = { mine: false };
  assert.deepEqual(await play([mine(false, theirs), mine(true, theirs)]), [
    [],
    [],
  ]);
  const quiet = { updatedAt: "2026-01-01T00:00:00Z" };
  assert.deepEqual(await play([mine(false), mine(false, quiet)]), [[], []]);
});

test("An upgrade does not report the conflicts that were there before", async () => {
  const old = { title: "Fix focus", url: pr().url, number: 7, kinds: [] };
  const stored: Seen = { agents: {}, prs: { "example/app#7": old }, tasks: [] };
  const now = data({ prs: [pr({ mine: true, conflicts: true })] });
  const { found } = await compare(stored, now, async () => "OPEN");
  assert.deepEqual(found, []);
});

test("A PR that leaves the list is merged, closed or only out of sight", async () => {
  const gone = [{ prs: [pr()] }, {}, {}];
  assert.deepEqual(await play(gone, "MERGED"), [
    [],
    ["pr-merged example/app#7"],
    [],
  ]);
  assert.deepEqual(await play(gone, "CLOSED"), [
    [],
    ["pr-closed example/app#7"],
    [],
  ]);
  assert.deepEqual(await play(gone, "OPEN"), [[], [], []]);
  assert.deepEqual(await play(gone, "fails"), [[], [], []]);
});

test("A failed source reports nothing, then nothing twice", async () => {
  const all = {
    agents: [agent("waiting")],
    prs: [pr({ ci: "failed" })],
    tasks: [task("1")],
  };
  assert.deepEqual(
    await play(
      [all, { errors: { paseo: "x", github: "x", asana: "x" } }, all],
      "MERGED",
    ),
    [[], [], []],
  );
});

const repository = (name: string): DuckyProject =>
  withServices({
    id: name,
    name,
    repository: "Example/" + name,
    sourceId: name,
    workspaceId: name,
    workspaceName: name,
    tasks: { tracker: "github" },
  });

const board: DuckyProject = {
  ...repository("Board"),
  tasks: { tracker: "asana", kind: "project", id: "70" },
};
const onBoard = (...ids: string[]): Partial<Snapshot> => ({
  projects: [board],
  tasks: ids.map((id) => task(id)),
  taskLists: { "project:70": ids },
});

test("Only new tasks of the owner are reported", async () => {
  assert.deepEqual(
    await play([
      { projects: [board], errors: { asana: "x" } },
      onBoard("1"),
      {
        ...onBoard("1", "2"),
        tasks: [task("1"), task("2"), task("3", { linkedOnly: true })],
      },
      onBoard("2"),
      onBoard("1", "2"),
    ]),
    [[], [], ["task-added Task:2"], [], []],
  );
});

test("Each task list starts silent, and a failed one keeps what it knew", async () => {
  const projects = [board, repository("App")];
  const lists = (asana?: string[], app?: string[]): Partial<Snapshot> => ({
    projects,
    tasks: [...(asana ?? []), ...(app ?? [])].map((id) => task(id)),
    taskLists: {
      ...(asana && { "project:70": asana }),
      ...(app && { "example/app": app }),
    },
  });
  const [first, second] = ["example/app#1", "example/app#2"];
  const more = lists(["1", "2"], [first, second]);
  assert.deepEqual(
    await play([
      onBoard("1"),
      lists(["1"], [first]),
      // Asana fails while an issue arrives, then the reverse.
      lists(undefined, [first, second]),
      lists(["1", "2"], undefined),
      more,
    ]),
    [[], [], ["task-added Task:" + second], ["task-added Task:2"], []],
  );
  // Unlinked, given an issue, and linked again.
  assert.deepEqual(await play([lists(["1"], [first]), onBoard("1"), more]), [
    [],
    [],
    ["task-added Task:2"],
  ]);
  // A project whose tool does not answer is still linked.
  const outage = { projects, errors: { orca: "x" } };
  assert.deepEqual(await play([lists(["1"], [first]), outage, more]), [
    [],
    [],
    ["task-added Task:2", "task-added Task:" + second],
  ]);
});

test("Linking another Asana project says nothing about the tasks that it already has", async () => {
  const other: DuckyProject = {
    ...board,
    id: "Other",
    tasks: { tracker: "asana", kind: "task", id: "80" },
  };
  const both = (...ids: string[]): Partial<Snapshot> => ({
    projects: [board, other],
    tasks: ["1", ...ids].map((id) => task(id)),
    taskLists: { "project:70": ["1"], "task:80": ids },
  });
  assert.deepEqual(
    await play([onBoard("1"), both("5", "6"), both("5", "6", "7")]),
    [[], [], ["task-added Task:7"]],
  );
});

test("What an older version stored makes no old task look new", async () => {
  for (const lists of [undefined, ["asana"]]) {
    const stored: Seen = { agents: {}, prs: {}, tasks: ["1"], lists };
    const first = await compare(
      stored,
      data(onBoard("1", "2")),
      async () => "OPEN",
    );
    assert.deepEqual(first.found, []);
    const next = await compare(
      first.seen,
      data(onBoard("1", "2", "3")),
      async () => "OPEN",
    );
    assert.deepEqual(
      next.found.map((f) => f.item),
      ["Task:3"],
    );
  }
});

const main = (state: HealthState, more: Partial<Health> = {}) => ({
  health: [
    {
      ...{ repository: "Example/App", branch: "main", commit: "c".repeat(40) },
      url: "https://github.com/Example/App/commit/c/checks",
      ...{ readAt: "2026-03-01T00:00:00.000Z", state },
      ...more,
    },
  ],
});
const since = (mine?: boolean) => ({
  ...{ commit: "b".repeat(40), at: "2026-03-01T00:00:00.000Z", number: 3 },
  ...{ title: "Rename the tabs", mine },
  url: "https://github.com/Example/App/pull/3",
});
const broken = (mine?: boolean) =>
  main({ kind: "broken", since: since(mine), checks: [{ name: "Tests" }] });
const untested = (mine?: boolean) =>
  main({ kind: "untested", since: since(mine) });
const passed = main({ kind: "passed" });
const running = main({ kind: "running" });
const stillRed = main({ kind: "running", red: true });

test("A default branch that a merge of the owner breaks is told once, until it passes", async () => {
  assert.deepEqual(
    await play([
      passed,
      running,
      broken(true),
      stillRed,
      broken(true),
      // GitHub does not answer, or the project is not read.
      main({ kind: "passed" }, { late: true }),
      {},
      untested(true),
      passed,
      passed,
      broken(true),
    ]),
    [
      ...[[], [], ["main-broken Main:example/app"], [], [], [], [], []],
      ...[["main-passed Main:example/app"], []],
      ["main-broken Main:example/app"],
    ],
  );
});

test("A default branch that was not tested is told once, also when it is broken after all", async () => {
  assert.deepEqual(await play([passed, untested(true), broken(true), passed]), [
    ...[[], ["main-untested Main:example/app"], []],
    ["main-passed Main:example/app"],
  ]);
});

test("The merge of someone else, or of nobody that Ducky knows, is no news", async () => {
  for (const mine of [false, undefined])
    assert.deepEqual(await play([passed, broken(mine), passed]), [[], [], []]);
});

test("A default branch that was red before Ducky looked is no news", async () => {
  for (const first of [broken(true), stillRed])
    assert.deepEqual(await play([first, broken(true), passed]), [[], [], []]);
  // Only another project was known.
  assert.deepEqual(await play([{}, broken(true), passed]), [[], [], []]);
});

test("The news of a default branch say which merge, and follow the choice about pull requests", async () => {
  const open = async () => "OPEN" as const;
  const { seen } = await compare(undefined, data(passed), open);
  const { found } = await compare(seen, data(broken(true)), open);
  assert.deepEqual(found, [
    {
      ...{ kind: "main-broken", item: "Main:example/app" },
      ...{ title: "Example/App", detail: "main, since #3 Rename the tabs" },
      url: "https://github.com/Example/App/commit/c/checks",
    },
  ]);
  const choices = { agents: true, prs: true, titles: false };
  const hidden = messageFor(found, choices)!;
  assert.equal(hidden.path, "/#open/Main%3Aexample%2Fapp");
  assert.doesNotMatch(JSON.stringify(hidden), /Rename|Example\/App/);
  assert.match(
    messageFor(found, { ...choices, titles: true })!.body,
    /Example\/App · main, since #3 Rename the tabs/,
  );
  assert.equal(messageFor(found, { ...choices, prs: false }), undefined);
});

test("A restart keeps the history and repeats nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-01") });
  const path = join(folder("activity"), "db");
  const first = openActivity(path);
  assert.equal(first.seen(), undefined);
  const start = await compare(
    undefined,
    data({ prs: [pr()] }),
    async () => "OPEN",
  );
  first.save(start.seen, start.found);
  const failed = data({ prs: [pr({ ci: "failed" })] });
  const change = await compare(first.seen(), failed, async () => "OPEN");
  first.save(change.seen, change.found);
  first.close();
  const second = openActivity(path);
  t.after(() => second.close());
  assert.deepEqual(
    second.list().map((a) => [a.kind, a.at, a.url]),
    [
      [
        "pr-failed",
        "2026-03-01T00:00:00.000Z",
        "https://github.com/Example/App/pull/7",
      ],
    ],
  );
  const again = await compare(second.seen(), failed, async () => "OPEN");
  assert.deepEqual(again.found, []);
  t.mock.timers.tick(8 * 86400000);
  second.save(again.seen, []);
  assert.deepEqual(second.list(), []);
});

test("A merge of Ducky says why, unless the titles are hidden", () => {
  const merged = {
    ...{ kind: "workflow-merged" as const, item: "Workflow:r1" },
    ...{ title: "Secret plan", detail: "Every criterion is met." },
  };
  const choices = { agents: true, prs: false, titles: true };
  assert.equal(
    messageFor([merged], choices)?.body,
    "Secret plan · Every criterion is met.",
  );
  // Every decision is there, and a cut shows.
  const decisions = "The task adds a table for the reminders. ".repeat(12);
  const long = messageFor([{ ...merged, detail: decisions }], choices)!.body;
  assert.equal(long, "Secret plan · " + decisions);
  const cut = messageFor([{ ...merged, detail: "a".repeat(3600) }], choices)!;
  assert.match(cut.body, /^Secret plan · a+…$/);
  assert.equal(cut.body.length, 1000);
  const failed = { ...merged, kind: "agent-failed" as const };
  const other = messageFor([{ ...failed, detail: decisions }], choices)!;
  assert.equal(other.body.length, 200);
  assert.deepEqual(messageFor([merged], { ...choices, titles: false }), {
    title: "Ducky merged a pull request",
    body: "Open Ducky to see it.",
    path: "/#open/Workflow%3Ar1",
  });
});

test("Notifications follow the device's choices and hide titles by default", () => {
  const failed = {
    kind: "pr-failed" as const,
    item: "example/app#7",
    title: "Secret plan",
  };
  const waiting = {
    kind: "agent-waiting" as const,
    item: "Agent:a1",
    title: "Secret run",
  };
  const merged = { ...failed, kind: "pr-merged" as const };
  const choices = { agents: true, prs: true, titles: false };
  assert.deepEqual(messageFor([failed], choices), {
    title: "CI failed · PR #7",
    body: "Open Ducky to see it.",
    path: "/#open/example%2Fapp%237",
  });
  assert.equal(
    messageFor([failed], { ...choices, titles: true })?.body,
    "Secret plan",
  );
  const conflict = { ...failed, kind: "pr-conflicts" as const };
  assert.equal(messageFor([conflict], choices)?.title, "Has conflicts · PR #7");
  assert.equal(messageFor([conflict], { ...choices, prs: false }), undefined);
  const both = messageFor([failed, waiting, merged], choices);
  assert.equal(both?.title, "2 updates in Ducky");
  assert.equal(both?.path, "/#overview");
  assert.doesNotMatch(JSON.stringify(both), /Secret/);
  assert.equal(messageFor([waiting], { ...choices, agents: false }), undefined);
  assert.equal(messageFor([merged], choices), undefined);
});

test("A project in doubt keeps its own pull requests, and is told once", async () => {
  const asked = { reviewRequestedFromMe: true };
  const seenAt = async (repository: string) => {
    const inDoubt = [{ sourceId: "/app", repository }];
    const open = async () => "OPEN" as const;
    const first = await compare(undefined, data({ prs: [pr(asked)] }), open);
    const gone = await compare(first.seen, data({}), open, inDoubt);
    const back = await compare(gone.seen, data({ prs: [pr(asked)] }), open);
    return back.found.map((f) => f.kind);
  };
  assert.deepEqual(await seenAt("Example/App"), []);
  assert.deepEqual(await seenAt("example/other"), ["pr-requested"]);
});

test("A workflow that does not know yet that its project is back repeats nothing", async () => {
  const project: DuckyProject = withServices({
    ...{ id: crypto.randomUUID(), name: "App", sourceId: "/app" },
    ...{ workspaceId: "/app", workspaceName: "Main" },
    ...{ repository: "example/app", tasks: { tracker: "github" } },
  });
  const run = {
    ...{ id: crypto.randomUUID(), projectId: project.id, taskId: "1" },
    ...{ title: "Task", createdAt: new Date().toISOString(), steps: [] },
    state: { kind: "waiting", step: "code", project: "missing" },
  } as const;
  const workflows = { saved: [], runs: [{ ...run, steps: [] }] };
  const now = data({ workflows, projects: [project] });
  const open = async () => "OPEN" as const;
  const first = await compare(undefined, data({}), open);
  const told = await compare(first.seen, now, open, [project]);
  assert.deepEqual(
    told.found.map((f) => f.kind),
    ["project-missing"],
  );
  assert.deepEqual((await compare(told.seen, now, open)).found, []);
});

const design = (state: DesignState): ShownDesign => ({
  ...{ id: "d1", projectId: "p1", taskId: "1", title: "Secret plan" },
  ...{ path: "specs/plan.md", createdAt: "2026-01-01T00:00:00Z", state },
  designer: { agentId: "a1", orchestrator: "paseo" },
  builder: { requestId: "b1" },
});

test("A design is told once each time it is ready, instead of the end of its designer", async () => {
  const step = (state: DesignState, status: Agent["status"] = "done") => ({
    designs: [design(state)],
    agents: [agent(status, { unread: status === "done" })],
  });
  const working = step({ kind: "working" }, "running");
  const review = step({
    ...{ kind: "review", words: 3 },
    version: "a".repeat(64),
  });
  const missing = step({ kind: "missing", reason: "No file." });
  const unread = step({ kind: "working", unread: true });
  assert.deepEqual(
    await play([
      working,
      // The designer ended, and its tool may still show an older state.
      step({ kind: "working" }),
      review,
      unread,
      // Its project is not shown for a moment.
      { agents: [] },
      review,
      missing,
      working,
      missing,
      step({ kind: "stopped", at: new Date().toISOString() }),
    ]),
    [
      ...[[], [], ["design-ready Design:d1"], [], [], [], [], []],
      ...[["design-ready Design:d1"], []],
    ],
  );
  // The first look at Ducky says nothing about what waited before.
  assert.deepEqual(await play([review, review]), [[], []]);
});

test("A tool that goes silent while a design has a second opinion repeats nothing", async () => {
  const heard = (state: OpinionState) => ({
    designs: [
      {
        ...design({ kind: "review", words: 3, version: "a".repeat(64) }),
        opinion: {
          ...{ id: "o1", version: "a".repeat(64), state },
          by: { agentId: "a2", orchestrator: "paseo" as const },
        },
      },
    ],
  });
  const working = heard({ kind: "working" });
  const ready = heard({ kind: "ready" });
  const unread = heard({ kind: "working", unread: true });
  assert.deepEqual(
    await play([working, ready, unread, ready, working, ready]),
    [
      ...[[], ["design-ready Design:d1"], [], [], []],
      ["design-ready Design:d1"],
    ],
  );
});

test("The notification of a design is one of those about agents", () => {
  const found = [
    { kind: "design-ready", item: "Design:d1", title: "Secret plan" } as const,
  ];
  const choices = { agents: true, prs: false, titles: false };
  assert.deepEqual(messageFor(found, choices), {
    title: "Design to review",
    body: "Open Ducky to see it.",
    path: "/#open/Design%3Ad1",
  });
  assert.equal(messageFor(found, { ...choices, agents: false }), undefined);
});

const waitingFor = (
  until: number | undefined,
  { since = 0, ...more }: Partial<AccountRef> & { since?: number } = {},
): Partial<Snapshot> => ({
  plans: {
    paused: false,
    list: [
      {
        ...{ id: "00000000-0000-4000-8000-00000000000" + since },
        ...{ title: "Task " + since, note: "" },
        state: {
          ...{ kind: "waiting", note: "Used." },
          queue: {
            since: new Date(since).toISOString(),
            account: {
              ...{ orchestrator: "orca", provider: "claude", account: "one" },
              ...more,
              until: until ? new Date(until).toISOString() : undefined,
            },
          },
        },
      },
    ],
  } as unknown as Snapshot["plans"],
});

test("Work that waits for an account is one update until its reset", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const hour = 3_600_000;
  const reset = Date.now() + hour;
  let seen: Seen | undefined;
  const told = async (passed: number, refresh: Partial<Snapshot>) => {
    t.mock.timers.tick(passed);
    const result = await compare(seen, data(refresh), async () => "OPEN");
    // As in the database.
    seen = JSON.parse(JSON.stringify(result.seen)) as Seen;
    return result.found.map((f) => f.kind);
  };
  assert.deepEqual(await told(0, {}), []);
  const news = ["quota-waiting"];
  assert.deepEqual(await told(0, waitingFor(reset)), news);
  assert.deepEqual(await told(1000, waitingFor(reset)), []);
  const second = { account: "two" };
  assert.deepEqual(await told(1000, waitingFor(reset, second)), news);
  // The tool moves the reset by some seconds.
  assert.deepEqual(await told(hour, waitingFor(reset + 5000)), []);
  // It then waits for the week, which the owner knows already.
  assert.deepEqual(await told(1000, waitingFor(reset + 9 * hour)), []);
  assert.deepEqual(await told(8 * hour, waitingFor(reset + 9 * hour)), []);
  assert.deepEqual(await told(3 * hour, {}), []);
  assert.deepEqual(await told(hour, waitingFor(reset + 30 * hour)), news);
  // Without a reset, once for as long as it lasts.
  const third = { account: "three" };
  assert.deepEqual(await told(0, waitingFor(undefined, third)), news);
  for (let i = 0; i < 3; i++)
    assert.deepEqual(await told(20 * hour, waitingFor(undefined, third)), []);
  assert.deepEqual(await told(25 * hour, waitingFor(undefined, third)), news);
});

test("The first start that waits for an account stands for the others, in the choice of the agents", async () => {
  const [one] = waitingFor(undefined, { since: 1 }).plans!.list;
  const [two] = waitingFor(undefined, { since: 2 }).plans!.list;
  const all = data({ plans: { paused: false, list: [two, one] } });
  const { found } = await compare(
    { agents: {}, prs: {}, tasks: [] },
    all,
    async () => "OPEN",
  );
  assert.deepEqual(
    found.map((f) => [f.kind, f.item, f.title]),
    [["quota-waiting", "Plan:" + one.id, "Task 1"]],
  );
  const choices = { agents: true, prs: false, titles: true };
  assert.deepEqual(messageFor(found, choices), {
    title: "Work waits for a subscription",
    body: "Task 1 · Used.",
    path: "/#open/" + encodeURIComponent("Plan:" + one.id),
  });
  assert.equal(
    messageFor(found, { ...choices, agents: false, prs: true }),
    undefined,
  );
});

test("A repository is read while one of its projects does not pause it", async () => {
  const project = (id: string, more: object = {}) => ({
    ...withServices({
      ...{ id, name: id, sourceId: "/" + id, workspaceId: "/" + id },
      ...{ workspaceName: "Main", tasks: { tracker: "github" as const } },
      repository: "example/app",
    }),
    uses: [{ id: "github" as const, role: "code" as const, ...more }],
  });
  const projects = [
    project("one"),
    project("two", { pausedAt: "2026-01-01T10:00:00.000Z" }),
  ];
  const [, second] = await play(
    [
      { projects, prs: [pr({ number: 1 })] },
      { projects, prs: [] },
    ],
    "MERGED",
  );
  assert.equal(second.length, 1);
});

test("A project whose code is paused or not read says nothing, and the others do", async () => {
  const uses = (id: string, more: object) => ({
    ...withServices({
      ...{ id, name: id, sourceId: "/" + id, workspaceId: "/" + id },
      ...{ workspaceName: "Main", tasks: { tracker: "github" as const } },
      repository: "example/" + id,
    }),
    uses: [{ id: "github" as const, role: "code" as const, ...more }],
  });
  const url = (id: string, n: number) =>
    `https://github.com/example/${id}/pull/${n}`;
  const both = [
    pr({ number: 1, url: url("app", 1) }),
    pr({ number: 2, url: url("other", 2) }),
  ];
  for (const state of [
    { pausedAt: "2026-01-01T10:00:00.000Z" },
    { problem: "GitHub does not have this repository." },
  ]) {
    const quiet = [uses("app", state), uses("other", {})];
    const all = [uses("app", {}), uses("other", {})];
    const reports = await play(
      [
        { projects: all, prs: both },
        { projects: quiet, prs: [] },
        { projects: quiet, prs: [] },
        { projects: all, prs: [] },
      ],
      "MERGED",
    );
    const merged = (n: number) => reports.map((r) => r.length === n);
    assert.deepEqual(merged(1), [false, true, false, true]);
  }
});
