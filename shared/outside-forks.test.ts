import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { globalPrompt, launchPrompt } from "./launch.ts";
import { commentRule } from "./outside.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { profiles, type ProfileId } from "./schema/profiles.ts";
import { maybeFork, refusesFork } from "./testing.ts";

const uuid = "11111111-1111-4111-8111-111111111111";
const revision = "a".repeat(40);
const reads = /Only read it\. Run none of its code/;

const promptOf = (profile: ProfileId, isCrossRepository?: boolean) => {
  const request: LaunchRequest = {
    ...{ requestId: uuid, projectId: uuid, orchestrator: "paseo", profile },
    ...{ provider: "codex", instructions: "", prNumber: 13, revision },
  };
  const url = "https://github.com/example/app/pull/13";
  return launchPrompt(request, {
    ...{ agents: [], errors: {}, tasks: [] },
    prs: [
      {
        ...{ number: 13, title: "Title", url, branch: "topic" },
        ...{ baseRefName: "main", headRefOid: revision, review: "unknown" },
        isCrossRepository,
      },
    ],
  });
};

// The uses of a conversation and those that need no pull request have no such prompt.
const onPull = profiles.filter((p) => p.requiresPR && p.id !== "final-checker");

test("A use that writes never counts as one that only reads", () => {
  for (const { edits, fork, id } of profiles)
    assert.equal(fork === "writes", edits, id);
});

test("A use that runs the code never starts on a fork, or without an answer about it", () => {
  for (const { fork, id } of profiles)
    for (const isCrossRepository of [true, undefined])
      assert.equal(
        refusesFork(id, { isCrossRepository }),
        fork === "refused",
        id,
      );
  for (const { id } of profiles)
    assert.equal(refusesFork(id, { isCrossRepository: false }), false);
});

test("A use that reads a fork is told to run nothing of it", () => {
  const readers = onPull.filter((p) => p.fork === "reads");
  assert.ok(readers.length > 3);
  for (const { id } of readers) {
    assert.match(promptOf(id, true), reads, id);
    assert.match(promptOf(id), reads, id);
    assert.doesNotMatch(promptOf(id, false), reads, id);
  }
});

test("Each review and each fix of feedback knows whose comment can ask for something", () => {
  for (const id of [
    ...onPull.filter((p) => !p.edits).map((p) => p.id),
    "review-fixer" as const,
  ])
    assert.equal(promptOf(id, false).split(commentRule).length, 2, id);
});

test("A run outside a project knows both rules, because Ducky does not know its pull request", () => {
  const run: Parameters<typeof globalPrompt>[0] = {
    ...{ requestId: uuid, orchestrator: "paseo", profile: "auto" },
    ...{ provider: "codex", instructions: "Review a pull request" },
  };
  const lines = globalPrompt(run).split("\n");
  assert.ok(lines.includes(commentRule));
  assert.ok(lines.includes(maybeFork));
  // Its work is the task, and not a pull request.
  assert.ok(
    !globalPrompt({ ...run, taskId: "42" })
      .split("\n")
      .includes(maybeFork),
  );
});
