import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { checkout } from "./fixture.ts";
import { link } from "./prepared.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { type MergeOffer } from "../shared/schema/merges.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { createDucky } from "./server.ts";
import { createMerges } from "../services/github/merges.ts";
import { githubAnswer, questionOf } from "../services/github/github.fixture.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

// The repository that Ducky follows.
const android = "https://github.com/Example/Android.git";

const url = "https://github.com/Example/Android/pull/7";
const issueUrl = "https://github.com/Example/Android/issues/3";
const head = "a".repeat(40);
const other = "b".repeat(40);

const followed = {
  repository: "Example/Android",
  tasks: { tracker: "github" } as const,
};

const said = (stderr: string) => Object.assign(Error("private"), { stderr });

// GitHub as Ducky sees it, with one pull request that is ready. The source code
// is the real one.
function github() {
  const g = {
    row: {
      number: 7,
      title: "Restore tabs",
      url,
      state: "OPEN",
      headRefName: "tabs",
      headRefOid: head,
      baseRefName: "main",
      body: "",
      isDraft: false,
      isCrossRepository: false,
      reviewDecision: "",
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
      author: { login: "Owner" } as { login: string } | null,
      statusCheckRollup: [{ name: "Build", conclusion: "SUCCESS" }] as object[],
      closingIssuesReferences: [{ url: issueUrl }],
    },
    // What the facts say instead of the row, when something changed in between.
    facts: {} as Record<string, unknown>,
    queue: false,
    // Whether GitHub answers for what the first page of a pull request does not hold.
    pages: true,
    rules: [] as object[],
    linear: null as { requiresLinearHistory: boolean } | null,
    baseGone: false,
    // The last commits of the pull requests merged from the base branch.
    mergedBelow: [] as string[],
    // How many pull requests were merged into each branch.
    mergedInto: {} as Record<string, number>,
    // The open pull requests from the base branch.
    below: [] as { number: number; isCrossRepository: boolean }[],
    settings: {
      mergeCommitAllowed: true,
      squashMergeAllowed: true,
      rebaseMergeAllowed: true,
      deleteBranchOnMerge: false,
      defaultBranchRef: { name: "main" },
    },
    issueState: "OPEN",
    // The search of GitHub does not have the closed issue yet.
    late: false,
    merges: [] as string[][],
    calls: [] as string[][],
    readable: true,
    // What `gh pr merge` does.
    merge: async () => {
      g.row.state = "MERGED";
    },
  };
  const issue = () => ({
    number: 3,
    title: "Tabs are lost",
    url: issueUrl,
    state: g.issueState,
    stateReason: g.issueState === "CLOSED" ? "COMPLETED" : "",
    author: { login: "owner" },
    assignees: [],
    closedByPullRequestsReferences: [{ url }],
  });
  const read = async (command: string, args: string[]) => {
    if (command !== "gh") throw Error("private");
    g.calls.push(args);
    const [kind, verb] = args;
    if (kind === "api" && verb === "user") return { login: "owner" };
    if (kind === "issue") return issue();
    if (verb === "merge") {
      g.merges.push(args);
      await g.merge();
      return "";
    }
    if (verb === "graphql") {
      const query = args.at(-1)!;
      if (!query.includes("mergeCommitAllowed")) {
        // The lists stay behind after a merge, as those of GitHub do.
        const state = questionOf(args) === "Pulls" ? "OPEN" : g.row.state;
        if (!g.pages && questionOf(args) === "PullPages")
          throw Error("private");
        return githubAnswer(args, {
          issues: g.late && g.issueState === "CLOSED" ? [] : [issue()],
          mergedInto: g.mergedInto,
          pulls: [
            {
              ...g.row,
              state,
              isMergeQueueEnabled: g.queue,
              threads: [false],
              baseRepository: {
                defaultBranchRef: g.settings.defaultBranchRef,
              },
              baseRef: {
                name: g.row.baseRefName,
                target: { oid: other },
                associatedPullRequests: {
                  nodes: g.mergedBelow.map((headRefOid) => ({ headRefOid })),
                },
              },
            },
          ],
        });
      }
      if (!g.readable) throw said("private");
      return {
        data: {
          repository: {
            ...g.settings,
            pullRequest: {
              url,
              state: g.row.state,
              title: g.row.title,
              headRefOid: g.row.headRefOid,
              baseRefName: g.row.baseRefName,
              changedFiles: 4,
              commits: { totalCount: 2 },
              closingIssuesReferences: {
                nodes: [
                  {
                    title: "Tabs are lost",
                    url: issueUrl,
                    state: g.issueState,
                  },
                ],
              },
              baseRef: g.baseGone
                ? null
                : {
                    refUpdateRule: g.linear,
                    rules: { nodes: g.rules },
                    associatedPullRequests: { nodes: g.below },
                  },
              ...g.facts,
            },
          },
        },
      };
    }
    if (verb === "view") return g.row;
    throw Error("Unexpected command: " + args.join(" "));
  };
  return Object.assign(g, { read });
}

async function world(t: TestContext, more: Parameters<typeof link>[1] = []) {
  const g = github();
  const dbPath = join(folder("merge"), "db");
  link(dbPath, [
    {
      ...{ ...followed, name: "App", sourceId: checkout },
      ...{ workspaceId: checkout, workspaceName: "Main" },
    },
    ...more,
  ]);
  async function start() {
    const { local } = createDucky({
      ...fakeServices,
      ...sourcesOf(g.read, android),
      dbPath,
      orchestrators: [
        {
          id: "paseo",
          inventory: async () => ({
            projects: [
              { root: checkout, name: "App", handle: "app", git: true },
            ],
            workspaces: [
              { path: checkout, root: checkout, name: "Main", handle: "main" },
            ],
            agents: [],
            busy: [],
          }),
          accounts: async () => [],
          models: async () => [],
          worktrees: async () => [],
          removeWorktree: () => Promise.reject(),
          createWorkspace: () => Promise.reject(),
          launch: () => Promise.reject(),
          launchIn: () => Promise.reject(),
          send: () => Promise.reject(),
          rename: () => Promise.reject(),
          answer: () => Promise.reject(Error()),
          completed: () => Promise.reject(Error()),
        },
      ],
    });
    local.listen(0, "127.0.0.1");
    t.after(() => local.close());
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const base = "http://127.0.0.1:" + address.port;
    const get = async (route: string) => {
      const reply = await fetch(base + "/api/" + route);
      return { status: reply.status, body: await reply.json() };
    };
    const snapshot = async (route = "snapshot"): Promise<Snapshot> =>
      (await get(route)).body;
    const { csrf } = await snapshot();
    const post = async (route: string, body: unknown) => {
      const reply = await fetch(base + "/api/" + route, {
        method: "POST",
        headers: {
          origin: base,
          "content-type": "application/json",
          "x-ducky-token": csrf!,
        },
        body: JSON.stringify(body),
      });
      return { status: reply.status, body: await reply.json() };
    };
    return {
      get,
      snapshot,
      post,
      ask: () => get("merge?url=" + encodeURIComponent(url)),
      offer: async (): Promise<MergeOffer> =>
        (await get("merge?url=" + encodeURIComponent(url))).body,
      merge: (more: object = {}) =>
        post("merge", { url, head, base: "main", method: "merge", ...more }),
      close: () => new Promise((resolve) => local.close(resolve)),
    };
  }
  return { g, start, ...(await start()) };
}

test("The confirmation shows what GitHub would merge now", async (t) => {
  const { g, ask, offer } = await world(t);
  assert.deepEqual(await ask(), {
    status: 200,
    body: {
      url,
      number: 7,
      title: "Restore tabs",
      head,
      base: "main",
      commits: 2,
      files: 4,
      closes: [{ id: "example/android#3", title: "Tabs are lost" }],
      unresolved: 1,
      methods: ["merge", "squash", "rebase"],
      preferred: "merge",
      deletesBranch: false,
    },
  });
  g.settings.deleteBranchOnMerge = true;
  g.issueState = "CLOSED";
  const later = await offer();
  assert.equal(later.deletesBranch, true);
  assert.deepEqual(later.closes, []);
  g.issueState = "OPEN";
  g.row.baseRefName = "topic";
  assert.deepEqual((await offer()).closes, []);
  assert.deepEqual(g.merges, []);
});

test("A project whose code is paused merges nothing, also when another one shares the repository", async (t) => {
  const { g, get, merge, post, snapshot } = await world(t, [
    {
      ...{ ...followed, name: "Copy", sourceId: "/copy" },
      ...{ workspaceId: "/copy", workspaceName: "Main" },
    },
  ]);
  const [one] = (await snapshot()).projects!;
  const paused = (paused: boolean) =>
    post("projects/pause", { projectId: one.id, role: "code", paused });
  assert.equal((await paused(true)).status, 200);
  const reason = {
    status: 409,
    body: {
      error:
        "Code is paused in this project. Turn it on in the services of the project. Nothing was merged.",
    },
  };
  const query = new URLSearchParams({ url, project: one.id });
  assert.deepEqual(await get("merge?" + query), reason);
  assert.deepEqual(await merge({ projectId: one.id }), reason);
  assert.deepEqual(g.merges, []);
  await paused(false);
  assert.equal((await get("merge?" + query)).status, 200);
  assert.equal((await merge({ projectId: one.id })).status, 200);
  assert.equal(g.merges.length, 1);
});

test("Only the ways to merge that the repository and its rules allow are offered", async (t) => {
  const { g, ask, offer } = await world(t);
  const methods = async () => (await offer()).methods;
  const pullRule = (...allowedMergeMethods: string[]) => ({
    type: "PULL_REQUEST",
    parameters: { allowedMergeMethods },
  });
  const other = { type: "DELETION", parameters: null };
  g.linear = { requiresLinearHistory: true };
  assert.deepEqual(await methods(), ["squash", "rebase"]);
  g.linear = { requiresLinearHistory: false };
  assert.deepEqual(await methods(), ["merge", "squash", "rebase"]);
  g.rules = [other, { type: "REQUIRED_LINEAR_HISTORY", parameters: null }];
  assert.deepEqual(await methods(), ["squash", "rebase"]);
  g.rules = [pullRule("MERGE", "SQUASH"), pullRule("SQUASH", "REBASE")];
  assert.deepEqual(await methods(), ["squash"]);
  assert.equal((await offer()).preferred, "squash");
  // A rule of another kind has parameters without methods.
  g.rules = [other, { type: "REQUIRED_STATUS_CHECKS", parameters: {} }];
  g.settings.squashMergeAllowed = false;
  assert.deepEqual(await methods(), ["merge", "rebase"]);
  g.settings.mergeCommitAllowed = false;
  g.settings.rebaseMergeAllowed = false;
  const none = await ask();
  assert.equal(none.status, 409);
  assert.match(none.body.error, /allow no way to merge/);
});

test("A stack is merged from its first pull request", async (t) => {
  const { g, ask, merge } = await world(t);
  g.row.baseRefName = "topic";
  g.below = [
    { number: 5, isCrossRepository: true },
    { number: 6, isCrossRepository: false },
  ];
  const later = await merge({ base: "topic" });
  assert.deepEqual(later, {
    status: 409,
    body: { error: "Merge #6 first. Nothing was merged." },
  });
  assert.equal((await ask()).status, 409);
  // A fork can use the same branch name.
  g.below.pop();
  assert.equal((await ask()).status, 200);
  // A release from develop is not a change to merge before this one.
  g.row.baseRefName = "develop";
  g.below = [{ number: 6, isCrossRepository: false }];
  assert.equal((await ask()).status, 200);
  assert.deepEqual(g.merges, []);
});

test("Nothing is merged into a branch that is left over from a merge", async (t) => {
  const { g, ask, merge } = await world(t);
  g.row.baseRefName = "topic";
  g.mergedBelow = [other];
  assert.deepEqual(await merge({ base: "topic" }), {
    status: 409,
    body: {
      error:
        "Its base branch was already merged. Change the base branch on GitHub. Nothing was merged.",
    },
  });
  assert.deepEqual(g.merges, []);
  // The branch has new work since that merge.
  g.mergedBelow = [head];
  assert.equal((await ask()).status, 200);
  // A release of a lasting branch does not end it.
  g.mergedBelow = [other];
  g.row.baseRefName = "develop";
  assert.equal((await ask()).status, 200);
  g.row.baseRefName = "release/1.0";
  g.mergedInto = { "release/1.0": 1 };
  assert.equal((await ask()).status, 200);
  // The default branch is never left over, whatever its name.
  g.row.baseRefName = "topic";
  g.settings.defaultBranchRef.name = "topic";
  g.below = [{ number: 6, isCrossRepository: false }];
  assert.equal((await ask()).status, 200);
});

test("A merge asks gh for exactly the commit and the way that were confirmed", async (t) => {
  const { g, merge } = await world(t);
  assert.deepEqual(await merge({ method: "squash" }), {
    status: 200,
    body: { ok: true },
  });
  assert.deepEqual(g.merges, [
    [
      ...["pr", "merge", "7", "--repo", "example/android"],
      ...["--squash", "--match-head-commit", head],
    ],
  ]);
});

type GitHub = ReturnType<typeof github>;

// The base branch can be left over from a merge, and GitHub does not say if it is.
const withoutBase = (g: GitHub) => {
  g.row.baseRefName = "topic";
  Object.assign(g, { mergedBelow: [other], pages: false });
};

test("Ducky refuses what is not ready, and asks gh for nothing", async (t) => {
  const checks = (conclusion: string) => (g: GitHub) =>
    (g.row.statusCheckRollup = [{ name: "Build", conclusion }]);
  const state =
    (mergeStateStatus: string, reviewDecision = "") =>
    (g: GitHub) =>
      Object.assign(g.row, { mergeStateStatus, reviewDecision });
  const cases: [string, (g: GitHub) => unknown, RegExp, object?][] = [
    ["someone else", (g) => (g.row.author = { login: "guest" }), /your own/],
    ["draft", (g) => (g.row.isDraft = true), /draft/],
    ["conflicts", (g) => (g.row.mergeable = "CONFLICTING"), /conflicts/],
    ["no CI", (g) => (g.row.statusCheckRollup = []), /no CI/],
    ["CI running", checks("PENDING"), /running/],
    ["CI failed", checks("FAILURE"), /CI failed/],
    ["CI unknown", checks("SURPRISE"), /cannot tell/],
    ["changes", state("BLOCKED", "CHANGES_REQUESTED"), /Changes requested/],
    ["approval", state("BLOCKED", "REVIEW_REQUIRED"), /approval/],
    ["blocked", state("BLOCKED"), /rule of the repository/],
    ["behind", state("BEHIND"), /behind/],
    ["unknown", state("UNKNOWN"), /still checking/],
    ["queue", (g) => (g.queue = true), /merge queue/],
    ["base not read", withoutBase, /still checking/, { base: "topic" }],
    ["new commit", (g) => (g.row.headRefOid = other), /changed/],
    ["new base", (g) => (g.row.baseRefName = "topic"), /changed/],
    [
      "new commit between two reads",
      (g) => (g.facts = { headRefOid: head }) && (g.row.headRefOid = other),
      /changed/,
    ],
    [
      "new base between two reads",
      (g) => (g.facts = { baseRefName: "main" }) && (g.row.baseRefName = "x"),
      /changed/,
    ],
    ["closed", (g) => (g.row.state = "CLOSED"), /closed/],
    [
      "method",
      (g) => (g.settings.squashMergeAllowed = false),
      /no longer allows/,
      { method: "squash" },
    ],
  ];
  for (const [name, change, reason, request] of cases)
    await t.test(name, async (t) => {
      const { g, merge } = await world(t);
      change(g);
      const { status, body } = await merge(request);
      assert.equal(status, 409);
      assert.match(body.error, reason);
      assert.match(body.error, /Nothing was merged\./);
      assert.deepEqual(g.merges, []);
    });
});

test("A request that is not complete is refused before GitHub is read", async (t) => {
  const { g, get, merge } = await world(t);
  const before = g.calls.length;
  for (const more of [
    { method: "admin" },
    { head: "main" },
    { base: "" },
    { url: "https://example.com/Example/Android/pull/7" },
    { admin: true },
  ])
    assert.equal((await merge(more)).status, 400);
  assert.equal((await get("merge")).status, 400);
  assert.equal((await get("merge?url=--admin")).status, 400);
  assert.equal(g.calls.length, before);
});

test("Two requests at the same time merge once, and both succeed", async (t) => {
  const { g, merge, ask } = await world(t);
  const [first, second] = await Promise.all([
    merge(),
    merge({ url: url.toLowerCase() }),
  ]);
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal(g.merges.length, 1);
  g.baseGone = true;
  assert.equal((await merge()).status, 200);
  assert.equal(g.merges.length, 1);
  const late = await merge({ head: other });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /already merged/);
  assert.match((await ask()).body.error, /already merged/);
});

test("Ducky says what GitHub shows after gh fails", async (t) => {
  const { g, merge } = await world(t);
  const fails = (error: Error, after?: () => void) => {
    g.merge = async () => {
      after?.();
      throw error;
    };
    return merge();
  };
  const refused = await fails(
    said(
      "private\nGraphQL: Repository rule violations found\n\nA review is missing. (mergePullRequest)\nprivate",
    ),
  );
  assert.deepEqual(refused, {
    status: 409,
    body: {
      error:
        "GitHub refused: Repository rule violations found A review is missing. Nothing was merged.",
    },
  });
  const policy = await fails(
    said(
      "X Pull request Example/Android#7 is not mergeable: the base branch policy prohibits the merge.\nTo use administrator privileges, add the `--admin` flag.\n",
    ),
  );
  assert.deepEqual(policy, {
    status: 409,
    body: {
      error:
        "GitHub refused: the base branch policy prohibits the merge. Nothing was merged.",
    },
  });
  const moved = await fails(
    said(
      "GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)",
    ),
  );
  assert.equal(moved.status, 409);
  assert.match(moved.body.error, /^This pull request changed\./);

  const open = await fails(said("private"));
  assert.equal(open.status, 502);
  assert.match(open.body.error, /did not confirm.*still open/);
  assert.doesNotMatch(open.body.error, /private|Nothing was merged|failed/);

  const lost = await fails(said("private"), () => (g.readable = false));
  assert.equal(lost.status, 502);
  assert.match(lost.body.error, /did not confirm/);
  assert.doesNotMatch(lost.body.error, /private|still open|Nothing was merged/);
  const unread = await merge();
  assert.equal(unread.status, 502);
  assert.match(unread.body.error, /could not read/);

  g.readable = true;
  const merged = await fails(said("private"), () => (g.row.state = "MERGED"));
  assert.equal(merged.status, 200);
});

test("A merged pull request leaves every list, and its issue is read again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { g, snapshot, post, merge } = await world(t);
  const { project } = (
    await post("projects", {
      sourceId: checkout,
      workspaceId: checkout,
      tasks: { tracker: "github" },
    })
  ).body;
  const routes = ["snapshot", "projects/" + project.id];
  const seen = async () =>
    Promise.all(
      routes.map(async (route) => {
        const { prs, tasks } = await snapshot(route);
        const issue = tasks.find((task) => task.id === "example/android#3");
        return {
          prs: prs.length,
          issue: issue && (issue.completed ? "completed" : "open"),
          linked: !!issue?.prUrls?.length,
        };
      }),
    );
  const open = { prs: 1, issue: "open", linked: true };
  assert.deepEqual(await seen(), [open, open]);
  assert.equal((await merge()).status, 200);
  // GitHub still lists the pull request, and closes the issue a moment later.
  const waiting = { prs: 0, issue: "open", linked: false };
  assert.deepEqual(await seen(), [waiting, waiting]);
  g.issueState = "CLOSED";
  t.mock.timers.tick(16_000);
  await seen();
  const [mine, all] = await seen();
  assert.deepEqual([mine.prs, mine.issue], [0, undefined]);
  assert.deepEqual([all.prs, all.issue], [0, "completed"]);
});

test("A pull request also leaves the lists when Ducky only finds it merged", async (t) => {
  const listed = async ({ snapshot }: Awaited<ReturnType<typeof world>>) =>
    (await snapshot()).prs.length;
  await t.test("after a lost answer", async (t) => {
    const w = await world(t);
    assert.equal(await listed(w), 1);
    w.g.merge = async () => {
      w.g.row.state = "MERGED";
      throw said("private");
    };
    assert.equal((await w.merge()).status, 200);
    assert.equal(await listed(w), 0);
  });
  await t.test("after a lost answer, when its issue is closed", async (t) => {
    const w = await world(t);
    const source = { sourceId: checkout, workspaceId: checkout };
    const { project } = (
      await w.post("projects", { ...source, tasks: { tracker: "github" } })
    ).body;
    w.g.merge = async () => {
      Object.assign(w.g, { issueState: "CLOSED", late: true });
      w.g.row.state = "MERGED";
      throw said("private");
    };
    assert.equal((await w.merge()).status, 200);
    const { tasks } = await w.snapshot("projects/" + project.id);
    assert.deepEqual(
      tasks.map((task) => [task.id, task.completed, task.linkedOnly]),
      [["example/android#3", true, undefined]],
    );
  });
  await t.test("when the confirmation opens", async (t) => {
    const w = await world(t);
    assert.equal(await listed(w), 1);
    w.g.row.state = "MERGED";
    assert.equal((await w.ask()).status, 409);
    assert.equal(await listed(w), 0);
  });
});

test("An agent's pull request that no list holds is read again after a merge", async () => {
  const g = github();
  const { readAssignedPR, settleMerge } = sourcesOf(
    async (command, args) =>
      args.at(-1)!.includes("p0: pullRequest(number: 7)") &&
      args.at(-1)!.includes("closedAt")
        ? {
            data: {
              repository: {
                p0: {
                  ...{ number: 7, title: "Topic", url },
                  state: "OPEN",
                  isCrossRepository: false,
                },
              },
            },
          }
        : g.read(command, args),
    android,
  );
  const base = async () =>
    (await readAssignedPR("Example/Android", 7, () => {}))?.baseRefName;
  g.row.baseRefName = "below";
  assert.equal(await base(), "below");
  // GitHub moves it when the branch below is merged and deleted.
  g.row.baseRefName = "main";
  assert.equal(await base(), "below");
  settleMerge("https://github.com/Example/Android/pull/6", []);
  assert.equal(await base(), "main");
});

test("An issue that is only a linked task is read again until GitHub closes it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const g = github();
  const { readSources, settleMerge } = sourcesOf(g.read, android);
  const id = "example/android#3";
  // No project lists the issues of this repository.
  const completed = async () =>
    (await readSources([id])).tasks.map((task) => !!task.completed);
  assert.deepEqual(await completed(), [false]);
  settleMerge(url, [{ id, open: true }]);
  assert.deepEqual(await completed(), [false]);
  g.issueState = "CLOSED";
  t.mock.timers.tick(16_000);
  await completed();
  assert.deepEqual(await completed(), [true]);
});

test("The lists say which pull requests go into the default branch", async () => {
  const g = github();
  g.settings.defaultBranchRef.name = "trunk";
  const intoDefault = async () =>
    (await sourcesOf(g.read, android).readSources([], undefined, [followed]))
      .prs[0].intoDefault;
  assert.equal(await intoDefault(), false);
  g.row.baseRefName = "trunk";
  assert.equal(await intoDefault(), true);
});

test("The last way to merge comes back, also after a restart", async (t) => {
  const f = await world(t);
  const { g } = f;
  assert.equal((await f.merge({ method: "rebase" })).status, 200);
  g.row.state = "OPEN";
  assert.equal((await f.offer()).preferred, "rebase");
  await f.close();
  const again = await f.start();
  assert.equal((await again.offer()).preferred, "rebase");
  // A refused merge changes nothing.
  g.merge = () => Promise.reject(said("private"));
  assert.equal((await again.merge({ method: "squash" })).status, 502);
  assert.equal((await again.offer()).preferred, "rebase");
  g.settings.rebaseMergeAllowed = false;
  assert.equal((await again.offer()).preferred, "merge");
  g.settings.mergeCommitAllowed = false;
  assert.equal((await again.offer()).preferred, "squash");
});

test("The lists say whether GitHub allows a merge", async () => {
  const stateOf = async (
    mergeStateStatus: string,
    { queue = false, reviewDecision = "", change = (_: GitHub) => {} } = {},
  ) => {
    const g = github();
    Object.assign(g.row, { mergeStateStatus, reviewDecision });
    g.queue = queue;
    change(g);
    const { prs } = await sourcesOf(g.read, android).readSources(
      [],
      undefined,
      [followed],
    );
    return prs[0].mergeState;
  };
  for (const [status, state] of Object.entries({
    CLEAN: "allowed",
    HAS_HOOKS: "allowed",
    UNSTABLE: "allowed",
    BEHIND: "behind",
    BLOCKED: "blocked",
    DIRTY: "unknown",
    DRAFT: "unknown",
    UNKNOWN: "unknown",
    SURPRISE: "unknown",
  }))
    assert.equal(await stateOf(status), state, status);
  const reviewDecision = "REVIEW_REQUIRED";
  assert.equal(await stateOf("BLOCKED", { reviewDecision }), "approval");
  assert.equal(await stateOf("CLEAN", { queue: true }), "queue");
  assert.equal(await stateOf("BLOCKED", { queue: true }), "queue");
  assert.equal(await stateOf("CLEAN", { change: withoutBase }), undefined);
});

test("Ducky reads every changed file, and where a renamed one was", async () => {
  const pages = [
    Array.from({ length: 100 }, (_, i) => ({
      ...{ filename: `src/${i}.ts`, status: "modified", changes: 2 },
    })),
    [
      {
        ...{ filename: "new.ts", status: "renamed", changes: 0 },
        previous_filename: "old.ts",
      },
      { filename: "gone.ts", status: "removed", changes: 9 },
    ],
  ];
  const { readChangedFiles } = createMerges(async (_, args) => {
    const page = Number(/&page=(\d+)$/.exec(args.at(-1)!)![1]);
    return pages[page - 1];
  });
  const files = await readChangedFiles("example/app", 7);
  assert.equal(files.length, 102);
  assert.equal(files[0].status, "changed");
  assert.deepEqual(files.slice(100), [
    { path: "new.ts", status: "renamed", previous: "old.ts", lines: 0 },
    { path: "gone.ts", status: "removed", previous: undefined, lines: 9 },
  ]);
});
