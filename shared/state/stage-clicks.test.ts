import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../schema/agents.ts";
import { type ShownClick, type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { withServices } from "../services.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { busyTasks, key, prEntry, splitQueue, taskNote } from "./work.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { onLaunch, pullOf } = await import("../../browser/lib/clicking.ts");
const { kinds } = await import("../../browser/lib/click-kinds.ts");
const { wordsFor } = await import("../../browser/lib/click-words.ts");
const { launchedOf, launchNotice, runNotice } =
  await import("../../browser/lib/launch.ts");

const id = "00000000-0000-4000-8000-000000000001";
const at = "2026-01-02T12:00:00.000Z";
const url = "https://github.com/example/tools/pull/7";

const project = withServices({
  ...{ id, name: "Tools", repository: "example/tools", sourceId: "/tools" },
  ...{ workspaceId: "main", workspaceName: "Main" },
  tasks: { tracker: "asana" as const, kind: "project" as const, id: "345" },
});
const nothing = { tasks: [], unchecked: 0 };
const run: ShownRun = {
  ...{ id, projectId: id, taskId: "42", title: "Task 42", createdAt: at },
  ...{ steps: [{ id: "code", requestId: id }], pull: { number: 7, url } },
  state: { kind: "stopped", at, step: "code", reason: "Its agent failed." },
};
const page: Snapshot = {
  ...{ agents: [], errors: {}, prs: [], projects: [project] },
  tasks: [
    {
      ...{ id: "42", title: "Task 42", url: "" },
      relations: { blockedBy: nothing, blocking: nothing },
    },
  ],
};
const stopped: Snapshot = { ...page, workflows: { saved: [], runs: [run] } };

const click = (...on: string[]): ShownClick => ({
  ...{ id: "click", on, label: "Resuming…", tone: "running" },
});

const wordsOf = (view: Snapshot) => {
  const from = { view, overview: view, project, pulls: view.prs };
  const about = subjectOf(
    { task: view.tasks[0] },
    { ...from, busy: busyTasks(view) },
  );
  return stageOf(about);
};

test("the card of a task has the words of the click, and the real ones after it", () => {
  const before = wordsOf(stopped).words.label;
  for (const on of ["Workflow:" + id, "Task:42"]) {
    const { words } = wordsOf({ ...stopped, clicks: [click(on)] });
    assert.deepEqual([words.label, words.tone], ["Resuming…", "running"]);
  }
  // One of another work changes nothing here.
  const other = wordsOf({ ...stopped, clicks: [click("Task:43")] });
  assert.equal(other.words.label, before);
});

test("the row of a task has the same words as its card", () => {
  const note = (view: Snapshot) =>
    taskNote(view.tasks[0], view, busyTasks(view));
  const clicked = { ...stopped, clicks: [click("Workflow:" + id, "Task:42")] };
  assert.equal(note(clicked)?.text, "Resuming…");
  assert.notEqual(note(stopped)?.text, "Resuming…");
});

test("a task whose start was clicked is not free to start", () => {
  // Its last agent ended, so another one can start.
  const agent: Agent = {
    ...{ orchestrator: "paseo", canStop: true, canOpen: false, id: "writer" },
    ...{ title: "Writer", provider: "codex", updatedAt: at, taskId: "42" },
    status: "idle",
  };
  const ended = { ...page, agents: [agent] };
  assert.equal(wordsOf(ended).free, true);
  assert.equal(wordsOf({ ...ended, clicks: [click("Task:42")] }).free, false);
});

test("a work with a click leaves what needs the owner, and returns without it", () => {
  const keys = (view: Snapshot, part: "needs" | "clicked" = "needs") =>
    splitQueue(view)[part].map((i) => i.entry.kind);
  const clicked = { ...stopped, clicks: [click("Workflow:" + id, "Task:42")] };
  assert.equal(keys(stopped).length, 1);
  assert.deepEqual(keys(clicked), []);
  assert.deepEqual(keys(clicked, "clicked"), keys(stopped));
});

test("a start on a pull request names the one of its own repository", () => {
  const pull = (repository: string) => ({
    ...{ number: 7, title: repository, review: "pending", draft: false },
    url: `https://github.com/${repository}/pull/7`,
  });
  const view = {
    ...page,
    prs: [pull("example/other"), pull("example/tools")],
  } as unknown as Snapshot;
  const at = [{ prNumber: 7 }, "example/tools", view] as const;
  assert.equal(pullOf(...at)?.title, "example/tools");
  assert.deepEqual(onLaunch(...at), [key(prEntry(pullOf(...at)!))]);
  assert.equal(pullOf({ prNumber: 7 }, "example/third", view), undefined);
});

test("A start that opened a terminal is over, and says where to look", () => {
  const request = { requestId: id } as any;
  const answer = (terminal?: true) => ({
    assignment: { status: "uncertain", orchestrator: "orca", terminal },
  });
  const { doubt, happened } = kinds.launch;
  assert.match(doubt!(answer(), request)!, /^Launch uncertain/);
  assert.equal(doubt!(answer(true), request), undefined);
  const said = launchNotice(launchedOf(answer(true)), "Design started");
  assert.match(said, /^Orca opened a terminal/);
  assert.equal(runNotice({ terminal: true }, "orca"), said);
  assert.equal(runNotice({}, "orca"), "Run started");
  const after = (terminal?: true) => ({
    ...page,
    assignments: [
      { requestId: id, status: "uncertain", terminal },
    ] as Snapshot["assignments"],
  });
  assert.equal(happened!(after(), request), false);
  assert.equal(happened!(after(true), request), true);
});

const launched = (status: string, terminal?: true) => ({
  assignment: { status, orchestrator: "paseo", terminal },
});

const version = "a".repeat(64);
const message = "00000000-0000-4000-8000-000000000003";
const toDesigner = { id, requestId: message, version };
const change = { ...toDesigner, type: "change" as const, text: "Shorter." };
const send = { ...toDesigner, type: "send" as const, message: "Read it." };

test("A start or a message from a plan or a design is confirmed only by its tool", () => {
  const { doubt: ofPlan } = kinds.plan;
  const { doubt: ofDesign } = kinds.design;
  const doubts = {
    plan: (body: unknown) => ofPlan!(body, { type: "start", id }),
    approve: (body: unknown) =>
      ofDesign!(body, { type: "approve", id, version }),
    skip: (body: unknown) => ofDesign!(body, { type: "skip", id }),
    change: (body: unknown) => ofDesign!(body, change),
    send: (body: unknown) => ofDesign!(body, send),
  };
  for (const [name, doubt] of Object.entries(doubts)) {
    assert.match(doubt(launched("uncertain"))!, /^Launch uncertain/, name);
    assert.equal(doubt(launched("started")), undefined, name);
    assert.equal(doubt(launched("uncertain", true)), undefined, name);
    // A new version of a design whose builder works already starts nothing.
    assert.equal(doubt({ ok: true }), undefined, name);
  }
});

test("A later state proves that a plan started, also when its designer is first", () => {
  const designer = "00000000-0000-4000-8000-000000000002";
  const happened = (requestId: string, status: string, designs: unknown[]) =>
    kinds.plan.happened!(
      {
        ...page,
        assignments: [{ requestId, status }] as Snapshot["assignments"],
        designs: designs as Snapshot["designs"],
      },
      { type: "start", id },
    );
  const design = { id: designer, builder: { requestId: id } };
  assert.equal(happened(id, "started", []), true);
  assert.equal(happened(id, "uncertain", []), false);
  assert.equal(happened(designer, "started", [design]), true);
  assert.equal(happened(designer, "uncertain", [design]), false);
  assert.equal(happened(designer, "started", []), false);
});

test("A later state proves that the designer got a message", () => {
  const happened = (requestId: string, status: string) =>
    [change, send].map((request) =>
      kinds.design.happened!(
        {
          ...page,
          assignments: [{ requestId, status }] as Snapshot["assignments"],
        },
        request,
      ),
    );
  assert.deepEqual(happened(message, "started"), [true, true]);
  assert.deepEqual(happened(message, "uncertain"), [false, false]);
  // The designer itself started long before.
  assert.deepEqual(happened(id, "started"), [false, false]);
});

test("A start whose answer can hide a doubt never says that it started", () => {
  const { done } = wordsFor("talk", {} as any);
  assert.equal(done, "The conversation starts");
  for (const words of [
    wordsFor("lesson", { type: "learn", projectId: id }),
    wordsFor("garden", { type: "look", projectId: id }),
  ])
    assert.equal(words.done, "The agent starts");
});

test("A message that only waits in Ducky never says that it was sent", () => {
  const queued = [
    ...(["answer", "reply", "improve", "resend"] as const).map((type) =>
      wordsFor("workflow", { type } as any),
    ),
    wordsFor("result", { type: "send" } as any),
    wordsFor("goal", {} as any),
  ];
  for (const { done } of queued) assert.equal(done, "Goes out soon");
});
