import "../../testing/setup.ts";
import "../../server/fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { githubAnswer } from "./github.fixture.ts";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const commit = "c".repeat(40);

test("Reading a merge asks GitHub each time and refuses another repository", async () => {
  let row: object = {
    number: 7,
    url: "https://github.com/Example/App/pull/7",
    title: "Change",
    state: "MERGED",
    baseRefName: "main",
    mergeCommit: { oid: commit },
  };
  let reads = 0;
  const { readMerge } = sourcesOf(async () => {
    reads++;
    return row;
  });
  const merged = { title: "Change", state: "MERGED", base: "main", commit };
  assert.deepEqual(await readMerge("example/app", 7), merged);
  row = { ...row, state: "OPEN", mergeCommit: null };
  assert.equal((await readMerge("example/app", 7)).state, "OPEN");
  assert.equal(reads, 2);
  await assert.rejects(readMerge("example/other", 7));
  row = { ...row, state: "SURPRISE" };
  await assert.rejects(readMerge("example/app", 7));
});

test("Only an issue closed as completed counts as finished work", async () => {
  const read = async (state: string, stateReason: string | null) => {
    const { readTaskDetail } = sourcesOf(async (_, args) =>
      args[1] === "user"
        ? { login: "owner" }
        : githubAnswer(args, {
            issues: [
              {
                ...{ number: 3, title: "Issue", state, stateReason },
                url: "https://github.com/example/app/issues/3",
                author: { login: "owner" },
              },
            ],
          }),
    );
    const task = await readTaskDetail("example/app#3");
    return [task.completed, !!task.abandoned];
  };
  assert.deepEqual(await read("OPEN", ""), [false, false]);
  assert.deepEqual(await read("OPEN", "REOPENED"), [false, false]);
  assert.deepEqual(await read("CLOSED", "COMPLETED"), [true, false]);
  assert.deepEqual(await read("CLOSED", "NOT_PLANNED"), [true, true]);
  assert.deepEqual(await read("CLOSED", "DUPLICATE"), [true, true]);
  assert.deepEqual(await read("CLOSED", null), [true, true]);
});
