import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const repository = "example/app";

const mine = { viewerDidAuthor: true, lastEditedAt: null, editor: null };
const foreign = { ...mine, viewerDidAuthor: false };
const editedBy = (login?: string) => ({
  ...{ ...mine, lastEditedAt: "2026-01-01T00:00:00Z" },
  editor: login ? { login } : null,
});

const page = (nodes: object[] = [], endCursor: string | null = null) => ({
  nodes,
  pageInfo: { hasNextPage: !!endCursor, endCursor },
});

const review = (...comments: object[]) => ({
  ...mine,
  comments: { totalCount: comments.length, nodes: comments },
});

// GitHub gives these answers, one after the other.
const github = (...answers: object[]) => hub("PUBLIC", ...answers);

function hub(visibility: string, ...answers: object[]) {
  const queries: string[] = [];
  const sources = sourcesOf(async (_, args) => {
    queries.push(args.at(-1)!);
    const about = answers.shift();
    if (!about) throw Error("private");
    return {
      data: {
        viewer: { login: "Sample-Owner" },
        repository: { visibility, about },
      },
    };
  });
  return { queries, ...sources };
}

const pull = (more: object = {}) => ({
  ...{ ...mine, comments: page(), reviews: page() },
  ...more,
});

test("Everything on a pull request is from the owner, or somebody else wrote there", async () => {
  const cases: [string, object, boolean][] = [
    ["nothing else", {}, true],
    [
      "own texts",
      {
        comments: page([mine, editedBy("sample-owner")]),
        reviews: page([review(mine, mine)]),
      },
      true,
    ],
    ["a comment", { comments: page([mine, foreign]) }, false],
    ["a review", { reviews: page([{ ...review(), ...foreign }]) }, false],
    ["a comment of a review", { reviews: page([review(foreign)]) }, false],
    ["a comment that changed", { comments: page([editedBy("eve")]) }, false],
    ["a change of nobody known", { comments: page([editedBy()]) }, false],
    ["its description", editedBy("eve"), false],
  ];
  for (const [name, more, own] of cases)
    assert.equal(await github(pull(more)).wrotePull(repository, 7), own, name);
});

const by = (login: string, association: string, type = "User") => ({
  ...foreign,
  ...{ author: { __typename: type, login }, authorAssociation: association },
});
const owner = { ...by("Sample-Owner", "OWNER"), viewerDidAuthor: true };
const member = by("ada", "MEMBER");
const stranger = by("eve", "NONE");
const changedBy = (text: object, login?: string, type = "User") => ({
  ...{ ...text, lastEditedAt: "2026-01-01T00:00:00Z" },
  editor: login ? { __typename: type, login } : null,
});

test("A text of somebody outside of the project is found wherever it is", async () => {
  const of = (...comments: object[]) => ({ comments: page(comments) });
  const cases: [string, object, boolean][] = [
    ["only the owner and the team", of(owner, member), false],
    ["a stranger", of(stranger), true],
    ["a contributor", of(by("eve", "CONTRIBUTOR")), true],
    ["a bot", of(by("helper", "MEMBER", "Bot")), true],
    ["a deleted author", of({ ...member, author: null }), true],
    [
      "an author without a role",
      of({ ...member, authorAssociation: null }),
      true,
    ],
    ["a change of the owner", of(changedBy(member, "sample-owner")), false],
    [
      "a change of the owner, who wrote nothing",
      changedBy(member, "sample-owner"),
      false,
    ],
    ["a change of its author", of(changedBy(member, "ada")), false],
    ["a change of a known member", of(changedBy(owner, "Ada"), member), false],
    ["a change of somebody unknown", of(changedBy(owner, "bob")), true],
    ["a change of a bot", of(member, changedBy(owner, "ada", "Bot")), true],
    ["a change of a deleted account", of(changedBy(owner)), true],
    ["its description", stranger, true],
    ["a review", { reviews: page([{ ...review(), ...stranger }]) }, true],
    [
      "a comment of a review",
      { reviews: page([{ ...review(stranger), ...owner }]) },
      true,
    ],
  ];
  const all = (more: object) => ({ ...pull(), ...owner, ...more });
  for (const [name, more, found] of cases) {
    const isOutside = (visibility: string) =>
      hub(visibility, all(more)).pullHasOutside(repository, 7);
    assert.equal(await isOutside("PUBLIC"), found, name);
    assert.equal(await isOutside("PRIVATE"), false, name);
  }
});

test("Who is outside is asked on every page, or nobody can tell", async () => {
  const issue = (comments: object) => ({ ...owner, comments });
  const two = github(issue(page([owner], "next")), issue(page([stranger])));
  assert.equal(await two.taskHasOutside("example/app#12"), true);
  assert.match(two.queries[1], /after: "next"/);
  const cut = github(issue(page([owner], "next")));
  await assert.rejects(cut.taskHasOutside("example/app#12"));
  const many = { totalCount: 101, nodes: [owner] };
  const long = {
    ...pull(),
    ...owner,
    reviews: page([{ ...owner, comments: many }]),
  };
  await assert.rejects(github(long).pullHasOutside(repository, 7));
  await assert.rejects(github().pullHasOutside(repository, 7));
});

test("An issue is from the owner with all its comments, or it is not", async () => {
  const issue = (more: object = {}) => ({
    ...{ ...mine, comments: page() },
    ...more,
  });
  const own = github(issue({ comments: page([mine]) }));
  assert.equal(await own.wroteTask("example/app#12"), true);
  assert.match(own.queries[0], /issue\(number: 12\)/);
  assert.doesNotMatch(own.queries[0], /reviews/);
  for (const more of [foreign, { comments: page([foreign]) }])
    assert.equal(await github(issue(more)).wroteTask("example/app#12"), false);
});

test("Ducky reads every page, and only of the lists that have more", async () => {
  const w = github(
    pull({ comments: page([mine], "next") }),
    { ...mine, comments: page([mine], "last") },
    { ...mine, comments: page([foreign]) },
  );
  assert.equal(await w.wrotePull(repository, 7), false);
  assert.match(w.queries[0], /reviews\(first: 100\)/);
  assert.match(w.queries[1], /comments\(first: 100, after: "next"\)/);
  assert.doesNotMatch(w.queries[1], /reviews/);
  assert.match(w.queries[2], /after: "last"/);
});

test("Without all the texts, Ducky cannot tell who wrote them", async () => {
  const many = { ...mine, comments: { totalCount: 101, nodes: [mine] } };
  const cases = [
    pull({ reviews: page([many]) }),
    pull({ comments: { ...page(), pageInfo: { hasNextPage: true } } }),
    pull({ reviews: undefined }),
  ];
  for (const about of cases)
    await assert.rejects(github(about).wrotePull(repository, 7));
  // The second page has no answer.
  const cut = github(pull({ comments: page([mine], "next") }));
  await assert.rejects(cut.wrotePull(repository, 7));
  await assert.rejects(github().wroteTask("example/app#12"));
  await assert.rejects(github(pull()).wrotePull("not a repository", 7));
});

test("An Asana task is from the owner with its whole history, or it is not", async () => {
  const by = (gid?: string) => ({ created_by: gid ? { gid } : null });
  const asana = (task: object, history?: object[]) =>
    sourcesOf(async (_, [topic, , , id]) => {
      if (topic === "users") return { data: { gid: "1" } };
      if (topic === "tasks") return { data: { gid: id, ...task } };
      if (!history) throw Error("private");
      return { data: history };
    }).wroteTask("42");
  assert.equal(await asana(by("1"), [by("1")]), true);
  assert.equal(await asana(by("2"), []), false);
  assert.equal(await asana(by(), []), false);
  assert.equal(await asana(by("1"), [by("1"), by("2")]), false);
  await assert.rejects(asana(by("1")));
  await assert.rejects(asana({ ...by("1"), gid: "43" }, []));
});
