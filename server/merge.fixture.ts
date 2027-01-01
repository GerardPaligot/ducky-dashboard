import { newDatabase } from "../testing/database.ts";
import { folder } from "../testing/folder.ts";
import { wholePage } from "./whole-page.fixture.ts";
import { checkout } from "./fixture.ts";
import { link } from "./prepared.fixture.ts";
import { fakeServices, usualTools } from "./services.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { type MergeOffer } from "../shared/schema/merges.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { createDucky } from "./server.ts";
import { githubAnswer, questionOf } from "../services/github/github.fixture.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

export const url = "https://github.com/Example/Android/pull/7";
export const issueUrl = "https://github.com/Example/Android/issues/3";
export const head = "a".repeat(40);
export const other = "b".repeat(40);

export const followed = {
  repository: "Example/Android",
  tasks: { tracker: "github" } as const,
};

export const said = (stderr: string) =>
  Object.assign(Error("private"), { stderr });

// GitHub as Ducky sees it, with one pull request that is ready. The source code
// is the real one.
export function github() {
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
    // The pull requests of its stack, and what the merge for one answers.
    stack: undefined as { number: number; state: string }[] | undefined,
    enqueue: (): unknown => {
      g.row.state = "MERGED";
      return { status: "merged", details: {} };
    },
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
          // An issue that is read alone does not come from the late list.
          issues:
            g.late && g.issueState === "CLOSED" && questionOf(args) !== "Issue"
              ? []
              : [issue()],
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
    if (verb.includes("/stacks")) {
      if (!g.stack) throw said("gh: Not Found (HTTP 404)");
      return [{ pull_requests: g.stack }];
    }
    if (args.includes("PUT")) {
      g.merges.push(args);
      return g.enqueue();
    }
    throw Error("Unexpected command: " + args.join(" "));
  };
  return Object.assign(g, { read });
}

export async function world(
  t: TestContext,
  more: Parameters<typeof link>[1] = [],
) {
  const g = github();
  const dbPath = newDatabase(join(folder("merge"), "db"));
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
      ...sourcesOf(g.read),
      dbPath,
      orchestrators: [
        {
          id: "paseo",
          glance: async () => [],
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
          tools: usualTools,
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
    const answer = async (route: string): Promise<Snapshot> =>
      (await get(route)).body;
    // The lists of a project are on its page.
    const snapshot = (route = "snapshot") =>
      route === "snapshot" ? wholePage(answer, dbPath) : answer(route);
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
