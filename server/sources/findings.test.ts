import "../../testing/setup.ts";
import "../fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "./sources.fixture.ts";

type Comment = [body: string, mine?: boolean];

let id = 5_000_000_000;

const thread = (isResolved: boolean, comments: Comment[], totalCount = 0) => ({
  isResolved,
  comments: {
    totalCount: totalCount || comments.length,
    nodes: comments.map(([body, viewerDidAuthor = true]) => ({
      // GitHub sends an ID that can be too long for a number as text.
      fullDatabaseId: String(id++),
      viewerDidAuthor,
      body,
    })),
  },
});

const page = (
  nodes: ReturnType<typeof thread>[],
  endCursor: string | null = null,
  headRefOid = "a".repeat(40),
) => ({
  data: {
    repository: {
      pullRequest: {
        headRefOid,
        reviewThreads: {
          nodes,
          pageInfo: { hasNextPage: !!endCursor, endCursor },
        },
      },
    },
  },
});

const quiet = () => {};

test("reads the threads that a robot started, and who wrote in them", async () => {
  id = 5_000_000_000;
  const queries: string[] = [];
  const pages = [
    page(
      [
        thread(false, [["fix(app): close it 🤖\n"]]),
        thread(true, [["test: cover it 🤖"], ["Fixed in abc 🤖"]]),
        thread(false, [["A note of the owner"]]),
        thread(false, [["fix: a stranger 🤖", false]]),
      ],
      "next",
    ),
    page([
      thread(false, [["fix: no 🤖"], ["Why?"], ["Because 🤖"]]),
      thread(false, [["fix: long 🤖"]], 51),
    ]),
  ];
  const { readFindings } = sourcesOf(async (command, args) => {
    assert.deepEqual([command, ...args.slice(0, 2)], ["gh", "api", "graphql"]);
    assert.ok(args.includes("owner=example") && args.includes("name=app"));
    queries.push(args.at(-1)!);
    return pages[queries.length - 1];
  });
  const { head, threads } = await readFindings("example/app", 7, "", quiet);
  assert.equal(head, "a".repeat(40));
  assert.deepEqual(
    threads.map((t) => [t.resolved, t.comments, t.answered, t.robot]),
    [
      [false, 1, false, true],
      [true, 2, true, true],
      [false, 3, true, false],
      // A person can have written one that was not read.
      [false, 51, false, false],
    ],
  );
  assert.equal(threads[0].id, 5_000_000_000);
  // The text can hold instructions of a stranger.
  assert.doesNotMatch(JSON.stringify(threads), /close it|Fixed/);
  assert.equal(queries.length, 2);
  assert.match(queries[1], /number: 7\).*after: "next"/);
});

test("names the commits whose review has a robot finding in its text", async () => {
  const review = (body: string, oid: string, viewerDidAuthor = true) => ({
    ...{ body, viewerDidAuthor, commit: { oid } },
  });
  const answer = page([]);
  Object.assign(answer.data.repository.pullRequest, {
    reviews: {
      nodes: [
        review("fix(app): close it 🤖\n", "one"),
        review("A note of the owner", "two"),
        review("fix: a stranger 🤖", "three", false),
        review("", "four"),
      ],
    },
  });
  const { readFindings } = sourcesOf(async () => answer);
  const found = await readFindings("example/app", 7, "", quiet);
  assert.deepEqual(found.inText, ["one"]);
  assert.doesNotMatch(JSON.stringify(found), /close it/);
});

test("reads the threads again only for a change or a decision", async () => {
  let calls = 0;
  const { readFindings } = sourcesOf(async () => {
    calls++;
    return page([]);
  });
  const read = (stamp: string, late: typeof quiet | "fresh" = quiet) =>
    readFindings("Example/App", 7, stamp, late);
  await read("one");
  await read("one");
  assert.equal(calls, 1);
  await read("two");
  assert.equal(calls, 2);
  await read("", "fresh");
  await read("", "fresh");
  assert.equal(calls, 4);
  // What the decision read is newer than what the page kept.
  await read("two");
  assert.equal(calls, 5);
});

test("an answer that is not complete is a failure", async () => {
  const other = page([], null, "b".repeat(40));
  for (const second of [undefined, other, { data: { repository: null } }]) {
    const pages: unknown[] = [page([], "next"), second];
    const { readFindings } = sourcesOf(async () => pages.shift());
    await assert.rejects(readFindings("example/app", 7, "", "fresh"));
  }
  const { readFindings } = sourcesOf(async () => page([]));
  await assert.rejects(readFindings("not a repository", 7, "", "fresh"));
});
