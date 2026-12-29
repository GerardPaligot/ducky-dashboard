import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { agentsOff, withServices } from "../../shared/services.ts";
import { stepState } from "../../shared/workflows-words.ts";
import { project, run, task, workflow } from "../demo/data/alone.ts";
import { usesCode } from "./services.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { busyTasks, projectFor, projectProblem, withWorkflow } from "./work.ts";

// The work of a project without a code service, which stays on this Mac.

const everything = (more: Partial<Snapshot> = {}): Snapshot => ({
  ...{ agents: [], issues: [], prs: [], tasks: [task], projects: [project] },
  // Nobody waits for the pull requests of other projects.
  errors: { prs: "GitHub did not answer." },
  workflows: { saved: [workflow], runs: [] },
  ...more,
});

function shown(run?: ShownRun, saved = workflow) {
  const view = everything({
    workflows: { saved: [saved], runs: run ? [run] : [] },
  });
  const from = { view, overview: view, project, pulls: [] };
  return stageOf(subjectOf({ task }, { ...from, busy: busyTasks(view) }));
}

const path = ({ path }: ReturnType<typeof shown>) =>
  path?.map((p) => `${p.id} ${p.state}`);

const act = (request: WorkflowRequest) =>
  withWorkflow({ saved: [], runs: [run] }, request).runs[0];

test("the path of the work ends on this Mac, without a pull request", () => {
  const before = shown();
  assert.equal(before.now.kind, "start");
  assert.ok(!before.lines.some((l) => l.id === "pulls"));
  const later = (parts: string[]) => parts.map((p) => p + " later");
  assert.deepEqual(path(shown(undefined, { ...workflow, on: false })), [
    ...later(["code", "ended"]),
  ]);
  const finished = shown(run);
  assert.equal(finished.words.label, "Finished on this Mac");
  assert.equal(path(finished)!.at(-1), "ended you");
  assert.ok(!path(finished)!.some((p) => /pull|merged/.test(p)));
});

test("the work is done at once when the owner says it, and needs nobody", () => {
  const done = act({ type: "done", id: run.id });
  assert.equal(done.local!.done!.by, "you");
  assert.equal(done.dismissed, true);
  const stage = shown(done);
  assert.ok(path(stage)!.every((p) => p.endsWith(" done")));
  assert.equal(stage.now.kind, "run");
  assert.deepEqual(stage.others, []);
  // Its steps stay done.
  const steps = (r: typeof run) => r.steps.map((s) => stepState(r, s.id));
  assert.deepEqual(steps(done), steps(run));
  // A click for another one changes nothing.
  const other = crypto.randomUUID();
  assert.equal(act({ type: "done", id: other }).local!.done, undefined);
});

test("a page without a code service in any project shows no pull requests", () => {
  const onGitHub = withServices({
    ...{ ...project, id: "two", repository: "example/two" },
  });
  assert.equal(usesCode(everything()), false);
  assert.equal(usesCode(everything({ projects: [project, onGitHub] })), true);
  // Before the first project, nothing says that it will have none.
  assert.equal(usesCode(everything({ projects: [] })), true);
});

test("a project without an agent tool says why nothing starts", () => {
  const { agents: _, ...services } = project.services;
  const idle = { ...project, services: { ...services, agents: { tools: [] } } };
  assert.equal(projectProblem(project, everything()), undefined);
  assert.equal(
    projectProblem(project, everything({ projects: [idle] })),
    agentsOff,
  );
});

test("the text of the owner belongs to its project", () => {
  const entry = { kind: "Task", value: task } as const;
  assert.equal(projectFor(entry, everything())?.id, project.id);
});
