import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chosen, naming, opening } from "./branches.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openStores } from "./storage/index.ts";
import { uuid } from "./workflows.fixture.ts";

const earlier = "fix/alex/earlier";

const kept = (name: string) => ({
  ...{ status: 200 },
  body: { push: name, command: "git push origin HEAD:refs/heads/" + name },
});

test("A branch that was pushed under another name before keeps it", async (t) => {
  const { ask, follows, open, push, record, request, w } = await opening(t);
  push(earlier);
  assert.deepEqual(await ask(earlier), kept(earlier));
  assert.equal(record()!.remote, earlier);
  assert.equal(await follows(), earlier);
  // The same one again, also after a restart.
  await w.restart();
  assert.deepEqual(await ask(chosen), kept(earlier));
  w.end(w.agent(request.requestId));
  open({}, earlier);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(record()!.pulls, [7]);
});

test("It keeps that name too when its bot sends another one", async (t) => {
  const { ask, push, record } = await opening(t);
  push(earlier);
  assert.deepEqual(await ask(chosen), kept(earlier));
  assert.equal(record()!.remote, earlier);
});

test("The name that the bot sends goes before another branch with the work", async (t) => {
  const { ask, push } = await opening(t);
  push(earlier);
  push(chosen);
  assert.deepEqual(await ask(chosen), kept(chosen));
});

test("A branch with only the first commits counts when the bot sends its name", async (t) => {
  const { ask, push, request, w } = await opening(t);
  push(earlier);
  memory.commit(join(w.trees, request.requestId), "One more");
  assert.deepEqual(await ask(earlier), kept(earlier));
});

test("Without its name, a branch with only the first commits is not taken", async (t) => {
  const { ask, push, record, request, w } = await opening(t);
  push(earlier);
  memory.commit(join(w.trees, request.requestId), "One more");
  assert.equal((await ask(chosen)).body.push, chosen);
  assert.equal(record()!.remote, chosen);
});

test("A long-lived branch with the work is never the one of the task", async (t) => {
  for (const name of ["develop", "Staging"]) {
    const { ask, push, record } = await opening(t);
    push(name);
    const { status } = await ask(name);
    assert.equal(status, 409, name);
    assert.equal(record()!.remote, undefined);
    t.mock.timers.reset();
  }
});

test("A branch with a name that Ducky gives is never the one of another task", async (t) => {
  const { ask, push, record } = await opening(t);
  push("ducky/total");
  assert.equal((await ask(chosen)).body.push, chosen);
  assert.equal(record()!.remote, chosen);
});

test("A name that a command could read in another way is never kept", async (t) => {
  for (const name of ["fix/$(id)", "fix/a;id", "fix/" + "a".repeat(100)]) {
    const { ask, push, record } = await opening(t);
    push(name);
    assert.equal((await ask(name)).status, 409, name);
    assert.equal(record()!.remote, undefined);
    // Its bot sends another name, which is free.
    const { body } = await ask(chosen);
    assert.equal(body.push, chosen, name);
    assert.ok(!body.command.includes(name));
    t.mock.timers.reset();
  }
});

test("The branch of another task stays with it, also with the same work", async (t) => {
  const { ask, push, w } = await opening(t);
  const request = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(request);
  await w.observe();
  const other = naming(w, request, w.state.sent.at(-1)!.prompt);
  assert.equal((await other.ask(chosen)).status, 200);
  push(chosen);
  const { body, status } = await ask(chosen);
  assert.equal(status, 409);
  assert.match(body.error, /Another task|already exists/);
});

test("A task of another repository with the same name changes nothing", async (t) => {
  const { ask, push, w } = await opening(t);
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  stores.branches.save({
    ...{ launch: uuid(90), sourceId: "/other", repository: "example/other" },
    ...{ local: "ducky/" + uuid(90), remote: earlier, refused: [], pulls: [] },
    at: new Date().toISOString(),
  });
  push(earlier);
  assert.deepEqual(await ask(earlier), kept(earlier));
});

test("A branch with the work of somebody else, or without any, is never kept", async (t) => {
  const { ask, local, push, record, w } = await opening(t);
  // Somebody went on from the work.
  push(earlier);
  const theirs = memory.commitOn(w.github, earlier, "Theirs");
  memory.setRef(w.github, "refs/heads/" + earlier, theirs);
  assert.equal((await ask(earlier)).status, 409);
  assert.equal(record()!.remote, undefined);
  // The same commit as the default branch.
  memory.branch(w.github, "fix/alex/empty", "main");
  assert.equal((await ask("fix/alex/empty")).body.push, local);
});

test("Without a default branch, nothing says that a branch has work of the task", async (t) => {
  const { ask, push, record } = await opening(t);
  push(earlier);
  const { defaultBranch } = memory.git;
  t.after(() => void (memory.git.defaultBranch = defaultBranch));
  memory.git.defaultBranch = async () => null;
  assert.equal((await ask(earlier)).status, 409);
  assert.equal(record()!.remote, undefined);
});

test("When Git fails, no name is kept and the same request works later", async (t) => {
  const { ask, push, record } = await opening(t);
  push(earlier);
  for (const question of ["commitAt", "countBeyond", "follow"] as const) {
    const answers = memory.fail("slow", question);
    t.after(answers);
    assert.equal((await ask(earlier)).status, 502, question);
    assert.equal(record(), undefined, question);
    answers();
  }
  assert.deepEqual(await ask(earlier), kept(earlier));
});
