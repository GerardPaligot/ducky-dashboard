import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { link } from "../prepared.fixture.ts";
import { world, type World } from "../workflows.fixture.ts";
import { withServices } from "../../shared/services.ts";

const starred = async (w: World) => (await w.read()).starred;

const star = async (w: World, projectId: string, starred = true) =>
  assert.equal((await w.post("stars", { projectId, starred })).status, 200);

test("A star lasts after a restart, until the owner removes it", async (t) => {
  const w = await world(t);
  assert.deepEqual(await starred(w), []);
  // A second device can ask the same.
  for (const _ of [1, 2]) await star(w, w.project.id);
  assert.deepEqual(await starred(w), [w.project.id]);
  await w.restart();
  assert.deepEqual(await starred(w), [w.project.id]);
  for (const _ of [1, 2]) await star(w, w.project.id, false);
  assert.deepEqual(await starred(w), []);
  await w.restart();
  assert.deepEqual(await starred(w), []);
});

test("A folder that leaves Ducky takes the stars of its projects, and no other", async (t) => {
  const w = await world(t);
  const other = await w.addProject();
  const [second] = link(w.dbPath, [
    withServices({
      ...{ name: "Second", repository: "example/app", sourceId: w.root },
      ...{ workspaceId: w.root + "/second", workspaceName: "Second" },
      tasks: { tracker: "asana", kind: "project", id: "1" },
    }),
  ]);
  for (const { id } of [w.project, second, other]) await star(w, id);
  assert.equal((await starred(w))?.length, 3);
  const folder = { sourceId: w.root };
  assert.equal((await w.post("projects/remove", folder)).status, 200);
  assert.deepEqual(await starred(w), [other.id]);
  // It is not in Ducky any more.
  const again = { projectId: w.project.id, starred: true };
  assert.equal((await w.post("stars", again)).status, 404);
  assert.equal((await w.post("projects", folder)).status, 200);
  const data = await w.read();
  assert.ok(data.projects?.some((p) => p.id === w.project.id));
  assert.deepEqual(data.starred, [other.id]);
});

test("A star of an unknown project, or an incomplete request, changes nothing", async (t) => {
  const w = await world(t);
  await star(w, w.project.id);
  const projectId = w.project.id;
  for (const [status, body] of [
    [404, { projectId: crypto.randomUUID(), starred: true }],
    // The ID of a folder is not one of a project.
    [404, { projectId: w.root, starred: true }],
    [400, { projectId }],
    [400, { projectId, starred: "no" }],
    [400, { projectId: "", starred: false }],
    [400, { projectId, starred: false, more: true }],
  ] as const) {
    const answer = await w.post("stars", body);
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.equal(typeof answer.body.error, "string");
  }
  assert.deepEqual(await starred(w), [projectId]);
});

test("A star that the database refuses is reported as a star", async (t) => {
  const w = await world(t);
  w.sql(
    "CREATE TRIGGER refuse BEFORE INSERT ON stars BEGIN SELECT RAISE(ABORT, 'private'); END",
  );
  const request = { projectId: w.project.id, starred: true };
  const answer = await w.post("stars", request);
  assert.equal(answer.status, 502);
  assert.equal(answer.body.error, "The star was not saved. Try again.");
  assert.deepEqual(await starred(w), []);
});
