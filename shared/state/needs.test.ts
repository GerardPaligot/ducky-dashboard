import "../../testing/setup.ts";
import { branchNeed } from "./branch-need.ts";
import { type Red } from "../../shared/health.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldBy } from "../held.ts";
import { type Activity } from "../schema/activity.ts";
import { type Agent } from "../schema/agents.ts";
import { folderRepository } from "../../services/none/index.ts";
import { type Health } from "../schema/health.ts";
import { type LinkedProject, type SourceProject } from "../schema/projects.ts";
import { type PR } from "../schema/pulls.ts";
import { type ShownRoadmap } from "../schema/roadmaps.ts";
import { type ServiceStatus } from "../schema/services.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { withServices } from "../services.ts";
import { toolItem } from "../tool-names.ts";
import { type ShownTaskEnd } from "../schema/task-ends.ts";
import { heldAndRead, projectView } from "./held.ts";
import { toolEntries } from "./missingTools.ts";
import { needs, waitsSince, type Needs } from "./needs.ts";
import { needsOf } from "./stage-now.ts";
import { subjectOf } from "./stage-subject.ts";
import {
  branchEntry,
  key,
  prEntry,
  queue,
  roadmapEntry,
  runEntry,
  taskEntry,
  type Entry,
  type QueueItem,
} from "./work.ts";

const at = "2026-01-02T10:00:00.000Z";

const pull = (project: string, number: number, more: Partial<PR> = {}): PR => ({
  ...{ number, title: `Change ${number}`, branch: "topic-" + number },
  url: `https://github.com/example/${project}/pull/${number}`,
  ...{ ci: "failed", review: "pending" },
  ...more,
});

const agent = (id: string, more: Partial<Agent> = {}): Agent => ({
  ...{ id, title: "Agent " + id, orchestrator: "paseo", provider: "codex" },
  ...{ canStop: true, canOpen: false, updatedAt: at },
  ...{ status: "done", unread: true },
  ...more,
});

type Page = Partial<Pick<Snapshot, "agents" | "prs" | "tasks">>;

// An overview with one project for each name, and what the page of each one has.
function world(pages: Record<string, Page>, more: Partial<Snapshot> = {}) {
  const names = Object.keys(pages);
  const sources = names.map((name): SourceProject => ({
    ...{ id: "/work/" + name, name, repository: "example/" + name },
    ...{ orchestrators: ["paseo"] },
    ...{ workspaceCount: 0, workspaces: [] },
  }));
  const projects = names.map((name): LinkedProject =>
    withServices({
      ...{ id: name, name, sourceId: "/work/" + name },
      ...{ repository: "example/" + name, workspaceName: "Main" },
      ...{ workspaceId: "w-" + name, tasks: { tracker: "github" } },
    }),
  );
  const all = Object.values(pages);
  const overview: Snapshot = {
    ...{ projects, sources, errors: {}, tasks: [] },
    agents: all.flatMap((p) => p.agents ?? []),
    // The pull requests of other people are only on the page of their project.
    prs: all.flatMap((p) => p.prs ?? []).filter((p) => p.mine !== false),
    ...more,
  };
  return {
    ...overview,
    held: names.map((name) =>
      heldBy(
        name,
        { agents: [], prs: [], tasks: [], ...pages[name] },
        overview,
      ),
    ),
  };
}

const titles = (items: QueueItem[]) => items.map((i) => i.entry.value.title);

const names = ({ unsure }: Needs) => unsure.map((p) => p.name);

const short = (data: Snapshot) =>
  needs(data).groups.map(({ count, items, projects }) => [
    projects.map((p) => p.name).join("+"),
    count,
    titles(items),
  ]);

test("The starred projects come first, then the others by name, without those that need nothing", () => {
  const data = world(
    {
      plants: { prs: [pull("plants", 1)] },
      quiet: { prs: [pull("quiet", 2, { ci: "passed" })] },
      zoo: { prs: [pull("zoo", 3)] },
      atlas: { prs: [pull("atlas", 4)] },
    },
    { starred: ["zoo"] },
  );
  assert.deepEqual(short(data), [
    ["zoo", 1, ["Change 3"]],
    ["atlas", 1, ["Change 4"]],
    ["plants", 1, ["Change 1"]],
  ]);
  assert.equal(needs(data).count, 3);
  assert.deepEqual(needs(data).unsure, []);
});

test("An item of two projects is counted once, in a group that names them", () => {
  const shared = agent("both");
  const data = world({
    beta: { agents: [shared, agent("own")] },
    alpha: { agents: [shared, agent("a")] },
    gamma: { agents: [agent("last")] },
  });
  assert.deepEqual(short(data), [
    // On its page, it has both.
    ["alpha", 2, ["Agent a"]],
    ["alpha+beta", 1, ["Agent both"]],
    ["beta", 2, ["Agent own"]],
    ["gamma", 1, ["Agent last"]],
  ]);
  assert.equal(needs(data).count, 4);
});

test("What is in no project has a group of its own, and only an agent that waits for a permission counts", () => {
  const data = world(
    { plants: { agents: [agent("in")] } },
    {
      agents: [
        agent("in"),
        agent("alone"),
        agent("asks", { status: "waiting", unread: false }),
      ],
      prs: [pull("elsewhere", 9, { reviewRequestedFromMe: true })],
    },
  );
  const { count, groups, outside, waiting } = needs(data);
  assert.deepEqual(titles(groups.flatMap((g) => g.items)), ["Agent in"]);
  assert.deepEqual(titles(waiting), ["Agent asks"]);
  assert.deepEqual(titles(outside), ["Agent alone", "Change 9"]);
  assert.equal(count, 2);
});

test("A review that somebody asks is under its project, also with nothing at work there", () => {
  const asked = pull("plants", 1, {
    ci: "passed",
    reviewRequestedFromMe: true,
  });
  const data = world({ plants: { prs: [asked] } });
  for (const held of [data.held, []]) {
    const { count, groups, outside } = needs({ ...data, held });
    assert.equal(count, 1);
    assert.deepEqual(
      groups.map((group) => group.projects.map(({ name }) => name)),
      [[data.projects![0].name]],
    );
    assert.deepEqual(outside, []);
  }
});

test("A review is said once, and one on the owner's own pull request not at all", () => {
  const asked = { ci: "passed", reviewRequestedFromMe: true } as const;
  const data = world({ plants: { prs: [pull("plants", 1, asked)] } });
  const own = pull("plants", 2, { ...asked, mine: true });
  const shown = projectView(data.projects![0].id, {
    ...data,
    prs: [...data.prs, own],
  });
  assert.deepEqual(
    shown.prs.map((pr) => pr.number),
    [1],
  );
});

test("The page of a project adds what only it read to what the overview holds", () => {
  const data = world({ plants: { prs: [pull("plants", 1)] } });
  const id = data.projects![0].id;
  const older = pull("plants", 1, { title: "Before" });
  const page = { ...data, prs: [older, pull("plants", 2)] };
  assert.deepEqual(
    heldAndRead(id, data, page).prs.map((pr) => pr.title),
    ["Change 1", "Change 2"],
  );
  // Also when the page lacks what the overview holds.
  const other = { ...data, prs: [pull("plants", 2)] };
  assert.equal(queue(other, data).length, 2);
});

test("A project is incomplete when one of its sources does not answer, and keeps its items", () => {
  const calm = { plants: { prs: [pull("plants", 1)] }, zoo: {} };
  const status: ServiceStatus = { id: "github", role: "code" };
  const problem = "GitHub did not answer.";
  const change = (
    more: Partial<LinkedProject>,
    all: Partial<Snapshot> = {},
  ) => {
    const data = world(calm, all);
    const [plants, zoo] = data.projects!;
    return { ...data, projects: [{ ...plants, ...more }, zoo] };
  };
  const good = { readAt: at, commit: "a".repeat(40), branch: "main" };
  const health = (name: string): Health => ({
    ...{ ...good, repository: "example/" + name },
    ...{ url: "https://github.com/", state: { kind: "passed" } },
  });
  const lost = world(calm);
  for (const [data, unsure] of [
    [change({ uses: [{ ...status, problem }] }), ["plants"]],
    [
      change({ outage: { reason: "Paseo did not answer.", blocked: true } }),
      ["plants"],
    ],
    // The comments of its pull requests.
    [
      {
        ...lost,
        held: lost.held!.map((h, i) =>
          i ? h : { ...h, unread: true as const },
        ),
      },
      ["plants"],
    ],
    // Ducky never read the checks of the other one.
    [
      change({}, { errors: { health: problem }, health: [health("plants")] }),
      ["zoo"],
    ],
    [{ ...lost, held: undefined }, ["plants", "zoo"]],
    // Its last checks are old, or GitHub does not answer at all.
    [
      { ...lost, health: [health("plants"), { ...health("zoo"), late: true }] },
      ["zoo"],
    ],
    [
      { ...lost, errors: { github: problem }, health: [health("plants")] },
      ["zoo"],
    ],
    // The owner paused it, or the panel has nothing from it.
    [
      change(
        {
          services: {
            ...lost.projects![0].services,
            code: { repository: "example/plants", pausedAt: at },
          },
        },
        { errors: { health: problem }, health: [health("zoo")] },
      ),
      [],
    ],
    [change({ uses: [{ ...status, problem, pausedAt: at }] }), []],
    // Nothing of it is on GitHub.
    [
      change(
        { repository: folderRepository("/ducky-test/plants") },
        { errors: { github: problem }, health: [health("zoo")] },
      ),
      [],
    ],
    // It has more issues than Ducky reads.
    [change({ uses: [{ ...status, problem, limited: true }] }), []],
  ] as [Snapshot, string[]][]) {
    const found = needs(data);
    assert.deepEqual(names(found), unsure);
    if (data.held) assert.equal(found.count, 1);
  }
});

test("A project that is not available now can miss something", () => {
  const { projects, ...data } = world({ plants: {}, zoo: {} });
  const [{ id, name, repository, sourceId }, zoo] = projects!;
  const found = needs({
    ...{ ...data, projects: [zoo] },
    unavailable: [
      {
        ...{ id, name, repository, sourceId },
        ...{ reason: "workspace", detail: "The workspace is gone." },
      },
    ],
  });
  assert.deepEqual(found.groups, []);
  assert.deepEqual(names(found), ["plants"]);
});

test("An item says since when it waits, if Ducky knows", () => {
  const changed = (
    kind: Activity["kind"],
    item: string,
    hour: number,
    id: number,
  ): Activity => ({
    ...{ id, kind, item, title: "" },
    at: `2026-01-02T0${hour}:00:00.000Z`,
  });
  const failing = pull("plants", 1, { mine: true, conflicts: true });
  const unknown = pull("plants", 2);
  const left = pull("plants", 3, { ci: "passed" });
  const data = world(
    { plants: { agents: [agent("a")], prs: [failing, unknown, left] } },
    {
      // The latest first.
      activity: [
        changed("pr-failed", "example/plants#1", 5, 4),
        changed("pr-conflicts", "example/plants#1", 4, 3),
        // It passed since, or was another reason.
        changed("pr-failed", "example/plants#1", 2, 2),
        changed("pr-changes", "example/plants#1", 1, 1),
      ],
      findings: [
        {
          ...{ url: left.url, open: [1] },
          requestId: "00000000-0000-4000-8000-000000000001",
          sent: {
            ...{ state: "nothing", agentId: "a", resolved: 0 },
            ...{ answered: 0, unanswered: 1 },
          },
        },
      ],
    },
  );
  const since = Object.fromEntries(
    needs(data)
      .groups.flatMap((g) => g.items)
      .map((item) => [key(item.entry), waitsSince(item, data)]),
  );
  // A workflow takes care of the conflicts.
  const [first] = data.prs;
  assert.equal(
    waitsSince(
      { entry: prEntry(first), reason: "CI failed", tone: "failed" },
      data,
    ),
    "2026-01-02T05:00:00.000Z",
  );
  assert.deepEqual(since, {
    "Agent:a": at,
    "example/plants#1": "2026-01-02T04:00:00.000Z",
    "example/plants#2": undefined,
    "example/plants#3": at,
  });
});

test("Each kind of item has its own time", () => {
  const branch: Health = {
    ...{ repository: "example/plants", branch: "main", url: "" },
    ...{ commit: "a".repeat(40), readAt: "2026-01-03T10:00:00.000Z" },
    state: {
      ...{ kind: "broken", checks: [{ name: "Build" }] },
      since: { commit: "b".repeat(40), at, title: "Sample", url: "" },
    },
  };
  const id = "00000000-0000-4000-8000-000000000001";
  const stuck = pull("plants", 5, {
    ...{ ci: "passed", mine: true, conflicts: true, taskIds: ["1"] },
    updatedAt: "2020-01-01T00:00:00.000Z",
  });
  const task = { id: "1", title: "Sample", url: "" };
  const data: Snapshot = {
    ...{ agents: [agent("a")], prs: [stuck], tasks: [task] },
    ...{ errors: {} },
    fixes: [{ url: stuck.url, state: "remain", agentId: "a" }],
  };
  const run = { id, projectId: id, title: "Sample", createdAt: at, next: {} };
  const since = (entry: Entry, reason = "") =>
    waitsSince({ entry, reason, tone: "waiting" }, data);
  assert.equal(since(branchEntry(branch)), at);
  assert.equal(since(taskEntry(task)), at);
  assert.equal(since(prEntry(stuck), "No activity"), stuck.updatedAt);
  assert.equal(
    since(
      runEntry({ ...run, state: { kind: "ready", at } } as unknown as ShownRun),
    ),
    at,
  );
  const plan = (kind: "proposed" | "running") =>
    since(
      roadmapEntry({
        ...{ id, projectId: id, createdAt: at, steps: [], state: { kind } },
      } as unknown as ShownRoadmap),
    );
  assert.equal(plan("proposed"), at);
  // It started long after it was made.
  assert.equal(plan("running"), undefined);
});

test("A missing tool is one card for each tool, which two projects share, and is in no task", () => {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const note = "Orca does not have Sample now.";
  const queue = (provider: string, hour: number) => ({
    ...{ ahead: 0, since: `2026-01-02T0${hour}:00:00.000Z` },
    tool: { orchestrator: "orca" as const, provider },
  });
  const run = (n: number, projectId: string, waits: object) =>
    ({
      ...{ id: id(n), projectId, taskId: String(n), title: "Task " + n },
      ...{ createdAt: at, next: {}, steps: [] },
      state: { kind: "waiting", step: "start", note, ...waits },
    }) as unknown as ShownRun;
  const task = { id: "1", title: "Task 1", url: "" };
  const data = world(
    { plants: { tasks: [task] }, trees: {} },
    {
      workflows: {
        ...{ paused: false, saved: [] },
        runs: [
          run(1, "plants", { queue: queue("sample", 5) }),
          run(2, "trees", { queue: queue("sample", 4) }),
          run(3, "trees", { queue: queue("other", 6) }),
          run(4, "trees", {}),
        ],
      },
      garden: {
        ...{ cleanups: [], starts: [] },
        looks: [
          {
            ...{ id: id(5), projectId: "plants", createdAt: at, pulls: [] },
            state: { kind: "waiting", note, queue: queue("sample", 7) },
          },
        ],
      },
    },
  );
  assert.deepEqual(short(data), [
    ["plants+trees", 1, ["Sample"]],
    ["trees", 2, ["Other"]],
  ]);
  const [entry] = toolEntries(data);
  assert.equal(key(entry), toolItem(entry.value.tool));
  const { detail, items, since } = entry.value;
  assert.deepEqual(
    [detail, since, items.map((i) => i.title)],
    [
      ...[note, queue("sample", 4).since],
      ["Task 2", "Task 1", "Look for what to clean"],
    ],
  );
  const item = { entry, reason: "Tool missing", tone: "waiting" };
  assert.equal(waitsSince(item, data), since);
  // The line of its own workflow says it there.
  const from = { view: data, overview: data, busy: new Set<string>() };
  assert.deepEqual(needsOf(subjectOf({ task }, { ...from, pulls: [] })), []);
});

test("A computer is a card once it did not answer for a day, only with work that waits for it", () => {
  const [silent, idle] = ["computer-1a2b3c4d", "computer-5e6f7a8b"];
  const run = {
    ...{ id: crypto.randomUUID(), projectId: "plants", title: "Water them" },
    ...{ taskId: "1", createdAt: at, next: {}, steps: [] },
    state: {
      ...{ kind: "waiting", step: "start", note: "Shed does not answer." },
      queue: { since: at, computer: silent },
    },
  } as unknown as ShownRun;
  const hours = (count: number) =>
    new Date(Date.now() - count * 3_600_000).toISOString();
  const dataAfter = (awaySince: string) =>
    world(
      { plants: { tasks: [{ id: "1", title: "Task 1", url: "" }] }, trees: {} },
      {
        computers: [silent, idle].map((id) => ({
          ...{ id, name: id === silent ? "Shed" : "Attic", awaySince },
          ...{ state: "away" as const, tools: ["paseo" as const] },
        })),
        workflows: { paused: false, saved: [], runs: [run] } as never,
      },
    );
  assert.deepEqual(short(dataAfter(hours(25))), [["plants", 1, ["Shed"]]]);
  assert.deepEqual(short(dataAfter(hours(23))), []);
});

test("The overview gets only what can matter of the pull requests and tasks of other people", () => {
  const calm = { mine: false, ci: "passed" } as const;
  const first = pull("plants", 1, { ...calm, isCrossRepository: false });
  const next = pull("plants", 2, {
    ...{ ci: "passed", mine: true, baseRefName: first.branch },
    ...{ review: "approved", mergeState: "allowed", taskIds: ["pull"] },
  });
  const failing = pull("plants", 3, { mine: false });
  const other = pull("plants", 4, calm);
  const task = (id: string, linkedOnly?: true) => ({
    ...{ id, title: "Task " + id, url: "", linkedOnly },
  });
  const { others, prs, tasks } = heldBy(
    "plants",
    {
      agents: [],
      prs: [first, next, failing, other],
      tasks: [task("pull"), task("run", true), task("design"), task("none")],
    },
    {
      ...{ prs: [next], tasks: [task("pull")] },
      designs: [{ taskId: "design" }],
      workflows: { saved: [], runs: [{ taskId: "run" }] },
    } as unknown as Snapshot,
  );
  // The first one goes before a pull request of the owner.
  assert.deepEqual(others.prs, [first, failing]);
  assert.deepEqual(prs, [first.url, next.url, failing.url]);
  assert.deepEqual(tasks, [
    { id: "pull" },
    { id: "run", linkedOnly: true },
    { id: "design" },
  ]);
  assert.deepEqual(
    others.tasks.map((t) => t.id),
    ["run", "design"],
  );
});

test("What an agent left on a pull request is said once, also when its project lacks the task", () => {
  const conflicts = { ci: "passed", mine: true, conflicts: true } as const;
  const held = pull("plants", 1, { ...conflicts, taskIds: ["far"] });
  const free = pull("free", 2, { ...conflicts, taskIds: ["free"] });
  const data = world(
    { plants: { prs: [held] } },
    {
      prs: [held, free],
      tasks: ["far", "free"].map((id) => ({
        id,
        title: "Task " + id,
        url: "",
      })),
      fixes: [held, free].map(({ url }) => ({ url, state: "remain" })),
    },
  );
  const { groups, outside } = needs(data);
  assert.deepEqual(titles(groups.flatMap((g) => g.items)), ["Change 1"]);
  assert.deepEqual(titles(outside), ["Task free", "Change 2"]);
});

test("An item leaves at the click, also one that two projects share, and returns after a failure", () => {
  const shared = agent("both");
  const data = world({
    alpha: { agents: [shared], prs: [pull("alpha", 1)] },
    beta: { agents: [shared] },
  });
  const click = (...on: string[]) => ({
    ...data,
    clicks: [{ id: "click", on, label: "Merging…", tone: "running" as const }],
  });
  const own = click(key(prEntry(data.prs[0])));
  assert.deepEqual(short(own), [["alpha+beta", 1, ["Agent both"]]]);
  assert.equal(needs(own).count, 1);
  assert.deepEqual(needs(own).clicked, [key(prEntry(data.prs[0]))]);
  const both = click("Agent:both");
  assert.deepEqual(short(both), [["alpha", 1, ["Change 1"]]]);
  assert.equal(needs(both).count, 1);
  // A click that failed is in no snapshot.
  assert.equal(needs(data).count, 2);
});

test("a task of somebody else that waits for the confirmation is in its project", () => {
  const task = { ...{ id: "example/app#7", title: "Add a clock", url: "" } };
  const { id: taskId, title } = task;
  const data = world(
    { app: { tasks: [{ ...task, author: "eve", outside: {} }] } },
    {
      outside: {
        confirmed: [],
        asked: [{ taskId, title, author: "eve", at }],
      },
    },
  );
  const { count, groups } = needs(data);
  assert.equal(count, 1);
  assert.deepEqual(
    groups.flatMap((g) => g.items.map((i) => i.reason)),
    ["Confirm its text"],
  );
});

test("A red branch that was read some time ago is said with its age", () => {
  const red = { kind: "broken" } as Red;
  const read = (minutes: number, late?: boolean) =>
    branchNeed(
      {
        ...({ late } as Health),
        readAt: new Date(Date.now() - minutes * 60_000).toISOString(),
      },
      red,
    ).reason;
  assert.equal(read(59), "Broken");
  assert.equal(read(180), "Broken. Read 3h ago");
  // A late answer says itself that it is old.
  assert.equal(read(180, true), "Broken");
});

test("The end of a task that needs the owner is in the panel and on the page of its project", () => {
  const list = crypto.randomUUID();
  const end = (
    n: number,
    projectId: string,
    state: ShownTaskEnd["state"],
  ): ShownTaskEnd => ({
    ...{ id: crypto.randomUUID(), projectId, title: "End " + n },
    ...{ taskId: `mylist:${list}:${n}`, createdAt: at, tries: 1, state },
  });
  const reason = "The file is closed.";
  const data = world(
    { kites: {}, zoo: {} },
    {
      taskEnds: [
        end(1, "kites", { kind: "failed", at, reason }),
        end(2, "kites", { kind: "unknown", at, reason }),
        end(3, "kites", { kind: "yours", at }),
        end(4, "zoo", { kind: "yours", at }),
        // Ducky goes on with these.
        end(5, "zoo", { kind: "wanted" }),
        end(6, "zoo", { kind: "running", at }),
      ],
    },
  );
  assert.deepEqual(short(data), [
    ["kites", 3, ["End 1", "End 2", "End 3"]],
    ["zoo", 1, ["End 4"]],
  ]);
  const { groups } = needs(data);
  assert.deepEqual(
    groups[0].items.map(({ reason, tone }) => [reason, tone]),
    [
      ["Mark as done failed", "failed"],
      ["Ducky does not know if Mark as done worked", "waiting"],
      ["Close the task in your list", "waiting"],
    ],
  );
  for (const { items, projects } of groups) {
    const page = queue(projectView(projects[0].id, data), data);
    assert.deepEqual(titles(page), titles(items));
    for (const item of items) assert.equal(waitsSince(item, data), at);
  }
});
