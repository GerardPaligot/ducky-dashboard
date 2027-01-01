import "../testing/setup.ts";
import { useWorkbench } from "./harness.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { folderRepository, workId } from "../services/none/index.ts";
import { launchPrompt } from "./launch.ts";
import { withoutSkill } from "./launch-methods.ts";
import { asBefore } from "./project-first.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { kinds, kindFor } from "./schema/kinds.ts";
import { canPost, type ProfileId } from "./schema/profiles.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Bot } from "./schema/bots.ts";
import { withServices } from "./services.ts";
import { withoutList } from "./tasks.ts";
import { firstWorkflow } from "./workflows-bots.ts";
import { stepsAfter } from "./workflows-steps.ts";

// What the agents of a project without a code service read.

useWorkbench();

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const root = "/Users/me/app";
const project = withServices({
  ...{ id: uuid(1), name: "app", sourceId: root, workspaceId: root },
  ...{ workspaceName: "main", tasks: withoutList(root) },
  repository: folderRepository(root),
});
const id = workId(uuid(2));
const data = {
  ...{ agents: [], errors: {}, prs: [], projects: [project] },
  tasks: [{ id, title: "Count the words", text: "On one page.", url: "" }],
} as unknown as Snapshot;
const asks = (profile: ProfileId): LaunchRequest => ({
  ...{ requestId: uuid(9), orchestrator: "orca", projectId: project.id },
  ...{ taskId: id, profile, provider: "codex", instructions: "" },
  bot: { id: uuid(3), instructions: "Be brief." },
});

// A prompt can say that there is no pull request, and what stands for it.
const checks = (prompt: string, name: string) => {
  assert.doesNotMatch(prompt, /GitHub|\bgh\b|folder:|work:0/i, name);
  assert.match(prompt, /never push|do not push|fetch nothing/i, name);
  assert.match(prompt, /> Count the words|Read what Ducky knows/, name);
};

test("Every use of a bot has a prompt for work that stays on this Mac", () => {
  for (const { task } of kinds)
    for (const use of task) checks(launchPrompt(asks(use), data), use);
});

test("A builder with a design leaves out what its skill does for a pull request", () => {
  for (const use of ["auto", "perf-improver"] as const) {
    const prompt = launchPrompt(
      { ...asks(use), design: { kind: "follow" } },
      data,
    );
    checks(prompt, use);
    assert.match(prompt, /^\$workbench:build Build the approved design/, use);
    assert.match(prompt, /Leave out those for a pull request/, use);
    assert.doesNotMatch(prompt, /open the pull request/, use);
    // As a start from before the skill has it.
    assert.doesNotMatch(
      withoutSkill(asBefore(prompt)),
      /^\$|the skill|Leave out those/,
      use,
    );
  }
});

test("Every reviewer has a prompt for work that stays on this Mac", () => {
  const reviews = kinds.flatMap(({ pull }) => [...pull]).filter(canPost);
  const bot = (n: number, use: ProfileId): Bot => ({
    ...{ id: uuid(n), sourceId: root, name: "Bot " + n, picture: "cat" },
    settings: { orchestrator: "orca", account: "a", provider: "claude" },
    ...{ kind: kindFor(use), instructions: "", comments: false },
  });
  const [lead, fixer] = [bot(5, "final-checker"), bot(6, "auto")];
  for (const use of reviews)
    for (const fix of ["author", fixer.id]) {
      const reviewer = bot(4, use);
      const next = stepsAfter(asks("auto"), {
        workflow: {
          ...firstWorkflow(root),
          ...{ on: true, review: [reviewer.id], fix, final: lead.id },
        },
        ...{ bots: [reviewer, lead, fixer], project, tasks: data.tasks },
        ...{ base: "main", comments: undefined },
        ids: {
          ...{ commit: uuid(20), open: uuid(21), fix: uuid(22) },
          ...{ review: { [reviewer.id]: uuid(23) }, conflicts: [], final: {} },
        },
      })!;
      const { final, fix: fixes, local, review = [], open } = next;
      assert.deepEqual(
        [local?.stays, open, review.length],
        [true, undefined, 1],
        use,
      );
      const prompts = [
        ...[local, ...review, fixes, final?.check, final?.author],
        final?.findings,
      ].flatMap((step) => (step ? [step.prompt] : []));
      assert.ok(prompts.length > 3, use);
      for (const prompt of prompts) {
        assert.doesNotMatch(prompt, /GitHub|\bgh\b|folder:|work:0/i, use);
        assert.doesNotMatch(prompt, /on a pull request|the PR\b/, use);
      }
      assert.match(review[0].prompt, /> Count the words/, use);
    }
});

test("Whoever writes on a pull request leaves out what the owner wrote in Ducky", () => {
  const url = "https://github.com/example/app/pull/7";
  const pr = {
    ...{ number: 7, url, branch: "fix", headRefOid: "a".repeat(40) },
    conflicts: true,
  };
  const there = {
    ...data,
    projects: [{ ...project, repository: "example/app" }],
    prs: [pr],
    findings: [{ url, open: [5], requestId: uuid(8) }],
  } as unknown as Snapshot;
  const says = (profile: ProfileId, taskId: string) =>
    launchPrompt(
      {
        ...{ ...asks(profile), taskId, prNumber: 7, revision: pr.headRefOid },
        comments: { account: "sample-owner", audience: "public" },
      },
      there,
    );
  for (const use of [
    ...(["reviewer", "review-fixer", "findings-fixer"] as const),
    "final-fixer" as const,
  ]) {
    const text = "or the task that the owner wrote, such as its ID";
    assert.ok(says(use, id).includes(text), use);
    assert.ok(!says(use, "example/app#1").includes(text), use);
  }
});
