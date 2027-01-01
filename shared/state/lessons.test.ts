import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBranch } from "../launch.ts";
import { type Agent } from "../schema/agents.ts";
import { type Assignment } from "../schema/launch.ts";
import { type Lesson, type LessonState } from "../schema/lessons.ts";
import { type DuckyProject } from "../schema/projects.ts";
import { type PR } from "../schema/pulls.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { pullMerged } from "../workflows-words.ts";
import { detailOf } from "./details.ts";
import { lessonProblem, unwritten, withLesson, writerOf } from "./lessons.ts";
import { projectView } from "./held.ts";
import { needs } from "./needs.ts";
import { withServices } from "../services.ts";

const at = "2026-07-01T10:00:00Z";
const launch = "0b8e4f6c-2f0e-4d0a-8a55-1f1d5a3c7e01";
const project: DuckyProject = withServices({
  id: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11",
  ...{ name: "Tools", repository: "Example/tools", sourceId: "p1" },
  ...{ workspaceName: "Main", workspaceId: "main" },
  tasks: { tracker: "github" },
});
const [first, second] = [1, 2].map((n) => ({
  id: `1f1f0c2a-0000-4000-8000-00000000000${n}`,
  ...{ type: "remove", text: "Rule " + n, file: "AGENTS.md" },
  reason: "Nobody needs it.",
})) as Lesson["rules"];
const proposed: LessonState = { kind: "proposed", at };
const lesson = (state: LessonState, rules = [first, second]): Lesson => ({
  id: "7c1b9d3e-1111-4111-8111-111111111111",
  ...{ projectId: project.id, createdAt: at, pulls: [], rules, state },
});
const decided = [
  { ...first, answer: "accepted" as const },
  { ...second, answer: "refused" as const },
];
const data = (value: Lesson, more?: Partial<Snapshot>): Snapshot => ({
  ...{ agents: [], tasks: [], prs: [], errors: {} },
  projects: [project],
  lessons: { list: [value], weekly: [] },
  ...more,
});

test("the rules are applied once, after a decision about each one", () => {
  const ready = lesson(proposed, decided);
  const problem = (now: Lesson, requestId?: string) =>
    lessonProblem(ready, data(now), requestId);
  assert.equal(problem(ready), undefined);
  assert.match(problem(lesson(proposed))!, /each rule/);
  assert.match(problem(lesson(proposed, [decided[1]]))!, /at least one/);
  const applied = lesson({ kind: "applied", at, launch }, decided);
  assert.match(problem(applied)!, /not waiting/);
  // This form can send its own launch again.
  assert.equal(problem(applied, launch), undefined);
  const gone = { ...data(ready), lessons: undefined };
  assert.match(lessonProblem(ready, gone)!, /not waiting/);
});

test("a decision keeps the words of the owner, and a decision can be taken back", () => {
  const { id } = lesson(proposed);
  const decide = (
    old: Snapshot,
    answer?: "accepted" | "refused",
    text?: string,
  ) => withLesson(old, { type: "decide", id, rule: first.id, answer, text });
  const words = " In my words. ";
  const accepted = decide(data(lesson(proposed)), "accepted", words);
  const [one, two] = accepted.lessons!.list[0].rules;
  assert.deepEqual([one.answer, one.text], ["accepted", "In my words."]);
  assert.deepEqual(two, second);
  const back = decide(accepted).lessons!.list[0].rules[0];
  assert.deepEqual([back.answer, back.text], [undefined, "In my words."]);
});

test("a project learns every week until the owner turns it off", () => {
  const weekly = (old: Snapshot, on: boolean) =>
    withLesson(old, { type: "weekly", projectId: project.id, on });
  const on = weekly(weekly(data(lesson(proposed)), true), true);
  assert.deepEqual(on.lessons!.weekly, [project.id]);
  assert.deepEqual(weekly(on, false).lessons!.weekly, []);
});

test("a choice keeps the numbers of the rules that Ducky follows", () => {
  const states = { back: 1, early: 0, less: 0, never: 0, gone: 0 };
  const followed = [{ projectId: project.id, states }];
  const old = data(lesson(proposed));
  const next = { ...old, lessons: { ...old.lessons!, followed } };
  const { id } = lesson(proposed);
  for (const request of [
    { type: "weekly", projectId: project.id, on: true },
    { type: "decide", id, rule: first.id, answer: "accepted" },
    { type: "reopen", id },
    { type: "close", id },
  ] as const)
    assert.deepEqual(withLesson(next, request).lessons!.followed, followed);
});

test("the proposals can come back only when nobody writes the rules any more", () => {
  const applied = lesson({ kind: "applied", at, launch }, decided);
  const assignment: Assignment = {
    ...{ requestId: launch, projectId: project.id, lessons: applied.id },
    ...{ orchestrator: "paseo", provider: "codex", profile: "auto" },
    ...{ status: "started", agentId: "agent", createdAt: at },
  };
  const agent = (status: Agent["status"]): Agent => ({
    ...{ id: "agent", orchestrator: "paseo", provider: "codex", status },
    ...{ canStop: true, canOpen: false, title: "Rules", updatedAt: at },
  });
  const writer = (more: Partial<Snapshot>) =>
    writerOf(applied, data(applied, { assignments: [assignment], ...more }))!;
  const kind = (more: Partial<Snapshot>) => writer(more).kind;
  const hides = (more: Partial<Snapshot>) =>
    unwritten(applied, data(applied, { assignments: [assignment], ...more }));
  const running = { agents: [agent("running")] };
  assert.equal(kind(running), "works");
  assert.match(hides(running)!, /still writes/);
  // Without a workflow, only the server can find a merged pull request.
  const agents = [agent("idle")];
  assert.equal(kind({ agents }), "ended");
  assert.equal(hides({ agents }), undefined);
  const run = (state: ShownRun["state"], more?: Partial<ShownRun>) => ({
    workflows: {
      saved: [],
      runs: [
        {
          ...{ id: launch, projectId: project.id, title: "Rules", steps: [] },
          ...{ createdAt: at, state, ...more },
        } as unknown as ShownRun,
      ],
    },
  });
  const waits = { agents, ...run({ kind: "waiting", step: "code" }) };
  assert.equal(kind(waits), "works");
  assert.match(hides(waits)!, /still writes/);
  const over = (reason: string) =>
    ({ kind: "stopped", step: "code", at, reason }) as const;
  // Another lesson would hide the rules, also after the owner dismissed the workflow.
  for (const dismissed of [undefined, true] as const) {
    const left = { agents, ...run(over("Sample"), { dismissed }) };
    assert.equal(kind(left), "ended");
    assert.match(hides(left)!, /Show them again/);
  }
  // The owner stopped only the workflow.
  const busy = { ...running, ...run(over("Sample")) };
  assert.equal(kind(busy), "works");
  assert.match(hides(busy)!, /still writes/);
  const url = "https://github.com/example/tools/pull/9";
  const pr: PR = {
    ...{ number: 9, title: "Rules", url, branch: launchBranch(launch) },
    ...{ ci: "passed", review: "pending", isCrossRepository: false },
  };
  const opened = writer({ agents, prs: [pr] });
  assert.deepEqual([opened.pull, opened.kind], [pr, "written"]);
  assert.equal(hides({ ...running, prs: [pr] }), undefined);
  // The same branch name in a fork is of somebody else.
  const fork = { ...pr, isCrossRepository: true };
  assert.equal(writer({ agents, prs: [fork] }).pull, undefined);
  // Only its workflow remembers one that is not open any more.
  const pull = { number: 9, url };
  const after = (reason: string, more?: Partial<Snapshot>) => ({
    ...{ agents, ...run(over(reason), { pull }), ...more },
  });
  assert.equal(kind(after(pullMerged)), "written");
  assert.equal(kind(after("#9 was closed without a merge.")), "ended");
  assert.equal(hides(after("#9 was closed without a merge.")), undefined);
  // Nobody knows it while GitHub does not answer.
  assert.equal(kind(after("Sample", { errors: { github: "No" } })), "written");
});

test("Needs you shows a lesson of two projects once, in one group", () => {
  const other = { ...project, id: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a12" };
  const songs = { ...other, name: "Songs", sourceId: "p2", workspaceId: "s" };
  const waiting = {
    ...({ id: launch, team: "my-team", name: "My team", at } as const),
    projectIds: [project.id, songs.id],
  };
  const whole = data(lesson({ kind: "closed", at }, []), {
    projects: [project, songs],
    sources: [project, songs].map(({ name, repository, sourceId }) => ({
      ...{ id: sourceId, name, repository, workspaceCount: 1 },
      ...{ orchestrators: ["paseo"], workspaces: [] },
    })),
    lessons: { list: [], weekly: [], team: [waiting] },
  });
  const { count, groups } = needs(whole);
  assert.equal(count, 1);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].projects.map((p) => p.id),
    // By name.
    [songs.id, project.id],
  );
  const [item] = groups[0].items;
  assert.equal(item.entry.kind, "TeamLesson");
  assert.equal(item.entry.value.title, "A lesson for My team");
  assert.equal(item.reason, "Lesson to decide");
  assert.equal(
    detailOf(item.entry),
    "Several projects learned it from their reviews.",
  );
  // The page of a project has only those that it is behind.
  const shownIn = (id: string) => projectView(id, whole).lessons?.team;
  assert.deepEqual(shownIn(songs.id), [waiting]);
  assert.deepEqual(shownIn("5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a13"), []);
});
