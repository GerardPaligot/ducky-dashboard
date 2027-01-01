import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { occupied } from "../shared/launch.ts";
import { type WorktreeRemoval } from "../shared/schema/worktrees.ts";
import { type Facts } from "./cleanup-git.ts";
import { type Checked, classify, openPR, titleOf } from "./cleanup-groups.ts";
import { keepReason, settlePublished, sharedDoubt } from "./cleanup-list.ts";
import { refusal } from "./cleanup-remove.ts";
import { type Owners, type Standing } from "./owners.ts";
import { type Published } from "./sources/roles.ts";

const now = Date.parse("2026-03-10T10:00:00.000Z");
const hour = 3_600_000;
const head = "a".repeat(40);
const other = "b".repeat(40);
const repository = "example/app";

type Known = NonNullable<ReturnType<Published["branches"]["get"]>>[number];
const pull = (more: Partial<Known> = {}): Known => ({
  ...{
    number: 7,
    title: "Topic",
    url: "https://github.com/example/app/pull/7",
  },
  ...{ state: "OPEN", headRefOid: head, isCrossRepository: false },
  ...more,
});

// GitHub has the commit, and no open pull request.
const published = (more: Partial<Published> = {}): Published => ({
  ...{ heads: new Map(), branches: new Map(), pushed: new Set([head]) },
  ...more,
});

const owners = (more: Partial<Owners> = {}): Owners => ({
  ...{ tasks: [], named: [], pulls: [], allPulls: [], silent: false },
  standing: { kind: "none" },
  ...more,
});

// A worktree with nothing to lose, used two hours ago.
const facts = (more: Partial<Facts> = {}): Facts => ({
  ...{ id: "/app/topic", path: "/app/topic", head, branch: "topic" },
  ...{ main: false, locked: false, missing: false, running: false },
  ...{ agents: [], submodules: false, hidden: 0, pushes: [] },
  ...{ names: ["topic"], files: 0, commits: 0, activeAt: now - 2 * hour },
  ...more,
});

const agent = (title: string, updatedAt: string, more: object = {}) =>
  ({ title, updatedAt, ...more }) as Facts["agents"][number];

// Why Ducky refuses to remove it, after the owner selected it in this group.
const refused = (
  worktree: Facts,
  group: WorktreeRemoval["group"] = "recent",
  more: Partial<Checked> = {},
) => {
  const { activeAt, files, commits, pr, missing } = worktree;
  const row = {
    ...classify(worktree, now),
    ...{ files, commits, pr, missing, head: worktree.head },
    activeAt: activeAt && new Date(activeAt).toISOString(),
    ...more,
  } as Checked;
  return refusal(row, { head, group } as WorktreeRemoval, now);
};

test("A worktree with nothing to lose can be removed after an hour without activity", () => {
  for (const [hours, group] of [
    [0.9, "active"],
    [1.1, "recent"],
    [7.1 * 24, "safe"],
  ] as const) {
    const activeAt = now - hours * hour;
    assert.equal(classify(facts({ activeAt }), now).group, group);
  }
  assert.equal(refused(facts()), undefined);
});

test("A tool, a project or an address that is missing leaves a doubt about every worktree", () => {
  const known = { down: [], unlisted: [], repository };
  assert.equal(sharedDoubt(known), undefined);
  for (const [lacks, doubt] of [
    [{ down: ["paseo"] }, /check Paseo\. Check that it runs,/],
    [{ down: ["orca"] }, /check Orca\. Check that it runs,/],
    [
      { down: ["paseo", "orca"] },
      /check Paseo and Orca\. Check that they run,/,
    ],
    [{ unlisted: ["Api"] }, /worktrees of Api, .* in that project to see why/],
    [{ unlisted: ["Api", "Web"] }, /of Api, Web, .* in each project to see/],
    [{ repository: undefined }, /no GitHub origin/],
    // The tool comes first, because nothing else can be checked without it.
    [{ down: ["orca"], unlisted: ["Api"], repository: "" }, /check Orca/],
  ] as const) {
    const problem = sharedDoubt({
      ...known,
      ...(lacks as Partial<Parameters<typeof sharedDoubt>[0]>),
    });
    assert.match(problem ?? "", doubt);
    assert.match(refused(facts({ problem })) ?? "", doubt);
  }
});

test("A worktree that something else needs stays", () => {
  const free = { main: false, linked: false, around: false };
  assert.equal(keepReason(free), undefined);
  for (const [needs, why] of [
    [{ main: true }, /main checkout/],
    [{ linked: true }, /project in Ducky/],
    [{ around: true }, /worktree is inside it/],
  ] as const) {
    const keep = keepReason({ ...free, ...needs });
    assert.match(keep ?? "", why);
    assert.match(refused(facts({ keep })) ?? "", why);
  }
});

test("A recent worktree stays while its work, its task or its pull request needs it", () => {
  const standing = (kind: "open" | "unsure", note: string): Standing => ({
    ...{ kind, note },
  });
  const open = pull();
  const branches = new Map([["topic", [open]]]);
  for (const [name, worktree, why] of [
    ["a lock", facts({ problem: "It is locked in Git." }), /locked/],
    ["a file", facts({ files: 1 }), /files that are not committed/],
    ["an agent", facts({ running: true }), /agent is working/],
    ["activity", facts({ activeAt: now - 0.9 * hour }), /in the last hour/],
    [
      "an open task",
      settlePublished(facts(), {
        there: published(),
        owners: owners({ standing: standing("open", "Its task is open.") }),
      }),
      /^Its task is open\.$/,
    ],
    [
      "a task or a pull request that cannot be read",
      settlePublished(facts(), {
        there: published(),
        owners: owners({ standing: standing("unsure", "Nobody knows.") }),
      }),
      /^Nobody knows\.$/,
    ],
    [
      "an open pull request",
      settlePublished(facts(), { there: published({ branches }) }),
      /pull request is open/,
    ],
    ["GitHub", settlePublished(facts(), { repository }), /^GitHub answered/],
  ] as const)
    assert.match(refused(worktree) ?? "", why, name);
  assert.match(refused(facts(), "recent", { kept: true }) ?? "", /chose to/);
});

test("A finished task makes a worktree safe at once, and its removal still waits for an hour", () => {
  const finished = (hours: number) =>
    settlePublished(facts({ activeAt: now - hours * hour }), {
      there: published(),
      owners: owners({
        standing: { kind: "finished", reason: "task-complete" },
      }),
    });
  for (const hours of [0.9, 2])
    assert.deepEqual(classify(finished(hours), now), {
      ...{ group: "safe", reason: "task-complete", removable: true },
    });
  // Selected before the task was complete.
  assert.match(refused(finished(0.9)) ?? "", /used in the last hour/);
  assert.equal(refused(finished(2)), undefined);
});

test("A worktree that was safe stays after an agent worked there", () => {
  const quiet = facts({ activeAt: now - 30 * 24 * hour });
  assert.equal(refused(quiet, "safe"), undefined);
  for (const activeAt of [now, now - 2 * hour])
    assert.match(
      refused(facts({ activeAt }), "safe") ?? "",
      /used in the last 7 days/,
    );
});

test("Only an answer of GitHub says how many commits are missing", () => {
  const settle = (there?: Published, more: Partial<Facts> = {}) => {
    const { commits, problem } = settlePublished(
      facts({ commits: 2, ...more }),
      { there, failure: Error("secret"), repository },
    );
    return { commits, problem };
  };
  const without = published({ pushed: new Set() });
  assert.deepEqual(settle(without), { commits: 2, problem: undefined });
  assert.deepEqual(settle(published()), { commits: 0, problem: undefined });
  // No pull request and no branch saves the ones of its history.
  assert.equal(settle(published(), { hidden: 3 }).commits, 3);
  assert.equal(settle(without, { hidden: 3 }).commits, 5);

  const silent = settle();
  assert.equal(silent.commits, undefined);
  assert.match(silent.problem!, /^GitHub answered with an error\. Refresh/);
  // Nothing is missing at the commit of a branch, and another problem comes first.
  assert.equal(settle(undefined, { commits: 0 }).commits, 0);
  assert.equal(settle(undefined, { problem: "Locked." }).problem, "Locked.");
  assert.equal(settle(undefined, { missing: true }).problem, undefined);
});

test("Its task decides nothing while something else keeps the worktree", () => {
  const standing: Standing = { kind: "finished", reason: "task-complete" };
  const settle = (more: Partial<Facts>) =>
    settlePublished(facts(more), {
      there: published(),
      owners: owners({ standing }),
    }).standing;
  assert.deepEqual(settle({}), standing);
  for (const more of [{ missing: true }, { running: true }, { keep: "Kept." }])
    assert.equal(settle(more), undefined);
});

test("A pull request from a fork counts only at the same commit", () => {
  const fork = (headRefOid: string) =>
    published({
      branches: new Map([
        ["topic", [pull({ headRefOid, isCrossRepository: true })]],
      ]),
    });
  assert.equal(openPR(facts(), fork(other)), undefined);
  assert.equal(openPR(facts(), fork(head))?.number, 7);
  // One of the repository counts at any commit.
  const own = new Map([["topic", [pull({ headRefOid: other })]]]);
  assert.equal(openPR(facts(), published({ branches: own }))?.number, 7);
});

test("A worktree has the title of its work, or else its branch", () => {
  const agents = [
    agent("First", "2026-03-01T00:00:00.000Z"),
    agent("Last", "2026-03-02T00:00:00.000Z"),
    agent("Talk", "2026-03-03T00:00:00.000Z", { talk: "1" }),
  ];
  const all = facts({
    ...{ agents, pr: pull({ title: "Open pull" }), reading: true },
    owners: owners({ taskTitle: "Task", pullTitle: "Merged pull" }),
  });
  const titles: string[] = [];
  // Without the first one each time, the next one counts.
  for (const without of [
    {},
    { reading: undefined },
    { owners: owners({ pullTitle: "Merged pull" }) },
    { pr: undefined },
    { owners: undefined },
    { agents: [] },
    { branch: "" },
  ])
    titles.push(titleOf(Object.assign(all, without)));
  assert.deepEqual(titles, [
    ...["Reading folder", "Task", "Open pull", "Merged pull"],
    ...["Last", "topic", "No branch · aaaaaaa"],
  ]);
});

test("An agent that runs or waits for an answer occupies its worktree", () => {
  const updatedAt = "2026-03-10T10:00:00.000Z";
  for (const [status, talk, expected] of [
    ["running", undefined, true],
    ["waiting", undefined, true],
    ["idle", undefined, false],
    // It only reads there.
    ["running", "1", false],
  ] as const) {
    const workspace = {
      id: "/app/topic",
    } as Facts["agents"][number]["workspace"];
    const agents = [{ id: "one", status, talk, updatedAt, workspace }];
    assert.equal(occupied({ agents }, "/app/topic"), expected, status);
    assert.equal(occupied({ agents }, "/app/other"), false);
  }
});
