import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFindIssue, readLinkedPulls } from "./issues.ts";

test("Issues that are wanted together share a request, and a missing one does not hide the others", async () => {
  let requests = 0;
  // What `gh` prints when GitHub does not have one of the numbers.
  const find = createFindIssue(async () => {
    requests++;
    const issue = {
      ...{ number: 1, title: "Invented", state: "OPEN", body: "" },
      url: "https://github.com/example/app/issues/1",
      updatedAt: "2026-01-01T00:00:00Z",
      author: null,
      assignees: { nodes: [] },
      closedByPullRequestsReferences: { nodes: [] },
    };
    throw Object.assign(Error("private"), {
      stderr: "Could not resolve to an Issue with the number of 2.",
      stdout: JSON.stringify({
        data: {
          repository: {
            ...{ hasIssuesEnabled: true, i0: issue, i1: null },
          },
        },
        errors: [{ type: "NOT_FOUND", path: ["repository", "i1"] }],
      }),
    });
  });
  const [one, two] = await Promise.all([
    find("example/app#1"),
    find("example/app#2"),
  ]);
  assert.equal(one?.title, "Invented");
  assert.equal(two, undefined);
  assert.equal(requests, 1);
});

test("Every pull request of an issue is read, in any state and on every page", async () => {
  const queries: string[] = [];
  const url = (number: number) =>
    `https://github.com/example/app/pull/${number}`;
  const answers = (issueUrl: string) => {
    const pages = [[1, 2], [3]];
    return async (_: string, args: string[]) => {
      queries.push(args.at(-1)!);
      const nodes = pages.shift()!.map((number) => ({ url: url(number) }));
      const pageInfo = {
        hasNextPage: pages.length > 0,
        endCursor: pages.length ? "next" : null,
      };
      const issue = { url: issueUrl, linked: { nodes, pageInfo } };
      return { data: { repository: { issue } } };
    };
  };
  const own = "https://github.com/example/app/issues/12";
  assert.deepEqual(
    await readLinkedPulls(answers(own), "example/app#12"),
    [1, 2, 3].map(url),
  );
  // GitHub gives the closed ones only with it.
  for (const query of queries) assert.match(query, /includeClosedPrs: true/);
  assert.match(queries[1], /after: "next"/);
  // A moved issue answers with its new address.
  await assert.rejects(
    readLinkedPulls(answers(own.replace("app", "other")), "example/app#12"),
  );
  const asked = queries.length;
  for (const id of ["example/app#1)", "example#12", "example/app"])
    await assert.rejects(readLinkedPulls(answers(own), id), /Invalid issue/);
  assert.equal(queries.length, asked);
  // Without the place of the next page, the list is not whole.
  const pages = [true, false].map((hasNextPage) => ({
    ...{ nodes: [], pageInfo: { hasNextPage, endCursor: null } },
  }));
  const cut = async () => ({
    data: { repository: { issue: { url: own, linked: pages.shift() } } },
  });
  await assert.rejects(readLinkedPulls(cut, "example/app#12"), /Incomplete/);
});
