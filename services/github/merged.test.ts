import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const repository = "example/app";

type Row = [path: string, changeType: string, lines?: number];

const pull = (
  number: number,
  files: Row[],
  // When it was merged, in minutes.
  at = number,
  changedFiles = files.length,
) => ({
  ...{ number, changedFiles },
  mergedAt: new Date(Date.UTC(2026, 0, 1, 0, at)).toISOString(),
  files: {
    nodes: files.map(([path, changeType, lines = 1]) => ({
      ...{ path, changeType, additions: lines, deletions: 1 },
    })),
  },
});

// GitHub with these pull requests, and the complete list of the files of some.
function github(
  nodes: ReturnType<typeof pull>[],
  lists: Record<number, object[]> = {},
) {
  const asked: string[] = [];
  const sources = sourcesOf(async (_, args) => {
    if (args[1] === "graphql") {
      asked.push("list");
      return { data: { repository: { pullRequests: { nodes } } } };
    }
    const [, number, page] = /pulls\/(\d+)\/files\?.*&page=(\d+)$/.exec(
      args.at(-1)!,
    )!;
    asked.push(`#${number} page ${page}`);
    const list = lists[Number(number)];
    if (!list) throw Error("private");
    return list.slice((Number(page) - 1) * 100, Number(page) * 100);
  });
  return { asked, sources };
}

test("Ducky reads the last 50 merged pull requests, the latest merge first, and once for some minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const nodes = Array.from({ length: 60 }, (_, i) =>
    pull(i + 1, [["src/a.ts", "MODIFIED", 4]]),
  );
  const { asked, sources } = github(nodes);
  const { pulls } = await sources.readMergedFiles(repository);
  assert.equal(pulls.length, 50);
  assert.deepEqual([pulls[0].number, pulls[49].number], [60, 11]);
  assert.deepEqual(pulls[0], {
    number: 60,
    files: [{ path: "src/a.ts", status: "changed", lines: 5 }],
  });
  await sources.readMergedFiles(repository);
  assert.deepEqual(asked, ["list"]);
  t.mock.timers.tick(5 * 60_000);
  await sources.readMergedFiles(repository);
  assert.deepEqual(asked, ["list", "list"]);
});

test("Ducky asks for the old path of a renamed file, and for the files that the list leaves out", async () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    ...{ filename: `src/${i}.ts`, status: "modified", changes: 2 },
  }));
  const { asked, sources } = github(
    [
      pull(3, [
        ["gone.ts", "DELETED"],
        ["new.ts", "ADDED"],
      ]),
      pull(2, [["b.ts", "RENAMED"]]),
      pull(1, [["src/0.ts", "MODIFIED"]], 1, 120),
    ],
    {
      1: many,
      2: [
        {
          ...{ filename: "b.ts", status: "renamed", changes: 0 },
          previous_filename: "a.ts",
        },
      ],
    },
  );
  const { pulls } = await sources.readMergedFiles(repository);
  assert.deepEqual(
    pulls[0].files.map((f) => f.status),
    ["removed", "added"],
  );
  assert.deepEqual(pulls[1].files, [
    { path: "b.ts", status: "renamed", previous: "a.ts", lines: 0 },
  ]);
  assert.equal(pulls[2].files.length, 120);
  assert.ok(pulls.every((p) => !p.partial));
  assert.deepEqual(asked.sort(), [
    ...["#1 page 1", "#1 page 2", "#2 page 1", "list"],
  ]);
});

test("A pull request whose files GitHub cuts or does not give is marked", async () => {
  const cut = [{ filename: "a.ts", status: "modified", changes: 2 }];
  const { sources } = github(
    [pull(2, [["a.ts", "MODIFIED"]], 2, 4000), pull(1, [["b.ts", "RENAMED"]])],
    { 2: cut },
  );
  const { pulls } = await sources.readMergedFiles(repository);
  assert.deepEqual(
    pulls.map((p) => [p.files[0].path, p.partial]),
    [
      ["a.ts", true],
      ["b.ts", true],
    ],
  );
});

test("The times of the last merges come with the latest merge first", async () => {
  const { sources } = github([pull(1, [], 5), pull(2, [], 9), pull(3, [], 7)]);
  const found = await sources.readMergedTimes(repository);
  assert.deepEqual(
    found.map((p) => p.number),
    [2, 3, 1],
  );
  assert.equal(found[0].mergedAt, "2026-01-01T00:09:00.000Z");
});

test("A list that GitHub does not give is a failure, and not an empty list", async () => {
  const sources = sourcesOf(async () => {
    throw Error("private");
  });
  await assert.rejects(sources.readMergedFiles(repository));
  await assert.rejects(sources.readMergedTimes(repository));
  await assert.rejects(sources.readStarts(repository, [1]));
});

test("The work of a pull request begins below its first commit, also without a merge", async () => {
  const day = "2026-01-02T00:00:00Z";
  const [merge, start] = ["a".repeat(40), "b".repeat(40)];
  const asked: string[] = [];
  const row = (more: object = {}) => ({
    ...{ mergedAt: day, mergeCommit: { oid: merge } },
    commits: {
      nodes: [
        { commit: { authoredDate: day, parents: { nodes: [{ oid: start }] } } },
      ],
    },
    ...more,
  });
  const sources = sourcesOf(async (_, args) => {
    const query = args.at(-1)!;
    asked.push(query);
    const numbers = [...query.matchAll(/number: (\d+)/g)].map(([, n]) => n);
    return {
      data: {
        repository: Object.fromEntries(
          numbers.map((n) => [
            "p" + n,
            n === "2"
              ? row({ mergedAt: null, mergeCommit: null })
              : n === "3"
                ? null
                : row(),
          ]),
        ),
      },
    };
  });
  const [one, two, ...none] = await sources.readStarts(repository, [1, 2, 3]);
  assert.deepEqual(one, {
    ...{ number: 1, mergedAt: day, commit: merge, start, startedAt: day },
  });
  assert.deepEqual(
    [two.mergedAt, two.commit, two.start],
    [undefined, undefined, start],
  );
  assert.equal(none.length, 0);
  const many = Array.from({ length: 61 }, (_, i) => i + 10);
  assert.equal((await sources.readStarts(repository, many)).length, 61);
  assert.equal(asked.length, 3);
  assert.deepEqual(await sources.readStarts(repository, []), []);
  assert.equal(asked.length, 3);
});
