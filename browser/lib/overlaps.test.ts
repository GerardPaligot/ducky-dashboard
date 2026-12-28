import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Overlap, type Side } from "../../shared/schema/overlaps.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { itemsOf, leftOutOf, overlapLabel, overlapsOf } from "./overlaps.ts";
import { agentEntry, key, prEntry, queue, taskEntry } from "./work.ts";
import { withServices } from "../../shared/services.ts";

const task = (id: string): Task => ({ id, title: "Task " + id, url: "" });
const pr = (number: number, taskIds: string[]): PR => ({
  number,
  title: "Change " + number,
  url: "https://github.com/Example/app/pull/" + number,
  branch: "topic-" + number,
  taskIds,
  ci: "passed",
  review: "changes",
});
const agent = (id: string, more?: Partial<Agent>): Agent => ({
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  id,
  title: "Agent " + id,
  provider: "codex",
  updatedAt: "",
  status: "running",
  ...more,
});
const pulls = [pr(1, ["1"]), pr(2, ["2"]), pr(3, ["2"]), pr(4, [])];
const agents = [agent("author", { prNumber: 1 }), agent("branch"), agent("x")];

// GitHub and the agent tools can write the same address differently.
const side = (number: number): Side => ({
  item: pulls[number - 1].url.toLowerCase(),
  taskIds: pulls[number - 1].taskIds!,
});
const branch: Side = { item: "branch", taskIds: ["3"] };
const overlap = (
  sides: Overlap["sides"],
  files: string[] | undefined,
  skipped: string[] = [],
): Overlap => ({
  projectId: "p",
  sides,
  at: "2030-01-01T00:00:00Z",
  outdated: false,
  result: files
    ? { kind: "compared", files, skipped }
    : { kind: "failed", reason: "Sample reason." },
});

const view = (...list: Overlap[]): Snapshot => ({
  agents,
  prs: pulls,
  tasks: ["1", "2", "3"].map(task),
  issues: [],
  errors: {},
  overlaps: { list, leftOut: {} },
});
const labelOf = (id: string, data: Snapshot) =>
  overlapLabel(taskEntry(task(id)), data);

test("Two tasks in conflict show the same files, each from its side", () => {
  const data = view(overlap([side(1), branch], ["a.ts"]));
  const [one] = overlapsOf(taskEntry(task("1")), data);
  const [three] = overlapsOf(taskEntry(task("3")), data);
  assert.deepEqual(one.other, branch);
  assert.deepEqual(three.other, side(1));
  assert.deepEqual(one.result, three.result);
  assert.deepEqual(overlapsOf(taskEntry(task("2")), data), []);
});

test("The label counts each other task once", () => {
  const twice = [
    overlap([side(2), side(1)], ["a.ts"]),
    overlap([side(1), side(3)], ["b.ts"]),
  ];
  assert.equal(labelOf("1", view(...twice)), "Overlaps 1 task");
  const more = view(...twice, overlap([branch, side(1)], ["a.ts"]));
  assert.equal(labelOf("1", more), "Overlaps 2 tasks");
  assert.equal(labelOf("3", more), "Overlaps 1 task");
  // A pull request without a task still counts.
  const alone = view(overlap([side(4), side(1)], ["a.ts"]));
  assert.equal(labelOf("1", alone), "Overlaps 1 task");
});

test("What Ducky could not compare has no label, and is still listed", () => {
  const data = view(
    overlap([side(1), side(2)], undefined),
    overlap([side(1), branch], [], ["image.bin"]),
  );
  assert.equal(labelOf("1", data), undefined);
  assert.equal(overlapsOf(taskEntry(task("1")), data).length, 2);
});

test("A pull request and an agent have the overlaps of their work", () => {
  const data = view(overlap([side(1), branch], ["a.ts"]));
  for (const entry of [
    prEntry(pulls[0]),
    agentEntry(agents[0]),
    agentEntry(agents[1]),
  ])
    assert.equal(overlapLabel(entry, data), "Overlaps 1 task", key(entry));
  assert.equal(overlapLabel(prEntry(pulls[1]), data), undefined);
  assert.equal(overlapLabel(agentEntry(agents[2]), data), undefined);
});

test("A side opens its task, else its pull request, else its agent", () => {
  const data = view();
  const opens = (some: Side, known = data) => itemsOf(some, known).map(key);
  assert.deepEqual(opens(side(1)), ["Task:1"]);
  assert.deepEqual(opens(side(1), { ...data, tasks: [] }), ["example/app#1"]);
  assert.deepEqual(opens(branch, { ...data, tasks: [] }), ["Agent:branch"]);
  assert.deepEqual(opens({ item: "gone", taskIds: [] }), []);
});

const project = (
  name: string,
  tasks: LinkedProject["tasks"],
  repository = "Example/App",
): LinkedProject =>
  withServices({
    id: name.toLowerCase(),
    name,
    repository,
    sourceId: "source",
    workspaceId: "workspace",
    workspaceName: "Workspace",
    tasks,
  });
const asana = (id: string) =>
  ({ tracker: "asana", kind: "project", id }) as const;

test("A pull request has the tasks left out of each of its projects", () => {
  const inAsana = (id: string, projectId: string): Task => ({
    ...task(id),
    projects: [{ id: projectId, name: "Sample" }],
  });
  const data: Snapshot = {
    ...view(),
    agents: [agent("author", { prNumber: 4, taskId: "3" })],
    tasks: [inAsana("1", "10"), inAsana("2", "20"), inAsana("3", "30")],
    projects: [
      project("One", asana("10")),
      project("Two", asana("20")),
      project("Three", asana("30")),
      project("Issues", { tracker: "github" }),
      project("Elsewhere", { tracker: "github" }, "example/site"),
      project("Moved", asana("10"), "example/site"),
    ],
  };
  const leftOut = (number: number, counts: Record<string, number>) =>
    leftOutOf(pulls[number - 1], {
      ...data,
      overlaps: { list: [], leftOut: counts },
    });
  const asanaCounts = { one: 3, two: 1, three: 2 };
  assert.deepEqual(leftOut(1, asanaCounts), [{ name: "One", count: 3 }]);
  assert.deepEqual(leftOut(2, asanaCounts), [{ name: "Two", count: 1 }]);
  // Only its agent has the task.
  assert.deepEqual(leftOut(4, asanaCounts), [{ name: "Three", count: 2 }]);
  // One with GitHub Issues holds every pull request of its repository.
  assert.deepEqual(leftOut(1, { ...asanaCounts, issues: 4 }), [
    { name: "One", count: 3 },
    { name: "Issues", count: 4 },
  ]);
  assert.deepEqual(leftOut(1, { elsewhere: 5, moved: 6 }), []);
  assert.deepEqual(leftOut(1, { one: 0, two: 1 }), []);
  assert.deepEqual(leftOutOf(pulls[0], { ...data, overlaps: undefined }), []);
});

test("A pull request without a known project has the tasks left out in its repository", () => {
  // The task that links it is not in the overview.
  const data: Snapshot = {
    ...view(),
    tasks: [],
    projects: [
      project("One", asana("10")),
      project("Moved", asana("10"), "example/site"),
    ],
    overlaps: { list: [], leftOut: { one: 3, moved: 6 } },
  };
  assert.deepEqual(leftOutOf(pulls[0], data), [{ name: "One", count: 3 }]);
});

test("An overlap does not change what needs the owner", () => {
  const without = queue(view());
  assert.ok(without.length > 0);
  assert.deepEqual(
    queue(
      view(
        overlap([side(1), branch], ["a.ts"]),
        overlap([side(2), branch], undefined),
      ),
    ),
    without,
  );
});
