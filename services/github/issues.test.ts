import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFindIssue } from "./issues.ts";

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
