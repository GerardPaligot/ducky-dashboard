import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chosen, named, namesIn, opening, pushTo } from "./branches.fixture.ts";
import {
  answer,
  back,
  checkers,
  lastState,
  merge,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  lead,
  noteOf,
  review,
  thread,
  uuid,
  world,
} from "./workflows.fixture.ts";

// A task whose branch has another name on the code service, for as long as Ducky follows it.

for (const suffix of ["", "-2"])
  test(`One task goes from its code to its merge with two names${suffix && ", also with a number"}`, async (t) => {
    const n = await opening(
      t,
      { final: lead, conflicts: "author" },
      suffix ? "orca" : "paseo",
      suffix,
    );
    const { local, open, push, record, request, w } = n;
    const author = w.agent(request.requestId);
    w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
    await setMerger(w, "lead");
    assert.equal((await n.ask()).body.push, chosen);
    push();
    w.end(author);
    open(mergeable);
    w.state.listed = true;
    await w.observe();
    assert.equal(await w.at(), "waiting review");

    // One more commit of the author, as after each message.
    const commits = () => {
      const head = memory.commitOn(w.root, local, "Fix");
      memory.setRef(w.root, "refs/heads/" + local, head);
      pushTo(w, local, chosen);
      w.pull({ headRefOid: head });
      w.pass(2);
      w.end(author);
      w.pass(3);
    };
    w.state.threads = [thread(501)];
    w.end(review(request));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    commits();
    w.state.threads = [];
    w.pull({ conflicts: true });
    await w.observe();
    assert.equal(await w.at(), "waiting conflicts");
    w.pull({ conflicts: false });
    commits();
    await w.observe();
    w.pass(3);
    await w.observe();
    assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
    await answer(w, back);
    await w.observe();
    commits();
    await w.observe();
    assert.equal(checkers(w).length, 2);
    await answer(w, merge);
    await w.observe();
    assert.equal(w.state.merges.length, 1);
    assert.equal(w.state.merges[0].head, w.state.pull!.headRefOid);
    assert.equal(await lastState(w), "merged");

    // One pull request, and nothing left for the owner.
    assert.deepEqual(record()!.pulls, [7]);
    w.state.listed = false;
    await w.observe();
    const { agents, workflows } = await w.read();
    const [run] = workflows!.runs;
    assert.equal(run.pull!.number, 7);
    assert.ok(run.dismissed);
    const writer = agents.find((a) => a.id === author)!;
    assert.equal(writer.unsent, undefined);
    assert.ok(!["waiting", "blocked"].includes(writer.progress?.kind ?? ""));
  });

test("Work from before two names goes on when its branch is renamed on the service", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  const local = w.branchOf(request);
  w.sql("DELETE FROM branchNames");
  await w.restart();
  w.pull({ branch: chosen });
  // The rename is only kept once Git follows it.
  const answers = memory.fail("slow", "follow");
  t.after(answers);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  // The work goes on meanwhile: its pull request was read.
  assert.equal(await noteOf(w), "");
  assert.deepEqual(namesIn(w.dbPath), []);
  answers();
  await w.observe();
  assert.equal((await memory.git.upstreams(w.root)).get(local), chosen);
  assert.deepEqual(namesIn(w.dbPath)[0].pulls, [7]);
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  const { prompt } = w.state.sent.at(-1)!;
  // The prompt that was approved then has no place for another name.
  assert.ok(prompt.includes(chosen));
});

test("A prompt that was approved before two names works with the usual one", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = w.approved();
  const { open } = request.workflow!;
  // What an older version stored has no key and no blank.
  const old = open!.prompt.replaceAll(/<[^>`]*(key|service)[^>`]*>/g, "x");
  await w.launch(request);
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.open.prompt',?)",
    old,
  );
  await w.restart();
  w.write(request);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.doesNotMatch(
    w.state.sent[0].prompt,
    /api\/branch .*Bearer [\w-]{43}"/,
  );
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual((await w.read()).names, []);
});

test("The same number in another repository is not the pull request of the task", async (t) => {
  const { record, w } = await named(t);
  w.state.listed = true;
  const url = "https://github.com/example/other/pull/7";
  w.state.openPulls = [{ ...w.state.pull!, url }];
  assert.deepEqual(record()!.pulls, [7]);
  const [pr] = (await w.read()).prs;
  assert.equal(pr.remote, chosen);
});

test("A pull request that was just found must have the branch of the task", async (t) => {
  const { local, open, record, request, w } = await opening(t);
  w.end(w.agent(request.requestId));
  open({}, local);
  const { readOpenPR } = w.services;
  // The service gives two answers that do not agree.
  w.services.readOpenPR = async (...asked) => ({
    ...(await readOpenPR(...asked))!,
    branch: "fix/alex/other",
  });
  await w.observe();
  assert.equal((await w.run()).pull, undefined);
  assert.equal(record(), undefined);
  w.services.readOpenPR = readOpenPR;
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});
