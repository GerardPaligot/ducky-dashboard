import "../../testing/setup.ts";
import "../../server/fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const id = "example/app#3";

const row = {
  ...{ title: "Read the tabs", body: "Why do they stay?", state: "OPEN" },
  ...{ url: "https://github.com/Example/App/issues/3", stateReason: "" },
};

test("Ducky reads an issue again before it completes it", async () => {
  let answer: object = row;
  const { readTaskToClose } = sourcesOf(async () => answer);
  const first = await readTaskToClose(id);
  assert.deepEqual([first.open, first.reopened], [true, false]);
  answer = { ...row, body: "Another question." };
  assert.notEqual((await readTaskToClose(id)).digest, first.digest);
  answer = { ...row, stateReason: "REOPENED" };
  assert.equal((await readTaskToClose(id)).reopened, true);
  answer = { ...row, state: "CLOSED", stateReason: "COMPLETED" };
  assert.equal((await readTaskToClose(id)).open, false);
  // An issue that moved, or a pull request with this number.
  for (const url of ["issues/4", "pull/3"]) {
    answer = { ...row, url: "https://github.com/example/app/" + url };
    await assert.rejects(readTaskToClose(id));
  }
});

test("Only the comment and the end of the issue are written", async () => {
  const asked: string[][] = [];
  const url = "https://github.com/example/app/issues/3#issuecomment-1";
  const { closeTask, commentTask } = sourcesOf(async (command, args) => {
    asked.push([command, ...args]);
    return { html_url: url };
  });
  assert.equal(await commentTask(id, "@notes.txt"), url);
  await closeTask(id);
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
    await assert.rejects(closeTask(wrong));
  assert.equal(asked.length, 2);
});

test("The comments of an issue are read to the last page, or not at all", async () => {
  const comment = (n: number) => ({
    ...{ html_url: "https://github.com/c/" + n, body: "Text " + n },
    ...{ created_at: "2030-01-01T00:00:00Z", user: { login: "owner" } },
  });
  let pages = 2;
  const { readTaskComments } = sourcesOf(async (_, args) => {
    const page = Number(/[?&]page=(\d+)/.exec(args[1])![1]);
    return Array.from({ length: page < pages ? 100 : 1 }, (_, i) =>
      comment(page * 100 + i),
    );
  });
  const since = "2030-01-01T00:00:00.000Z";
  const found = await readTaskComments(id, since);
  assert.equal(found.length, 101);
  assert.equal(found[100].by, "owner");
  pages = 99;
  await assert.rejects(readTaskComments(id, since));
});
