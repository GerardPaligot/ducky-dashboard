import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const answer = (login?: string, visibility = "PRIVATE") => ({
  data: {
    viewer: { login: "Sample-Owner" },
    repository: { visibility, owner: login && { login } },
  },
});

// GitHub with this answer about each repository.
function github(said: unknown) {
  const asked: string[][] = [];
  const { readOwner } = sourcesOf(async (_, args) => {
    asked.push(args);
    return said;
  });
  return { asked, readOwner };
}

test("The owner is the one that GitHub gives, also for the old name of a repository", async () => {
  const { asked, readOwner } = github(answer("New-Owner", "PUBLIC"));
  assert.deepEqual(await readOwner("old-owner/app"), {
    ...{ account: "Sample-Owner", owner: "New-Owner" },
    audience: "public",
  });
  assert.ok(asked[0].includes("owner=old-owner"));
  assert.ok(asked[0].includes("name=app"));
});

test("Each question about the owner asks GitHub again", async () => {
  const { asked, readOwner } = github(answer("example"));
  await readOwner("example/app");
  await readOwner("example/app");
  assert.equal(asked.length, 2);
});

test("An answer without an owner, or that says nothing known, is a failure", async () => {
  for (const said of [
    ...[answer(undefined), answer(""), answer("example", "SECRET")],
    ...[{ data: { viewer: { login: "me" }, repository: null } }, {}],
  ])
    await assert.rejects(github(said).readOwner("example/app"));
});
