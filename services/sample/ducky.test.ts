import "../../testing/setup.ts";
import "../sample.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { upNext } from "../../shared/state/next.ts";
import { createSources } from "../../server/sources/sources.ts";
import {
  answer,
  checkers,
  merge,
  setMerger,
} from "../../server/final.fixture.ts";
import { chosen, naming } from "../../server/branches.fixture.ts";
import { memory } from "../../server/repositories.fixture.ts";
import {
  automatic,
  lead,
  review,
  uuid,
  world,
} from "../../server/workflows.fixture.ts";
import { pagesOf } from "../../server/whole-page.fixture.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { listServices, suggestedTracker } from "../../shared/tasks.ts";
import { owner, repository, sampleHub } from "./hub.fixture.ts";

const taskId = repository + "/1";

const url = "https://sample.test/example/app/changes/7";

const whole = (w: Awaited<ReturnType<typeof world>>): Promise<Snapshot> =>
  pagesOf(w.page().origin, w.dbPath)();

test("A task goes from its start to its merge in a service that Ducky does not know", async (t) => {
  const hub = sampleHub();
  const w = await world(
    t,
    { ...automatic, review: [uuid(2)], final: lead },
    "paseo",
    {
      remote: "git@sample.test:example/app.git",
      tasks: () => ({ tracker: "sample" }),
      idOf: (number) => `${repository}/${number}`,
      reads: createSources(hub.run),
    },
  );
  w.sql("INSERT INTO merges VALUES (?,?)", repository, "squash");
  await setMerger(w, "lead");
  const seen = await whole(w);
  assert.deepEqual(seen.errors, {});
  assert.equal(seen.projects![0].repository, repository);
  assert.deepEqual(
    seen.tasks.map((task) => task.id),
    [1, 2, 3].map((number) => `${repository}/${number}`),
  );
  // Its tasks block nothing and have no subtasks, which is no failed read.
  const next = upNext(seen, new Set());
  assert.equal(next.ready.length, 3);
  assert.equal(next.incomplete, false);

  // The agent writes the code, then opens the pull request when Ducky asks for it.
  const request = await w.launch(w.approved());
  const [started] = w.state.started;
  assert.match(started.prompt, /Read sample task example\/app\/1 with sample/);
  await w.observe();
  w.write(request);
  await w.observe();
  assert.match(w.state.sent.at(-1)!.prompt, /Ends example\/app\/1/);
  const branch = w.branchOf(request);
  const head = memory.id(w.root, branch);
  memory.setRef(w.root, "refs/remotes/origin/" + branch, head);
  hub.state.changes.push({
    ...{ number: 7, title: "Change", author: owner, branch, head },
    ...{ base: "main", state: "OPEN", ci: "passed" },
    text: "Ends https://sample.test/example/app/tasks/1",
  });
  w.end(w.agent(request.requestId));

  // The reviewer posts with the command of the service.
  w.pass(1);
  await w.observe();
  const reviewer = w.state.started.at(-1)!;
  assert.match(reviewer.prompt, /sample review example\/app 7/);
  w.end(review(request));
  await w.observe();
  // A comment could still show late.
  w.pass(5);
  await w.observe();

  // The final check says that it is ready, and Ducky merges it.
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  w.state.pull = {
    ...(await whole(w)).prs[0],
    headRefOid: head,
  };
  await answer(w, { ...merge, reason: "It works." });
  await w.observe();
  assert.deepEqual(
    hub.state.asked.filter(([what]) => what === "merge"),
    [["merge", repository, "7", "squash", head]],
  );
  const after = await whole(w);
  assert.ok(
    after.activity!.some((a) => a.kind === "workflow-merged" && a.url === url),
  );
  assert.equal(after.tasks.find((task) => task.id === taskId)?.completed, true);
  assert.deepEqual(after.prs, []);
});

test("The form offers the tasks of the service that has the repository", () => {
  const offered = (name: string) => listServices(name).map((s) => s.tracker);
  assert.deepEqual(offered(repository), ["sample", "asana", "mylist"]);
  assert.deepEqual(offered("example/app"), ["github", "asana", "mylist"]);
  assert.equal(suggestedTracker(repository, [], []), "sample");
  assert.equal(
    suggestedTracker(repository, [{ tracker: "sample" }], []),
    "asana",
  );
  // The same owner at another service of the code is somebody else.
  const elsewhere = {
    repository: "example/web",
    tasks: { tracker: "asana", kind: "project", id: "7" },
  };
  assert.equal(suggestedTracker(repository, [], [elsewhere]), "sample");
  assert.equal(suggestedTracker("example/app", [], []), "github");
});

test("A service that does not answer is a notice, and never an empty list", async (t) => {
  const hub = sampleHub();
  const w = await world(t, automatic, "paseo", {
    remote: "git@sample.test:example/app.git",
    tasks: () => ({ tracker: "sample" }),
    idOf: (number) => `${repository}/${number}`,
    reads: createSources(hub.run),
  });
  await whole(w);
  hub.state.down = true;
  w.pass(5);
  // The lists stay, and the second failure is a notice.
  await whole(w);
  w.pass(1);
  await whole(w);
  w.pass(1);
  const seen = await whole(w);
  assert.equal(seen.tasks.length, 3);
  assert.match(seen.errors.sampleTasks!, /Sample/);
});

test("A bot names its branch in a service that Ducky does not know", async (t) => {
  const hub = sampleHub();
  const w = await world(t, automatic, "paseo", {
    remote: "git@sample.test:example/app.git",
    tasks: () => ({ tracker: "sample" }),
    idOf: (number) => `${repository}/${number}`,
    reads: createSources(hub.run),
  });
  const request = await w.launch(w.approved());
  w.write(request);
  await w.observe();
  const { ask, key, local, prompt, push, record } = naming(
    ...([w, request, w.state.sent.at(-1)!.prompt] as const),
  );
  assert.ok(key);
  assert.match(prompt, /--from <branch>/);
  assert.equal((await ask()).body.push, chosen);
  push();
  const head = memory.id(w.root, local);
  hub.state.changes.push({
    ...{ number: 7, title: "Change", author: owner, branch: chosen, head },
    ...{ base: "main", state: "OPEN", ci: "passed" },
    text: "Ends https://sample.test/example/app/tasks/1",
  });
  w.end(w.agent(request.requestId));
  w.pass(1);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(record()!.pulls, [7]);
  const [pr] = (await whole(w)).prs;
  assert.deepEqual([pr.branch, pr.remote], [local, chosen]);
});
