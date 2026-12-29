import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { kindRules } from "./finding-kinds.ts";
import { launchPrompt } from "./launch.ts";
import {
  instructionLimit,
  promptLimit,
  type LaunchRequest,
} from "./schema/launch.ts";
import { profileOf } from "./schema/profiles.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { refusesFork, safely } from "./testing.ts";

// The check of the tests of a change. `launch.test.ts` has the test of the product.
const id = "11111111-1111-4111-8111-111111111111";
const revision = "a".repeat(40);
const repository = "o".repeat(12) + "/" + "r".repeat(16);
const data = {
  ...{ agents: [], errors: {}, prs: [], tasks: [] },
  projects: [
    {
      ...{ id, name: "App", repository, sourceId: "/app" },
      ...{ workspaceId: "/app", workspaceName: "Main" },
      tasks: { tracker: "github", projectId: repository },
    },
  ],
} as unknown as Snapshot;
const comments = { account: "a".repeat(39), audience: "public" } as const;

const prompt = (more: Partial<LaunchRequest> = {}, local?: string) =>
  launchPrompt(
    {
      ...{ requestId: id, projectId: id, orchestrator: "paseo" },
      ...{ provider: "codex", profile: "test-checker", instructions: "" },
      ...{ prNumber: 12345, revision, ...more },
    },
    data,
    false,
    local,
  );

test("Checking the tests has its whole method, in every place", () => {
  for (const text of [
    prompt(),
    prompt({ comments }),
    prompt({ worktreeId: "/topic" }),
    prompt({ prNumber: undefined }, "topic"),
  ]) {
    for (const rule of [
      /only documentation, settings or tests of something that did not change, there is nothing to break: add no bug, say so here and report no finding/,
      /temporary copy outside this worktree and every other one\. Only this copy ever has an added bug: no commit, branch, comment or report has its code/,
      /First run the tests of the change as they are\. If they fail, or if you find no way to run them, add no bug/,
      /small bugs to the changed lines, 10 at most, the most harmful for a user first: a wrong condition, a wrong limit, a missing step, an ignored error/,
      /already has a tool for this, use it\. Install nothing/,
      /add the bug, run only the tests about this code, take the bug away\. Never run two at the same time/,
      /caught only if a test fails because of it\. A test that fails for another reason, or a program that does not start, does not count/,
      /show with an example that the bug really changes the result\. If it changes nothing, leave this bug out/,
      /Stop after 30 minutes, and say how many bugs you did not try/,
      /no test caught is one finding, a missing test, on the line that you broke/,
      /change only the test, and make no code or other test weaker/,
      /At the end, check that this worktree has no change/,
      /such as `8 of 10 bugs caught`, and list each bug with the test that caught it, or none/,
    ])
      assert.match(text, rule);
    assert.ok(text.includes(safely("check the tests")));
    // It starts no product, so it has neither its criteria nor its images.
    assert.doesNotMatch(text, /undefined|criteri|ducky-screenshots/);
  }
});

test("It only reads the pull request, and works in a worktree of its own", () => {
  const { edits, pushes, requiresPR, review, shares } =
    profileOf("test-checker");
  assert.deepEqual(
    { edits, pushes, requiresPR, review, shares },
    {
      ...{ edits: false, pushes: false, requiresPR: true },
      ...{ review: "posts", shares: false },
    },
  );
  assert.match(prompt(), /Do not publish, push or modify external services/);
  assert.match(prompt({ worktreeId: "/topic" }), /branch, commit or files/);
  for (const isCrossRepository of [true, undefined])
    assert.ok(refusesFork("test-checker", { isCrossRepository }));
  assert.ok(!refusesFork("test-checker", { isCrossRepository: false }));
});

test("Its review has one sentence when the tests could not be checked", () => {
  assert.match(
    prompt({ comments }),
    /If the tests could not be checked, also because they already fail, the text of the review is one sentence with the same end: that they were not checked, why, and that there is nothing to fix\. Post it even without a finding/,
  );
  assert.match(
    prompt({ comments }),
    /With the tests checked, or nothing to break, and no finding left to post, post nothing/,
  );
  const rules = kindRules({
    ...{ profile: "test-checker", requestId: id, where: "pull" },
    corrects: "bugs",
  });
  assert.match(rules, /The sentence about what you could not check/);
});

test("Its prompt fits with the longest instructions, which come after the method", () => {
  const instructions = "x".repeat(instructionLimit.project);
  const more = { comments, taskId: `${repository}#1234`, instructions };
  for (const place of [{}, { worktreeId: "/topic" }, { existingAgentId: id }]) {
    const text = prompt({ ...more, ...place });
    assert.ok(text.length < promptLimit.project, String(text.length));
    assert.ok(text.endsWith(instructions));
  }
});
