import { type Cases } from "../cases.fixture.ts";
import { sha } from "./health.fixture.ts";
import { hub } from "./hub.fixture.ts";
import { questionOf } from "./github.fixture.ts";
import { type Read } from "../../server/sources/run.ts";

const repository = "example/app";
const url = "https://github.com/example/app/pull/200";
const head = sha("a");
const last = { hasNextPage: false, endCursor: null };
const { add, run } = hub();
add(repository, 1, 3);

// What the hub does not know.
const read: Read = async (command, args, ...more) => {
  const [what, how] = args;
  if (what === "issue" && args[2] === "99")
    throw Object.assign(Error("private"), {
      stderr: "GraphQL: Could not resolve to an issue or pull request",
    });
  if (what === "pr" && how === "view")
    return {
      ...{ number: 200, url, title: "Change", state: "OPEN" },
      ...{ baseRefName: "main", mergeCommit: null },
    };
  if (what === "pr" && how === "merge") return "";
  if (how?.includes("/stacks")) return [];
  if (questionOf(args) === "Writers")
    return {
      data: {
        viewer: { login: "owner" },
        repository: {
          visibility: "PUBLIC",
          about: {
            ...{ viewerDidAuthor: true, lastEditedAt: null, editor: null },
            author: { __typename: "User", login: "owner" },
            comments: { nodes: [], pageInfo: last },
            reviews: { nodes: [], pageInfo: last },
          },
        },
      },
    };
  if (questionOf(args) === "Linked")
    return {
      data: {
        repository: {
          issue: {
            url: `https://github.com/example/app/issues/${args.at(-1)!.match(/number: (\d+)/)![1]}`,
            linked: { nodes: [], pageInfo: last },
          },
        },
      },
    };
  if (questionOf(args) === "MergeFacts")
    return {
      data: {
        repository: {
          ...{ mergeCommitAllowed: true, squashMergeAllowed: true },
          ...{ rebaseMergeAllowed: false, deleteBranchOnMerge: false },
          defaultBranchRef: { name: "main" },
          pullRequest: {
            ...{ url, state: "OPEN", title: "Change", headRefOid: head },
            ...{ baseRefName: "main", changedFiles: 1, baseRef: null },
            commits: { totalCount: 1 },
            closingIssuesReferences: { nodes: [] },
          },
        },
      },
    };
  return run(command, args, ...more);
};

export const cases: Cases = {
  tasks: {
    home: { repository, tasks: { tracker: "github" } },
    ...{ id: repository + "#1", missing: repository + "#99", read },
    url: "https://github.com/example/app/issues/1",
  },
  code: {
    ...{ remote: "git@github.com:example/app.git", repository, read },
    ...{ number: 200, branch: "topic-0", head },
  },
};
