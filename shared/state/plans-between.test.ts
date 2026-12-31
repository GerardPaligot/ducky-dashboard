import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ShownRoadmap,
  type ShownStep,
  type StepState,
} from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import {
  filesNote,
  losers,
  losersOf,
  planLines,
  sharedFiles,
} from "./plans-between.ts";
import { nameBetween, openWaits, planTitle, waitsBetween } from "./steps.ts";

const step = (key: string, more: Partial<ShownStep> = {}): ShownStep => ({
  ...{ key, taskId: key, botId: "bot", direction: "", reason: "Because." },
  ...{ after: [], title: "Task " + key, url: "", changes: [] },
  ...{ state: { kind: "waiting" }, launchId: "launch-" + key },
  ...more,
});

const at = (day: number) => `2026-03-${10 + day}T10:00:00.000Z`;

const plan = (
  id: string,
  kind: ShownRoadmap["state"]["kind"],
  more: Partial<ShownRoadmap> = {},
): ShownRoadmap => ({
  ...{ id, projectId: "project", createdAt: at(1), version: "one" },
  state: kind === "proposed" ? { kind } : { kind, at: at(1) },
  steps: [step(id + "-1")],
  ...more,
});

const view = (...roadmaps: ShownRoadmap[]) =>
  ({
    ...{ agents: [], tasks: [], prs: [], projects: [], errors: {} },
    roadmaps,
  }) as unknown as Snapshot;

const held: StepState = { kind: "held", reason: "It failed." };

test("The plan that needs the owner comes first, and a finished one last", () => {
  const data = view(
    plan("done", "done", { name: "Done" }),
    plan("refused", "refused", { name: "Refused" }),
    plan("stopped", "stopped", { name: "Stopped" }),
    plan("late", "running", { name: "Late", createdAt: at(5) }),
    plan("early", "running", { name: "Early" }),
    plan("asks", "running", {
      name: "Asks",
      createdAt: at(4),
      steps: [
        step("a", { state: held }),
        step("b", { state: { kind: "done" } }),
      ],
    }),
    plan("new", "proposed", { name: "New", createdAt: at(3) }),
    plan("elsewhere", "running", { projectId: "other" }),
  );
  const lines = planLines("project", data);
  assert.deepEqual(
    lines.map((l) => l.name),
    ["New", "Asks", "Early", "Late", "Stopped", "Refused", "Done"],
  );
  assert.deepEqual(
    lines.map((l) => l.needsYou),
    [true, true, false, false, false, false, false],
  );
  assert.deepEqual(
    lines.slice(0, 2).map((l) => l.progress),
    ["1 step", "1 of 2 done"],
  );
});

test("A version is in the line of its plan, before it", () => {
  const running = plan("one", "running", { name: "Speed" });
  const version = plan("two", "proposed", { name: "Speed", topic: "one" });
  const [line, ...others] = planLines("project", view(running, version));
  assert.equal(others.length, 0);
  assert.deepEqual(line.plans, [version, running]);
  assert.equal(line.topic, "one");
  assert.ok(line.needsYou);
  assert.equal(line.label, "New version to approve");
});

test("Two paths match when they are equal, or one is a folder above the other", () => {
  assert.deepEqual(sharedFiles(["src/a"], ["src/a/b.ts"]), ["src/a"]);
  assert.deepEqual(sharedFiles(["src/a/b.ts"], ["src/a/"]), ["src/a/b.ts"]);
  assert.deepEqual(sharedFiles(["src/a"], ["src/ab.ts", "src"]), ["src/a"]);
  assert.deepEqual(sharedFiles(["src/a"], ["src/ab.ts"]), []);
});

const wait = { plan: "one", step: "a", until: "merged" as const };

test("A wait names the task and its plan, also one without a name", () => {
  const speed = plan("one", "running", { name: "Speed", steps: [step("a")] });
  const said = (first: ShownRoadmap) => {
    const data = view(first);
    return [
      nameBetween(wait, "project", data),
      waitsBetween({ afterPlans: [wait] }, "project", data),
    ];
  };
  const [name, sentence] = said(speed);
  assert.equal(name, "“Task a” (Speed)");
  assert.match(sentence!, /“Task a” \(Speed\) is merged/);
  assert.equal(said({ ...speed, name: undefined })[0], "“Task a” (Plan)");
  assert.equal(waitsBetween({}, "project", view(speed)), undefined);
  assert.equal(planTitle(speed, view(speed)).title, "Speed · Plan at work");
  const old = { ...speed, name: undefined };
  assert.equal(planTitle(old, view(old)).title, "Plan at work");
});

test("Only a step that still waits loses something with the other plan", () => {
  const speed = plan("one", "running", {
    name: "Speed",
    steps: [step("a"), step("b", { state: { kind: "done" } })],
  });
  const search = plan("two", "running", {
    name: "Search",
    steps: [
      step("c", { afterPlans: [wait] }),
      step("d", { afterPlans: [{ ...wait, step: "b" }] }),
      step("e", { afterPlans: [wait], state: { kind: "working" } }),
    ],
  });
  const data = view(speed, search);
  const keys = (found: { step: ShownStep }[]) => found.map((f) => f.step.key);
  assert.deepEqual(keys(losers(speed, data)), ["c"]);
  assert.deepEqual(keys(losers(speed, data, "a")), ["c"]);
  assert.deepEqual(keys(losers(speed, data, "b")), []);
  assert.deepEqual(openWaits(search.steps[1], "project", data), []);
  const version = { ...speed, loses: [{ plan: "two", step: "c" }] };
  assert.deepEqual(keys(losersOf(version, data)), ["c"]);
  assert.deepEqual(losersOf(speed, data), []);
});

test("The note about the files is a guess, and says what was not compared", () => {
  const speed = plan("one", "running", {
    name: "Speed",
    steps: [
      step("a", { files: ["src/a.ts"] }),
      step("b", { files: ["src"], state: { kind: "working" } }),
    ],
  });
  const search = plan("two", "proposed", {
    name: "Search",
    filesUnread: true,
    steps: [
      step("c", {
        files: ["src"],
        changedBy: [
          { taskId: "b", title: "Task b" },
          { taskId: "z", title: "Alone" },
        ],
      }),
      step("d"),
    ],
  });
  const steps = ["Task c"];
  assert.deepEqual(filesNote(search, view(speed, search)), {
    shared: [
      { title: "Task b", plan: "Speed", steps },
      { title: "Alone", plan: undefined, steps },
      { title: "Task a", plan: "Speed", steps },
    ],
    notCompared: ["Task d"],
    unread: true,
  });
});

test("A wait for code is over with its commit, but not for code that the owner gives up", () => {
  const code = { ...wait, until: "code" as const };
  const search = plan("two", "running", {
    steps: [step("c", { afterPlans: [code] })],
  });
  const seen = (state: ShownStep["state"], commit?: string) => {
    const first = step("a", { state });
    const speed = plan("one", "running", { steps: [first] });
    const data = {
      ...view(speed, search),
      workflows: { runs: [{ id: first.launchId, local: { commit } }] },
    } as unknown as Snapshot;
    return [
      openWaits(search.steps[0], "project", data).length,
      losers(speed, data).length,
      losers(speed, data, "a").length,
    ];
  };
  const reason = "It failed.";
  assert.deepEqual(seen({ kind: "review" }), [1, 1, 1]);
  assert.deepEqual(seen({ kind: "review" }, "abc"), [0, 0, 1]);
  assert.deepEqual(seen({ kind: "held", reason }, "abc"), [0, 1, 1]);
});
