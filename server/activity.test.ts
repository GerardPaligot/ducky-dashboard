import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent } from "../shared/schema/agents.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { compare, type Seen } from "./activity.ts";
import { messageFor } from "./push.ts";
import { openActivity } from "./storage/activity.ts";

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

test("Only new tasks of the owner are reported", async () => {
  assert.deepEqual(
    await play([
      { errors: { asana: "x" } },
      { tasks: [task("1")] },
      { tasks: [task("1"), task("2"), task("3", { linkedOnly: true })] },
      { tasks: [task("2")] },
      { tasks: [task("1"), task("2")] },
    ]),
    [[], [], ["task-added Task:2"], [], []],
  );
});

const repository = (name: string): DuckyProject => ({
  id: name,
  name,
  repository: "Example/" + name,
  sourceId: name,
  workspaceId: name,
  workspaceName: name,
  tasks: { tracker: "github" },
});

test("Each task list starts silent, and a failed one keeps what it knew", async () => {
  const [asana, app] = [task("1"), task("example/app#1")];
  const projects = [repository("App")];
  const taskRepositories = ["example/app"];
  const both = { projects, taskRepositories, tasks: [asana, app] };
  const more = {
    ...both,
    tasks: [...both.tasks, task("2"), task("example/app#2")],
  };
  assert.deepEqual(
    await play([
      { tasks: [asana] },
      both,
      // Asana fails while an issue arrives, then the reverse.
      {
        ...both,
        errors: { asana: "x" },
        tasks: [app, task("example/app#2")],
      },
      {
        projects,
        errors: { githubTasks: "x" },
        tasks: [asana, task("2")],
      },
      more,
    ]),
    [[], [], ["task-added Task:example/app#2"], ["task-added Task:2"], []],
  );
  // Unlinked, given an issue, and linked again.
  assert.deepEqual(await play([both, { tasks: [asana] }, more]), [
    [],
    [],
    ["task-added Task:2"],
  ]);
  // A project whose tool does not answer is still linked.
  const outage = { projects, tasks: [asana], errors: { orca: "x" } };
  assert.deepEqual(await play([both, outage, more]), [
    [],
    [],
    ["task-added Task:2", "task-added Task:example/app#2"],
  ]);
});

test("What was stored before GitHub Issues still tells old Asana tasks from new ones", async () => {
  const stored: Seen = { agents: {}, prs: {}, tasks: ["1"] };
  const now = data({
    projects: [repository("App")],
    taskRepositories: ["example/app"],
    tasks: [task("1"), task("2"), task("example/app#1")],
  });
  const { found } = await compare(stored, now, async () => "OPEN");
  assert.deepEqual(
    found.map((f) => f.item),
    ["Task:2"],
  );
  const empty = await compare(
    { ...stored, tasks: [] },
    now,
    async () => "OPEN",
  );
  assert.deepEqual(empty.found, []);
});

test("A restart keeps the history and repeats nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-01") });
  const path = join(mkdtempSync(join(tmpdir(), "ducky-activity-")), "db");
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
  assert.doesNotMatch(JSON.stringify(both), /Secret/);
  assert.equal(messageFor([waiting], { ...choices, agents: false }), undefined);
  assert.equal(messageFor([merged], choices), undefined);
});
