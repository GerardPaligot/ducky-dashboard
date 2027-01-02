import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isOpen } from "../designs.ts";
import { forOverview, withPaths } from "../history.ts";
import { needsAnswer as needsShape } from "../schema/state.ts";
import { taskAnswer as taskShape } from "../schema/state.ts";
import { workAnswer as workShape } from "../schema/state.ts";
import { type WorkItem } from "../schema/state.ts";
import { type LocalReport } from "../schema/reports.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import { type Refusal, isRefusal } from "./answers.ts";
import { needsAnswer, taskAnswer, workAnswer } from "./answers.ts";
import { approverOf, designSteps, stepWords } from "./design-steps.ts";
import { detailOf } from "./details.ts";
import { needs, waitsSince } from "./needs.ts";
import { newestIn, pageOf, pullsIn, withHistory } from "./page.ts";
import { stageOf } from "./stage.ts";
import { needsOf } from "./stage-now.ts";
import { partTitles } from "./stage-path.ts";
import { stepLabel } from "./run-step.ts";
import { aboutWork } from "./step-row.ts";
import { waitOf } from "./step-time.ts";
import { subjectOf } from "./stage-subject.ts";
import { busyTasks, key, queue, type Entry, type QueueItem } from "./work.ts";
import { historyOfTask, savedOf, world } from "./world.fixture.ts";

const { view, whole } = world();
const small = (data: Snapshot) => withPaths(forOverview(data));
const saved = savedOf({ view, whole }, small);
const projects = whole.projects!;

function got<T extends object>(answer: T | Refusal) {
  assert.ok(!isRefusal(answer), JSON.stringify(answer));
  return answer as T;
}

// As the page does it: the paths, the newest state, the history, then the view.
const overview = newestIn(
  small(whole),
  (l) => l,
  (l) => l,
);
const page = (id: string, taskId?: string) => {
  const found = taskId ? historyOfTask(whole, taskId) : undefined;
  const data = withHistory(overview, found);
  return { data, view: pageOf(data, withHistory(view(id), found), id) };
};

// Every reason of the queue that the world has an example of. A new kind needs its line.
const reasons: Record<Entry["kind"], string[]> = {
  Agent: ["Needs an answer", "Needs you", "Not pushed", "To read"].concat(
    "Waits for a permission",
  ),
  PR: [
    ...["CI failed", "Has conflicts", "Changes requested", "Ready to merge"],
    ...["Review requested", "Findings not handled", "No activity for 12 days"],
  ],
  Task: ["Conflicts remain", "Findings not handled", "Confirm its text"],
  Plan: ["Plan · Not started", "Plan · Unconfirmed", "Plan · Your choice"],
  Workflow: [
    ...["Finished on this Mac", "Needs you", "Ready for you"],
    ...["Ready to merge", "To try yourself", "Waits for you"],
    "Workflow stopped",
  ],
  Design: ["Design to review", "Needs you"],
  Result: ["Do a smaller version", "Needs your answer", "Result ready"],
  Roadmap: ["Plan to approve", "Plan · Needs you"],
  Split: ["Split to approve", "Needs you"],
  End: ["Mark as done failed", "Ducky does not know if Mark as done worked"],
  Lesson: ["Rules to decide"],
  Compass: [
    ...["Principles to decide", "Principles to finish", "Principles stopped"],
  ],
  Garden: ["2 cleanups to decide"],
  Own: ["Asks you"],
  Refused: ["Refused commands"],
  Branch: ["Broken", "Not tested"],
  Tool: ["Tool missing", "Plugin missing"],
  Computer: ["Computer away"],
  TeamLesson: ["Lesson to decide"],
};

const row = (item: QueueItem) => [
  ...[key(item.entry), item.entry.kind, item.entry.value.title, item.reason],
  ...[item.tone, detailOf(item.entry) || undefined],
  waitsSince(item, overview) || undefined,
];

const rowOf = (item: ReturnType<typeof needsShape.parse>["items"][number]) => [
  ...[item.key, item.kind, item.title, item.reason, item.tone, item.detail],
  item.since,
];

test("The service says the needs of the panel, in its order, with each kind", () => {
  const answer = needsShape.parse(got(needsAnswer(saved)));
  const { count, groups, outside, waiting } = needs(overview);
  const shown = [...groups.flatMap((g) => g.items), ...waiting];
  assert.deepEqual(answer.items.map(rowOf), shown.map(row));
  assert.deepEqual(answer.outside.map(rowOf), outside.map(row));
  assert.equal(answer.count, count);
  assert.equal(answer.items.length, count);

  const all = [...answer.items, ...answer.outside];
  for (const [kind, expected] of Object.entries(reasons)) {
    const found = all.filter((i) => i.kind === kind).map((i) => i.reason);
    for (const reason of expected)
      assert.ok(
        found.some((f) => f.split(" · ").includes(reason) || f === reason),
        `${kind}: ${reason} is not in ${found}`,
      );
  }
});

// Where the owner acts on each kind: its task, and its address on the web.
const places: {
  [K in Entry["kind"]]: (value: Extract<Entry, { kind: K }>["value"]) => {
    taskId?: string;
    url?: string;
  };
} = {
  Agent: ({ taskId }) => ({ taskId }),
  PR: ({ taskId, url }) => ({ taskId, url }),
  Task: ({ id, url }) => ({ taskId: id, url }),
  Plan: ({ request }) => ({ taskId: request.taskId }),
  Workflow: ({ pull, taskId }) => ({ taskId, url: pull?.url }),
  Design: ({ taskId }) => ({ taskId }),
  Result: ({ taskId }) => ({ taskId }),
  Split: ({ taskId }) => ({ taskId }),
  End: ({ taskId, url }) => ({ taskId, url }),
  Roadmap: () => ({}),
  Lesson: () => ({}),
  Compass: () => ({}),
  Garden: () => ({}),
  Own: () => ({}),
  Refused: ({ taskId }) => ({ taskId }),
  Branch: () => ({}),
  Tool: () => ({}),
  Computer: () => ({}),
  TeamLesson: () => ({}),
};

test("A need names its task and its address", () => {
  const { items, outside } = needsShape.parse(got(needsAnswer(saved)));
  const all = [...items, ...outside];
  const { groups, outside: apart, waiting } = needs(overview);
  const entries = [...groups.flatMap((g) => g.items), ...waiting, ...apart];
  const withTask = new Set<string>();
  const withUrl = new Set<string>();
  for (const [i, { entry }] of entries.entries()) {
    const placeOf = places[entry.kind] as (value: unknown) => {
      taskId?: string;
      url?: string;
    };
    const { taskId, url } = placeOf(entry.value);
    assert.deepEqual([all[i].taskId, all[i].url], [taskId, url], all[i].key);
    if (taskId) withTask.add(entry.kind);
    if (url) withUrl.add(entry.kind);
  }
  assert.deepEqual([...withTask].sort(), [
    "Agent",
    "Design",
    "End",
    "PR",
    "Plan",
    "Refused",
    "Result",
    "Split",
    "Task",
    "Workflow",
  ]);
  assert.deepEqual([...withUrl].sort(), ["End", "PR", "Task", "Workflow"]);
});

test("The service says the needs of the page of a project", () => {
  for (const { id } of projects) {
    const { data, view } = page(id);
    const answer = needsShape.parse(got(needsAnswer(saved, id)));
    assert.deepEqual(answer.items.map(rowOf), queue(view, data).map(row), id);
    assert.equal(answer.count, answer.items.length);
  }
});

const subjectIn = (task: Task, id: string, whose = page(id)) =>
  subjectOf(
    { task },
    {
      ...{ view: whose.view, overview: whose.data },
      project: projects.find((p) => p.id === id),
      busy: busyTasks(whose.data, whose.view),
      pulls: [
        ...whose.view.prs,
        ...whose.data.prs.filter(
          (p) => !whose.view.prs.some((x) => x.url === p.url),
        ),
      ],
    },
  );

function expected(subject: ReturnType<typeof subjectIn>) {
  const { needed, path, words } = stageOf(subject);
  const at = path?.findIndex((p) => ["now", "you"].includes(p.state)) ?? -1;
  const next = path?.slice(at + 1).find((p) => p.state === "later");
  const { run, task, taskId } = subject;
  const pulls = pullsIn(subject.view, subject.overview);
  const about = aboutWork({ taskId, workId: run?.id }, subject.overview, pulls);
  const wait = waitOf(about, subject.overview);
  return {
    waits: wait && [wait.since, wait.you],
    plan: about.step && [
      ...[about.step.plan.id, about.step.number],
      about.step.plan.steps.length,
    ],
    parentId: task?.parentId,
    pulls: subject.prs.map((p) => [p.number, p.url]),
    needed,
    words: [words.label, words.text, words.tone, words.since],
    path: path?.map(({ id, state }) => [id, partTitles[id], state]),
    next: next && partTitles[next.id],
  };
}

const said = ({ needsYou, next, path, state, ...rest }: WorkItem) => ({
  waits: rest.waits && [rest.waits.since, rest.waits.you],
  plan: rest.plan && [rest.plan.id, rest.plan.step, rest.plan.of],
  parentId: rest.parentId,
  pulls: rest.pulls.map((p) => [p.number, p.url]),
  needed: needsYou,
  words: [state.label, state.detail ?? "", state.tone, state.since],
  path: path?.map((p) => [p.id, p.name, p.state]),
  next: next?.name,
});

const shown = (value: ReturnType<typeof expected>) => ({
  ...value,
  words: value.words.map((w, i) => (i === 1 ? (w ?? "") : w || undefined)),
});

test("The service says where each task is, as its row on the page", () => {
  const answer = workShape.parse(got(workAnswer(saved)));
  assert.deepEqual(
    answer.projects.map((p) => p.id),
    projects.map((p) => p.id),
  );
  for (const { id, listed, tasks } of answer.projects) {
    assert.equal(listed, true);
    const whose = page(id);
    const open = whose.view.tasks.filter((t) => !t.linkedOnly && !t.completed);
    assert.deepEqual(
      tasks.map((t) => t.id),
      open.map((t) => t.id),
    );
    for (const [i, task] of open.entries())
      assert.deepEqual(
        said(tasks[i]),
        shown(expected(subjectIn(task, id, whose))),
        task.id,
      );
  }
  // Without an example, nothing above compares it.
  const all = answer.projects.flatMap((p) => p.tasks);
  assert.ok(all.some((t) => t.waits?.you) && all.some((t) => t.plan));
  assert.ok(all.some((t) => t.parentId) && all.some((t) => t.pulls.length));
});

test("The service says of one task what its panel says", async () => {
  const list = got(workAnswer(saved)).projects;
  let count = 0;
  let closed = 0;
  for (const { id, tasks } of list)
    for (const task of tasks) {
      const answer = taskShape.parse(got(await taskAnswer(saved, task.id, id)));
      const whose = page(id, task.id);
      const own = whose.view.tasks.find((t) => t.id === task.id)!;
      const subject = subjectIn(own, id, whose);
      assert.deepEqual(said(answer), shown(expected(subject)), task.id);
      assert.deepEqual(
        answer.needs.map((n) => [n.key, n.reason, n.tone]),
        needsOf(subject).map((n) => [n.id, n.reason, n.tone]),
        task.id,
      );
      assert.deepEqual(
        answer.agents.map((a) => a.id),
        subject.agents.map((a) => a.id),
      );
      const { bots } = whose.data;
      const botOf = (id?: string) => bots?.find((b) => b.id === id)?.name;
      const { design, run } = subject;
      const drawn = design && isOpen(design) ? designSteps(design) : undefined;
      assert.deepEqual(
        answer.steps.map((s) => [s.state, s.bot]),
        [
          ...(design && drawn
            ? [
                [stepWords[drawn.write], botOf(design.designer.botId)],
                [
                  stepWords[drawn.approve],
                  approverOf(design, whose.data).chief?.name,
                ],
              ]
            : []),
          ...(run?.steps ?? []).map((s) => [
            stepLabel(run!, s, whose.data),
            botOf(s.by === "author" ? run!.botId : s.by),
          ]),
        ],
        task.id,
      );
      closed += design && !drawn ? 1 : 0;
      count++;
    }
  assert.ok(closed, "no task with a design that is over");
  assert.ok(count > 50, `${count} tasks`);
});

test("A question of a final check has what Ducky recommends, in the needs and on its task", async () => {
  const asked = got(needsAnswer(saved)).items.filter((i) => i.recommend);
  assert.ok(asked.some((i) => i.recommend?.do === "send"));
  for (const { detail, projects, recommend, taskId } of asked) {
    assert.ok(detail);
    const task = got(await taskAnswer(saved, taskId!, projects[0].id));
    assert.deepEqual(
      task.needs.flatMap((n) => n.recommend ?? []),
      [recommend],
    );
  }
});

test("The report of a task is the last one of its workflow, without what is private", async () => {
  const run = whole.workflows!.runs.find((r) =>
    got(workAnswer(saved)).projects.some((p) =>
      p.tasks.some((t) => t.workflowId === r.id),
    ),
  )!;
  const report = (day: number): LocalReport => ({
    ...{ id: crypto.randomUUID(), runId: run.id, profile: "tester" },
    ...{ at: `2026-01-0${day}T10:00:00.000Z`, commit: "a".repeat(40) },
    state: "checked",
    checked: [{ what: "Day " + day, how: "By hand.", result: "Good." }],
  });
  const list = [report(2), report(3), report(1)];
  const reports = (id: string) => (id === run.id ? list : []);
  const { projectId, taskId } = run;
  const answer = taskShape.parse(
    got(await taskAnswer({ ...saved, reports }, taskId!, projectId)),
  );
  assert.equal(answer.report?.id, list[1].id);
  assert.equal(answer.report?.content.checked?.[0].what, "Day 3");
});

test("The work of a plan says its name, which is Plan without one", () => {
  const roadmap = whole.roadmaps!.find((r) =>
    got(workAnswer(saved)).projects.some((p) =>
      p.tasks.some((t) => t.plan?.id === r.id),
    ),
  )!;
  const namesOf = (name?: string) => {
    const roadmaps = whole.roadmaps!.map((r) =>
      r.id === roadmap.id ? { ...r, name } : r,
    );
    const next = { ...whole, roadmaps };
    const items = workShape
      .parse(got(workAnswer(savedOf({ view, whole: next }, small))))
      .projects.flatMap((p) => p.tasks);
    return new Set(
      items.flatMap((t) => (t.plan?.id === roadmap.id ? [t.plan.name] : [])),
    );
  };
  assert.deepEqual([...namesOf("Speed")], ["Speed"]);
  assert.deepEqual([...namesOf()], ["Plan"]);
});
