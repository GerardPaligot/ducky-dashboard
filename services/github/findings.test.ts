import "../../testing/setup.ts";
import "../../server/fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findingMark, markerOf, partMark } from "../../shared/marker.ts";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

type Comment = [body: string, mine?: boolean];

let id = 5_000_000_000;

const thread = (isResolved: boolean, comments: Comment[], totalCount = 0) => ({
  isResolved,
  comments: {
    totalCount: totalCount || comments.length,
    nodes: comments.map(([body, viewerDidAuthor = true]) => ({
      // GitHub sends an ID that can be too long for a number as text.
      fullDatabaseId: String(id++),
      createdAt: "2026-03-01T10:00:00Z",
      viewerDidAuthor,
      body,
    })),
  },
});

const once = {
  ...{ state: "OPEN", mergedAt: null, title: "fix(app): close the panel" },
  ...{
    additions: 7,
    deletions: 3,
    changedFiles: 2,
    baseRefOid: "d".repeat(40),
  },
  reviews: { nodes: [] as object[] },
};

const page = (
  nodes: ReturnType<typeof thread>[],
  endCursor: string | null = null,
  headRefOid = "a".repeat(40),
) => ({
  data: {
    repository: {
      pullRequest: {
        ...once,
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
    ...{ body, viewerDidAuthor, commit: { oid }, fullDatabaseId: "9" },
    submittedAt: "2026-03-01T10:00:00Z",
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

test("reads which launch wrote each finding, and what fixed it", async () => {
  const [one, two] = ["1", "2"].map(
    (n) => n.repeat(8) + "-1111-4111-8111-111111111111",
  );
  const sha = "c".repeat(40);
  id = 5_000_000_000;
  const answer = page([
    thread(true, [
      [`fix(app): close it ${markerOf(one)} 🤖`],
      ["Not worth it 🤖"],
      [`Fixed in ${sha.slice(0, 9)} 🤖`],
    ]),
    // A secret that nobody replaced yet.
    thread(false, [
      [`fix(security): remove the key ${markerOf(two)} 🤖`],
      [`Fixed in ${sha} 🤖`],
    ]),
    // Only the robot says what fixed a finding.
    thread(false, [
      [`test(app): cover it ${markerOf(two)} 🤖`],
      ["Fixed in abcdef1"],
    ]),
    thread(false, [["fix: without a mark 🤖"]]),
  ]);
  Object.assign(answer.data.repository.pullRequest, {
    ...{ state: "MERGED", mergedAt: "2026-03-02T10:00:00Z" },
    reviews: {
      nodes: [
        {
          ...{ fullDatabaseId: "9", submittedAt: "2026-03-01T10:00:00Z" },
          ...{ viewerDidAuthor: true, commit: { oid: sha } },
          body: `fix: first ${markerOf(one)} 🤖\nfix: second ${markerOf(one)} 🤖`,
        },
      ],
    },
  });
  const { readFindings } = sourcesOf(async () => answer);
  const found = await readFindings("example/app", 7, "", quiet);
  assert.deepEqual(
    found.threads.map((t) => [t.launch, t.fix]),
    [
      [one, sha.slice(0, 9)],
      [two, sha],
      [two, undefined],
      [undefined, undefined],
    ],
  );
  assert.deepEqual(
    found.texts?.map((t) => [t.id, t.launch]),
    [
      ["9.1", one],
      ["9.2", one],
    ],
  );
  assert.deepEqual(found.pull, {
    ...{ state: "MERGED", mergedAt: "2026-03-02T10:00:00Z", type: "fix" },
    ...{ lines: 10, files: 2, base: "d".repeat(40) },
  });
  assert.doesNotMatch(JSON.stringify(found), /close it|cover it|second|panel/);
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

test("reads the number, the kind, the part and the commit of a finding, and no text", async () => {
  const launch = "11111111-1111-4111-8111-111111111111";
  const sha = "c".repeat(40);
  const answer = page([
    thread(false, [
      [
        `fix: close it ${findingMark(launch, 1, "bug")}${partMark("architecture")} 🤖`,
      ],
    ]),
  ]);
  Object.assign(answer.data.repository.pullRequest, {
    reviews: {
      nodes: [
        {
          ...{ fullDatabaseId: "9", submittedAt: "2026-03-01T10:00:00Z" },
          ...{ viewerDidAuthor: true, commit: { oid: sha } },
          body: `style: rename it ${findingMark(launch, 2, "improvement")}${partMark("simplicity")} 🤖\nfix: old ${markerOf(launch)} 🤖`,
        },
      ],
    },
  });
  const { readFindings } = sourcesOf(async () => answer);
  const found = await readFindings("example/app", 7, "", quiet);
  assert.deepEqual(
    found.threads.map((t) => [t.launch, t.number, t.kind, t.part]),
    [[launch, 1, "bug", "architecture"]],
  );
  assert.deepEqual(
    found.texts!.map((t) => [
      ...[t.id, t.launch, t.number, t.kind, t.part, t.commit],
    ]),
    [
      ["9.1", launch, 2, "improvement", "simplicity", sha],
      ["9.2", launch, undefined, undefined, undefined, sha],
    ],
  );
  assert.doesNotMatch(JSON.stringify(found), /close it|rename it|old/);
});
