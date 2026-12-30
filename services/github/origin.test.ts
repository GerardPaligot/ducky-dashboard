import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";
import { fromOutside } from "../../shared/outside.ts";
import { githubAnswer, type Rows } from "./github.fixture.ts";
import { issueAnswer, toTask } from "./issues.ts";

const id = "example/app#4";

const issue = (more: object = {}) => ({
  ...{ number: 4, title: "Add a map", body: "Text", assignees: [] },
  url: "https://github.com/example/app/issues/4",
  ...{ author: { login: "eve" }, authorAssociation: "NONE" },
  ...more,
});

// GitHub with this issue. `me` is undefined when the account cannot be read.
function github(
  more: object = {},
  { me = "owner", ...rows }: Rows & { me?: string } = {},
  known = true,
) {
  const asked: string[] = [];
  const sources = sourcesOf(async (_, args) => {
    asked.push(args.join(" "));
    if (args[1] === "user") {
      if (!known) throw Error("private");
      return { login: me };
    }
    if (args[0] === "issue") return { state: "OPEN", ...issue(more) };
    return githubAnswer(args, { issues: [issue(more)], ...rows });
  });
  return { asked, ...sources };
}

const read = async (...given: Parameters<typeof github>) => {
  const origin = await github(...given).readOrigin(id);
  assert.ok(origin !== "inside");
  return origin;
};

test("What an author is for a repository", async () => {
  const cases: [string, object, string][] = [
    ["an owner", { authorAssociation: "OWNER" }, "team"],
    ["a member", { authorAssociation: "MEMBER" }, "team"],
    ["a collaborator", { authorAssociation: "COLLABORATOR" }, "team"],
    ...[
      ...["CONTRIBUTOR", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR"],
      ...["MANNEQUIN", "NONE"],
    ].map((role): [string, object, string] => [
      role,
      { authorAssociation: role },
      "stranger",
    ]),
    ["nobody says it", { authorAssociation: null }, "unknown"],
    ["the author is gone", { author: null }, "unknown"],
    [
      "a bot of the project",
      {
        author: { __typename: "Bot", login: "helper" },
        authorAssociation: "MEMBER",
      },
      "bot",
    ],
    // The repository is of somebody else, where the owner has no role.
    ["this account", { author: { login: "Owner" } }, "owner"],
  ];
  for (const [name, more, expected] of cases)
    assert.equal((await read(more)).standing, expected, name);
  assert.equal((await read({ author: null })).author, "ghost");
  // Without the account of the owner, their own issue has only its association.
  const unread = await read({ author: { login: "owner" } }, {}, false);
  assert.equal(unread.standing, "stranger");
});

test("Everybody can write in a repository that is not known as private", async () => {
  for (const [visibility, open, outside] of [
    ["PUBLIC", true, true],
    ["PRIVATE", false, false],
    ["INTERNAL", false, false],
    [null, undefined, true],
    ["SOMETHING", undefined, true],
  ] as const) {
    const found = await read({}, { visibility });
    assert.deepEqual([found.open, fromOutside(found)], [open, outside]);
  }
});

test("The text is the one of now, and a missing or moved issue is not there", async () => {
  const editedAt = "2026-02-01T00:00:00Z";
  const hub = github({ lastEditedAt: editedAt });
  const origin = await hub.readOrigin(id);
  assert.ok(origin !== "inside");
  assert.deepEqual(
    [origin.title, origin.body, origin.editedAt],
    ["Add a map", "Text", editedAt],
  );
  const before = hub.asked.length;
  await hub.readOrigin(id);
  assert.ok(hub.asked.length > before);
  await assert.rejects(hub.readOrigin("example/app#5"), { status: 404 });
  const moved = github({ url: "https://github.com/example/new/issues/4" });
  await assert.rejects(moved.readOrigin(id), { status: 404 });
});

test("The lists and one task say that it is from outside", async () => {
  const project = {
    ...{ repository: "example/app", tasks: { tracker: "github" } },
  };
  const outsideIn = async (...given: Parameters<typeof github>) => {
    const hub = github(...given);
    const { tasks } = await hub.readProjectSources(
      ...([project.tasks, project.repository] as const),
      [],
      { prNumbers: [], branches: [] },
      false,
    );
    const alone = await hub.readTaskDetail(id, project.repository);
    assert.deepEqual(alone.outside, tasks[0].outside);
    return tasks[0].outside;
  };
  assert.deepEqual(await outsideIn(), {});
  assert.deepEqual(await outsideIn({ lastEditedAt: "2026" }), {
    editedAt: "2026",
  });
  assert.deepEqual(await outsideIn({ authorAssociation: null }), {});
  assert.deepEqual(
    await outsideIn({
      author: { __typename: "Bot", login: "helper" },
      authorAssociation: "MEMBER",
    }),
    {},
  );
  assert.equal(await outsideIn({}, { visibility: "PRIVATE" }), undefined);
  assert.equal(await outsideIn({ authorAssociation: "MEMBER" }), undefined);
  assert.equal(await outsideIn({ author: { login: "owner" } }), undefined);
});

test("An issue that only an agent links says it too, and one request reads it", async () => {
  const hub = github({ lastEditedAt: "2026" });
  const { tasks } = await hub.readSources([id]);
  const [task] = tasks.filter((t) => t.id === id);
  assert.equal(task.linkedOnly, true);
  assert.deepEqual(task.outside, { editedAt: "2026" });
  const about = () => hub.asked.filter((a) => !/^api user/.test(a)).length;
  const before = about();
  const { digest, outside } = await hub.readTaskDetail(id);
  assert.ok(digest);
  assert.deepEqual(outside, { editedAt: "2026" });
  assert.equal(about(), before + 1);
});

test("An answer that was kept before says nothing about the author", () => {
  const { rows } = issueAnswer.parse({
    rows: [{ ...issue(), state: "OPEN" }],
    partial: false,
  });
  assert.equal(toTask(rows[0], "example/app", "owner").outside, undefined);
});
