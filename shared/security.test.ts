import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchPrompt } from "./launch.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { profiles, type ProfileId } from "./schema/profiles.ts";
import { olderProblem, reviewsSecurity } from "./security.ts";

const id = "11111111-1111-4111-8111-111111111111";
const url = "https://github.com/example/app/pull/7";

const prompt = (profile: ProfileId, more: Partial<LaunchRequest> = {}) =>
  launchPrompt(
    {
      ...{ requestId: id, orchestrator: "paseo", projectId: id, profile },
      ...{ provider: "codex", instructions: "", ...more },
    },
    {
      ...{ agents: [], errors: {}, issues: [], tasks: [] },
      prs: [
        {
          ...{ number: 7, title: "Change", url, branch: "topic" },
          ...{ baseRefName: "main", headRefOid: "a".repeat(40) },
          review: "unknown",
        },
      ],
      findings: [{ url, open: [5], requestId: id }],
      projects: [
        {
          ...{ id, name: "App", repository: "example/app", sourceId: "/app" },
          ...{ workspaceId: "/app", workspaceName: "Main" },
          tasks: { tracker: "github" },
        },
      ],
    },
  );

const task = { taskId: "example/app#12" };
const pull = { prNumber: 7, revision: "a".repeat(40) };
const guards = ["security-fixer", "security-finder", "security-reviewer"];

test("Every use of a Guardian stays on this Mac and never writes a secret", () => {
  for (const { id: use } of profiles) {
    const text = prompt(use, use === "security-reviewer" ? pull : task);
    const isGuard = guards.includes(use);
    for (const rule of [
      /only in a temporary copy on this Mac, with false data, then delete it/,
      /Never use a running product, an outside address or a real account, key or person/,
      /only the project's security commands, install nothing, and send no code or problem to a service/,
      /Never write a secret or private data, only its file, line and kind/,
    ])
      assert.equal(rule.test(text), isGuard, use);
  }
});

test("A review of the security reports only what the pull request adds, with its path", () => {
  const text = prompt("security-reviewer", pull);
  for (const rule of [
    /Read the task, then the project's security rules/,
    /Report only what this pull request adds or makes easier to use/,
    /sign-in and rights; outside data .*commands, files and addresses.*; secrets and private data .*; new or updated dependencies; CI rights/,
    /highest first, .* fix\(security\): and High, Medium or Low\. .* who can use it, how the data gets there, what they get, and a correction/,
    /Never post a suspicion without this path, or what the default branch already has, even if now easier to use/,
    /what you checked and could not check/,
    /Do not publish, push or modify external/,
  ])
    assert.match(text, rule);
});

test("A review of the security runs no code of a fork", () => {
  assert.match(
    prompt("security-reviewer", pull),
    /From a fork, or if unsure, only read and run no code/,
  );
});

test("A look for security problems changes nothing, and never says that the project is safe", () => {
  const text = prompt("security-finder", task);
  for (const rule of [
    /part of the code that the task or the instructions name\. Without one, start with what can be reached from outside/,
    /High, Medium or Low\. .* who can use it/,
    /Change nothing, create no issue and post nothing/,
    /what you read and what you did not read\. Never say that the project is safe/,
  ])
    assert.match(text, rule);
});

test("A fix of a security problem proves it first, and looks for it elsewhere", () => {
  const text = prompt("security-fixer", task);
  const order = [
    /First show the problem with a test that fails/,
    /Then make the smallest correction, and show that the test passes/,
    /Look for the same problem in the rest of the code/,
    /check with gh if the repository is public\. .* or if you cannot tell, .* not how to use it\. They never name a problem that stays in the code/,
  ].map((rule) => text.search(rule));
  assert.ok(!order.includes(-1), String(order));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
});

test("Every agent that fixes findings leaves the comment of a pushed secret open", () => {
  const rule =
    /For a pushed secret, reply "Fixed in <commit SHA>, secret to replace 🤖" instead, and leave it open until the owner says here that it was replaced/;
  const has = profiles
    .map(({ id }) => id)
    .filter((use) =>
      rule.test(prompt(use, { ...pull, existingAgentId: "author" })),
    );
  assert.deepEqual(has, ["review-fixer", "findings-fixer", "final-fixer"]);
});

test("The findings of a review of the security always have a comment of their own", () => {
  for (const audience of ["public", "private"] as const) {
    const comments = { account: "sample-owner", audience };
    const text = prompt("security-reviewer", { ...pull, comments });
    assert.match(text, /without a line in the diff on the closest line/);
    assert.match(text, /with path, line, side and body, and no other text/);
    assert.match(text, /If GitHub refuses a line, use the closest one/);
    assert.doesNotMatch(text, /in the text of the review|to the text/);
    // One that is only in the text of an earlier review holds back nothing.
    assert.doesNotMatch(text, /the text of an earlier review/);
    const isPublic =
      /Comments are public: only what is wrong and the correction/;
    assert.equal(isPublic.test(text), audience === "public");
  }
});

test("The last line of a review says if there is an older problem", () => {
  const review = "fix(security): High. Anyone can read it.\n\n";
  for (const line of [
    "Older problems: none",
    "Older problems: none.\n\n",
    "**Older problems:** none",
    "`Older problems: None`",
  ])
    assert.equal(olderProblem(review + line), false, line);
  assert.equal(olderProblem(review + "**Older problems: some**\n"), true);
  for (const answer of [
    review,
    // Something comes after it, so it is not the end.
    "Older problems: none\nBut the sign-in page has one.",
    review + "Older problems: none that I could prove",
    "",
    undefined,
  ])
    assert.equal(olderProblem(answer), undefined, answer);
});

test("Only the review of a pull request ends with that line", () => {
  for (const { id: use } of profiles)
    assert.equal(
      prompt(use, pull).includes('the line "Older problems: none"'),
      reviewsSecurity(use),
      use,
    );
});
