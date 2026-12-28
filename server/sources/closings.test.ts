import "../../testing/setup.ts";
import "../fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "./sources.fixture.ts";

const id = "example/app#3";

const row = {
  ...{ title: "Read the tabs", body: "Why do they stay?", state: "OPEN" },
  ...{ url: "https://github.com/Example/App/issues/3", stateReason: "" },
};

test("Ducky reads an issue again before it completes it", async () => {
  let answer: object = row;
  const { readIssueState } = sourcesOf(async () => answer);
  const first = await readIssueState(id);
  assert.deepEqual([first.open, first.reopened], [true, false]);
  answer = { ...row, body: "Another question." };
  assert.notEqual((await readIssueState(id)).digest, first.digest);
  answer = { ...row, stateReason: "REOPENED" };
  assert.equal((await readIssueState(id)).reopened, true);
  answer = { ...row, state: "CLOSED", stateReason: "COMPLETED" };
  assert.equal((await readIssueState(id)).open, false);
  // An issue that moved, or a pull request with this number.
  for (const url of ["issues/4", "pull/3"]) {
    answer = { ...row, url: "https://github.com/example/app/" + url };
    await assert.rejects(readIssueState(id));
  }
});

test("Only the comment and the end of the issue are written", async () => {
  const asked: string[][] = [];
  const url = "https://github.com/example/app/issues/3#issuecomment-1";
  const { closeIssue, commentIssue } = sourcesOf(async (command, args) => {
    asked.push([command, ...args]);
    return { html_url: url };
  });
  assert.equal(await commentIssue(id, "@notes.txt"), url);
  await closeIssue(id);
  assert.deepEqual(asked, [
    [
      ...[
        "gh",
        "api",
        "--method",
        "POST",
        "repos/example/app/issues/3/comments",
      ],
      ...["-f", "body=@notes.txt"],
    ],
    [
      ...["gh", "api", "--method", "PATCH", "repos/example/app/issues/3"],
      ...["-f", "state=closed", "-f", "state_reason=completed"],
    ],
  ]);
  for (const wrong of ["42", "example/app", "example/../x#1", "example/app#x"])
    await assert.rejects(closeIssue(wrong));
  assert.equal(asked.length, 2);
});

test("The comments of an issue are read to the last page, or not at all", async () => {
  const comment = (n: number) => ({
    ...{ html_url: "https://github.com/c/" + n, body: "Text " + n },
    ...{ created_at: "2030-01-01T00:00:00Z", user: { login: "owner" } },
  });
  let pages = 2;
  const { readIssueComments } = sourcesOf(async (_, args) => {
    const page = Number(/[?&]page=(\d+)/.exec(args[1])![1]);
    return Array.from({ length: page < pages ? 100 : 1 }, (_, i) =>
      comment(page * 100 + i),
    );
  });
  const since = "2030-01-01T00:00:00.000Z";
  const found = await readIssueComments(id, since);
  assert.equal(found.length, 101);
  assert.equal(found[100].by, "owner");
  pages = 99;
  await assert.rejects(readIssueComments(id, since));
});
