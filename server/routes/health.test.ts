import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { branch, job, refused, sha } from "../sources/health.fixture.ts";
import { sourcesOf } from "../sources/sources.fixture.ts";
import { world } from "../workflows.fixture.ts";

// A project whose latest commit was not tested. The source code is the real one.
async function untestedWorld(t: TestContext) {
  const w = await world(t);
  const g = branch([
    { id: "b", at: 30, checks: [refused("No minutes left.")] },
    { id: "a", at: 60, checks: [job("Tests")] },
  ]);
  const { rerunChecks } = sourcesOf(g.read);
  Object.assign(w.services, { rerunChecks });
  const rerun = (commit = sha("b"), projectId = w.project.id) =>
    w.post("health/rerun", { projectId, commit });
  return { g, rerun };
}

test("Two clicks on two devices run the checks again once, and both succeed", async (t) => {
  const { g, rerun } = await untestedWorld(t);
  const both = await Promise.all([rerun(), rerun()]);
  assert.deepEqual(
    both.map((b) => b.status),
    [200, 200],
  );
  assert.equal((await rerun()).status, 200);
  assert.equal(g.reruns.length, 1);
});

test("Ducky starts no checks for another commit, or for a project that it does not know", async (t) => {
  const { g, rerun } = await untestedWorld(t);
  const old = await rerun(sha("a"));
  assert.equal(old.status, 409);
  assert.match(old.body.error, /checks changed.*started nothing/);
  assert.equal((await rerun(sha("b"), crypto.randomUUID())).status, 404);
  assert.equal((await rerun("b")).status, 400);
  assert.deepEqual(g.reruns, []);
});

test("The owner hears that GitHub refused to run the checks again", async (t) => {
  const { g, rerun } = await untestedWorld(t);
  g.rerun = () => {
    throw Error("private");
  };
  const { status, body } = await rerun();
  assert.equal(status, 502);
  assert.doesNotMatch(body.error, /private/);
  // The next click tries again.
  g.rerun = undefined;
  assert.equal((await rerun()).status, 200);
  assert.equal(g.reruns.length, 2);
});
