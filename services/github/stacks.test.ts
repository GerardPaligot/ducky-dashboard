import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type MergeMethod } from "../../shared/schema/merges.ts";
import { type Read } from "../../server/sources/run.ts";
import { createMerges, whyRefused } from "./merges.ts";
import { createStacks } from "./stacks.ts";

const repository = "example/app";
const head = "c917164ed2e776350ae4a94d0159488aa855f2ed";
const uuid = "fd5b85da-0762-4188-9d0c-c7d8e2fd442b";
const path = "repos/example/app/pulls/42/merge-async";

// How `gh` fails: the JSON of GitHub is on stdout, and stderr has only the code.
const failed = (status: number, body?: object) =>
  Object.assign(Error("Command failed: gh private"), {
    ...{ code: 1, stderr: `gh: HTTP ${status}\n` },
    stdout: body ? JSON.stringify(body) : "",
  });

const merged = {
  status: "merged",
  details: {
    message: "Pull request was merged.",
    sha: "51e4501d2a5d9bd71fcdd93fb757f355e7076e79",
  },
};
const pending = {
  status: "pending",
  details: {
    ...{ message: "Merge request enqueued.", uuid, merge_method: "squash" },
    ...{ merge_action: "default", expected_head_sha: head },
    bypass_rules: false,
  },
};
const failure = (message: string) => ({
  status: "failed",
  details: { message },
});

type Answer = object | (() => object);

// GitHub with one stack, or none, whose merge gives these answers in turn.
function github(
  t: TestContext,
  {
    stack = [
      { number: 41, state: "closed", merged_at: "2026-01-01T00:00:00Z" },
      { number: 42, state: "open", merged_at: null },
    ],
    put = pending,
    gets = [merged],
  }: { stack?: object[] | null; put?: Answer; gets?: Answer[] } = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked: string[][] = [];
  const say = (answer: Answer) =>
    typeof answer === "function" ? answer() : answer;
  const read: Read = async (_, args) => {
    asked.push(args);
    if (args[0] === "pr") return "";
    if (args[1].includes("/stacks")) {
      if (!stack) throw failed(404);
      return stack.length ? [{ pull_requests: stack }] : [];
    }
    if (args.includes("PUT")) return say(put);
    assert.equal(args[1], `${path}/${uuid}`);
    return say(gets.length > 1 ? gets.shift()! : gets[0]);
  };
  const { mergePull } = createMerges(read);
  // The pages of time go by while it waits.
  async function merge(method: MergeMethod = "squash") {
    let over = false;
    const done = mergePull(repository, 42, method, head).then(
      () => undefined,
      (error: unknown) => ({ error, why: whyRefused(error) }),
    );
    void done.then(() => (over = true));
    let passed = 0;
    while (!over) {
      await new Promise((resolve) => setImmediate(resolve));
      if (over) break;
      t.mock.timers.tick(1_000);
      passed++;
      assert.ok(passed < 200, "it never ends");
    }
    return { ...(await done), passed };
  }
  const sent = () => asked.filter((a) => a.includes("PUT") || a[0] === "pr");
  return { asked, merge, sent };
}

for (const [name, stack] of [
  ["that is in no stack", []],
  ["of a repository without stacks", null],
] as const)
  test(`A pull request ${name} is merged as before`, async (t) => {
    const g = github(t, { stack: stack && [...stack] });
    assert.equal((await g.merge("rebase")).error, undefined);
    assert.deepEqual(g.sent(), [
      [
        ...["pr", "merge", "42", "--repo", repository],
        ...["--rebase", "--match-head-commit", head],
      ],
    ]);
  });

test("Nothing is merged when GitHub does not say if there is a stack", async () => {
  const asked: string[][] = [];
  const { mergePull } = createMerges(async (_, args) => {
    asked.push(args);
    throw failed(502);
  });
  await assert.rejects(mergePull(repository, 42, "squash", head));
  assert.equal(asked.length, 1);
});

for (const method of ["merge", "squash", "rebase"] as const)
  test(`A ${method} in a stack sends this method and the exact commit`, async (t) => {
    const g = github(t, { gets: [pending, merged] });
    assert.equal((await g.merge(method)).error, undefined);
    assert.deepEqual(g.sent(), [
      [
        ...["api", "--method", "PUT", path],
        ...["-f", "merge_method=" + method, "-f", "sha=" + head],
      ],
    ]);
  });

test("One below that is open comes first, and nothing is sent", async (t) => {
  const g = github(t, {
    stack: [
      { number: 40, state: "closed" },
      { number: 41, state: "open" },
      { number: 42, state: "open" },
    ],
  });
  assert.deepEqual((await g.merge()).why, {
    ...{ reason: "Merge #41 first", moved: undefined },
  });
  assert.deepEqual(g.sent(), []);
});

test("One above that is open changes nothing", async (t) => {
  const g = github(t, {
    stack: [
      { number: 42, state: "open" },
      { number: 43, state: "open" },
    ],
  });
  assert.equal((await g.merge()).error, undefined);
});

for (const [message, moved] of [
  ["Base branch was modified. Review and try the merge again.", "base"],
  [
    "At least 1 approving review is required by reviewers with write access.",
    undefined,
  ],
  [
    "Pull request must be open and not in draft mode in order to be merged.",
    undefined,
  ],
  ["Pull request head branch was modified.", "head"],
] as const) {
  test(`A failure that gh calls a success gives its reason: ${message}`, async (t) => {
    const g = github(t, { gets: [failure(message)] });
    assert.deepEqual((await g.merge()).why, { reason: message, moved });
  });

  test(`A refusal on stdout gives its reason: ${message}`, async (t) => {
    const g = github(t, {
      put: () => {
        throw failed(400, failure(message));
      },
    });
    assert.deepEqual((await g.merge()).why, { reason: message, moved });
  });
}

test("A reason is one short line", async (t) => {
  const g = github(t, { gets: [failure("One\n\u0007two " + "x".repeat(400))] });
  const { reason } = (await g.merge()).why!;
  assert.ok(reason.startsWith("One two x"));
  assert.equal(reason.length, 300);
});

test("A merge that stays pending for a minute has no reason", async (t) => {
  const g = github(t, { gets: [pending] });
  const { error, passed, why } = await g.merge();
  assert.ok(error);
  assert.equal(why, undefined);
  assert.ok(passed >= 60 && passed < 65, String(passed));
});

for (const [name, details, isFollowed] of [
  ["with its ID", { uuid }, true],
  ["for the same commit", { uuid, expected_head_sha: head }, true],
  ["for another commit", { uuid, expected_head_sha: "d".repeat(40) }, false],
  ["without its ID", { message: "Already there." }, false],
] as const)
  test(`Another request that runs already, ${name}`, async (t) => {
    const g = github(t, {
      put: () => {
        throw failed(409, { status: "pending", details });
      },
    });
    const { error, why } = await g.merge();
    assert.equal(!error, isFollowed);
    assert.equal(why, undefined);
    assert.equal(g.sent().length, 1);
  });

test("An answer without JSON gives no reason", async (t) => {
  const g = github(t, {
    put: () => {
      throw failed(500);
    },
  });
  const { error, why } = await g.merge();
  assert.ok(error);
  assert.equal(why, undefined);
});

test("A plan without rules has none, and another refusal is no answer", async () => {
  const ask = (stderr: string) =>
    createStacks(async (_, args) => {
      if (args[1] === "graphql") return { data: { repository: { ref: none } } };
      throw Object.assign(Error("Command failed"), { stderr });
    }).stacks.rules(repository, "main");
  assert.deepEqual(
    await ask(
      "gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)",
    ),
    { dismisses: false, signed: false },
  );
  for (const other of [
    "gh: Resource not accessible by personal access token (HTTP 403)",
    "gh: Upgrade to GitHub Pro (HTTP 500)",
  ])
    await assert.rejects(ask(other));
});

// The rules of one branch, and its older protection.
const rulesOf = (rules: object[], ref: object | null) =>
  createStacks(async (_, args) =>
    args[1] === "graphql"
      ? { data: { repository: { ref } } }
      : (assert.match(args[1], /rules\/branches\/fix%2Ftotal/), rules),
  ).stacks.rules(repository, "fix/total");

const pullRule = (dismiss_stale_reviews_on_push: boolean) => ({
  type: "pull_request",
  parameters: { dismiss_stale_reviews_on_push },
});
const older = (dismissesStaleReviews: boolean, signed = false) => ({
  branchProtectionRule: {
    ...{ dismissesStaleReviews, requiresCommitSignatures: signed },
  },
  refUpdateRule: { requiresSignatures: signed },
});
const hidden = (requiresSignatures = false) => ({
  branchProtectionRule: null,
  refUpdateRule: { requiresSignatures },
});
const none = { branchProtectionRule: null, refUpdateRule: null };

for (const [name, rules, ref, expected] of [
  ["No rule", [], none, { dismisses: false, signed: false }],
  ["A branch that is not there", [], null, { dismisses: false, signed: false }],
  [
    "One of several rules that removes approvals",
    [pullRule(false), { type: "deletion" }, pullRule(true)],
    none,
    { dismisses: true, signed: false },
  ],
  [
    "A rule that keeps them",
    [pullRule(false)],
    none,
    { dismisses: false, signed: false },
  ],
  [
    "An older protection that removes approvals",
    [],
    older(true),
    { dismisses: true, signed: false },
  ],
  [
    "An older protection that keeps them",
    [],
    older(false),
    { dismisses: false, signed: false },
  ],
  [
    "A protection that this account cannot read",
    [pullRule(false)],
    hidden(),
    { dismisses: undefined, signed: false },
  ],
  [
    "A rule for signatures",
    [{ type: "required_signatures" }],
    none,
    { dismisses: false, signed: true },
  ],
  [
    "An older protection with signatures",
    [],
    older(false, true),
    { dismisses: false, signed: true },
  ],
  [
    "Signatures in a protection that this account cannot read",
    [],
    hidden(true),
    { dismisses: undefined, signed: true },
  ],
] as const)
  test(`${name} says what an update of the branch does`, async () =>
    assert.deepEqual(await rulesOf([...rules], ref), expected));

test("A repository has stacks, or GitHub says that it has none", async () => {
  const has = (answer: () => unknown) =>
    createStacks(async () => answer()).stacks.has(repository);
  assert.equal(await has(() => []), true);
  const throws = (status: number) => () => {
    throw failed(status);
  };
  assert.equal(await has(throws(404)), false);
  await assert.rejects(has(throws(502)));
});

test("A link, a base and what GitHub will never do", async () => {
  const asked: string[][] = [];
  const { stacks } = createStacks(async (_, args) => {
    asked.push(args);
    return "";
  });
  await stacks.link(repository, 41, 42);
  await stacks.setBase(repository, 42, "main");
  assert.deepEqual(asked, [
    [
      ...["api", "--method", "POST", "repos/example/app/stacks"],
      ...["-F", "pull_requests[]=41", "-F", "pull_requests[]=42"],
    ],
    [
      ...["api", "--method", "PATCH", "repos/example/app/pulls/42"],
      ...["-f", "base=main"],
    ],
  ]);
  assert.deepEqual(
    [404, 422, 409, 502].map((status) => stacks.isRefused(failed(status))),
    [true, true, false, false],
  );
  await assert.rejects(stacks.link("nobody", 1, 2));
});
