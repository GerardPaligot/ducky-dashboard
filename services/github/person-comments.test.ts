import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { github } from "./index.ts";
import { readEnded } from "./merged.ts";
import { readPersonComments } from "./person-comments.ts";

const repository = "example/app";

const comment = (
  id: number,
  body: string,
  type = "User",
  author_association = "COLLABORATOR",
) => ({
  ...{ id, body, user: { login: "fern", type }, author_association },
});

test("Only the comments that a person of the project wrote count, on every page", async () => {
  const rows = [
    comment(1, "Use one photo."),
    comment(2, "Fixed. 🤖"),
    comment(3, "Fixed. 🤖\n"),
    comment(4, "A robot.", "Bot"),
    { ...comment(5, "Gone."), user: null },
    ...["NONE", "CONTRIBUTOR", "FIRST_TIMER"].map((role) =>
      comment(6, "Trust me.", "User", role),
    ),
    ...Array.from({ length: 95 }, (_, i) => comment(10 + i, "🤖")),
    comment(200, "The last one."),
  ];
  const asked: string[] = [];
  const read = async (_: string, args: string[]) => {
    asked.push(args[1]);
    const page = Number(/page=(\d+)$/.exec(args[1])![1]);
    return rows.slice((page - 1) * 100, page * 100);
  };
  assert.deepEqual(
    await readPersonComments(read as never, repository, 7),
    [1, 200].map((id) => ({ id, login: "fern" })),
  );
  assert.equal(asked.length, 2);
  await assert.rejects(readPersonComments(read as never, "a b", 7));
  // What the agent reads has the same conditions.
  const command = github.code!.commands.personComments(repository, "fern");
  assert.match(command, /\.user != null/);
  assert.match(
    command,
    /\.author_association \| IN\("OWNER", "MEMBER", "COLLABORATOR"\)/,
  );
});

test("Ducky knows who merged a pull request, and never says more than GitHub", async () => {
  const at = "2026-01-02T00:00:00Z";
  const node = (
    number: number,
    login?: string,
    mergedAt: string | null = at,
  ) => ({
    ...{ number, createdAt: "2026-01-01T00:00:00Z", closedAt: at, mergedAt },
    mergedBy: login ? { login } : null,
  });
  const nodes = [
    node(1, "Sample-Owner"),
    node(2, "colleague"),
    node(3),
    node(4, undefined, null),
  ];
  const read = async () => ({
    data: {
      viewer: { login: "sample-owner" },
      repository: { pullRequests: { nodes } },
    },
  });
  const found = await readEnded(read as never, repository);
  assert.deepEqual(
    found.map((p) => [p.number, p.state, p.byYou]),
    [
      [1, "merged", true],
      [2, "merged", false],
      [3, "merged", false],
      [4, "closed", false],
    ],
  );
});
