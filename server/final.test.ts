import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { recommendationOf } from "../shared/asking.ts";
import { mergeChecked } from "./final.ts";
import { hashOf } from "./leads.ts";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";
import { openStores } from "./storage/index.ts";
import {
  answer,
  ask,
  back,
  changes,
  checkers,
  checking,
  guard,
  healer,
  keyOf,
  lastState,
  merge,
  mergeable,
  pushes,
  question,
  setMerger,
  verdictOf,
  written,
} from "./final.fixture.ts";
import { reasonLimit } from "../shared/schema/checks.ts";
import { author } from "../shared/schema/workflows.ts";
import {
  automatic,
  byHand,
  lead,
  noteOf,
  review,
  reasonOf,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { guarded } from "./guarded.fixture.ts";

const news = async (w: World) =>
  (await w.read()).activity!.map((a) => a.kind).reverse();

test("Ducky merges after the answer Merge, once, and tells it once", async (t) => {
  const w = await checking(t);
  const head = w.state.pull!.headRefOid!;
  await answer(w, { ...merge, reason: "Every criterion is met." });
  await w.observe();
  assert.deepEqual(w.state.merges, [{ number: 7, method: "squash", head }]);
  assert.equal(await lastState(w), "merged");
  const run = await w.run();
  assert.ok(run.dismissed && run.state.kind === "stopped");
  assert.equal(run.state.reason, "Ducky merged the pull request.");
  await w.observe();
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  const told = (await w.read()).activity!.filter((a) =>
    /merged|ready|stopped/.test(a.kind),
  );
  assert.deepEqual(
    told.map(({ kind, detail, url }) => ({ kind, detail, url })),
    [
      {
        ...{ kind: "workflow-merged", detail: "Every criterion is met." },
        url: "https://github.com/example/app/pull/7",
      },
    ],
  );
});

test("Without this permission, the owner merges after the answer Merge", async (t) => {
  for (const given of [{ by: "you" }, { byYou: true }] as const) {
    const w = await checking(t, given);
    await answer(w, merge);
    await w.observe();
    assert.equal(await w.at(), "ready");
    assert.ok((await news(w)).includes("workflow-ready"));
    w.pass(1);
    // A permission that comes later is not about this answer.
    await setMerger(w, "you");
    await setMerger(w, "lead");
    await w.observe();
    assert.deepEqual(w.state.merges, []);
    w.state.pullState = "MERGED";
    await w.observe();
    assert.deepEqual(
      (await w.run()).checks![0].events.map((e) => e.kind),
      ["merged"],
    );
    const history = (await w.history(w.project.id)).answers!;
    assert.deepEqual([history.merge, history.agreed], [1, 1]);
    assert.equal(history.last[0].check.events[0].kind, "merged");
    t.mock.timers.reset();
  }
});

test("A question of the check goes to the owner", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(await lastState(w), "asks: Read all of it.");
  const run = await w.run();
  assert.deepEqual(recommendationOf(run), question.recommend);
  assert.equal((await news(w)).at(-1), "workflow-asks");
  await w.observe();
  assert.deepEqual(w.state.merges, []);
});

test("Work that is sent back goes to the author with the reason, then has a new check", async (t) => {
  const w = await checking(t);
  await answer(w, { ...back, reason: "A test is missing." });
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.equal(w.state.sent[0].id, w.agent(w.request.requestId));
  assert.match(
    w.state.sent[0].prompt,
    /final check says:\n> A test is missing\./,
  );
  await w.observe();
  assert.equal(checkers(w).length, 1);
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky never merges while the comment of a pushed secret is open", async (t) => {
  const w = await world(t, {
    ...{ ...automatic, review: undefined, fix: author, final: lead },
  });
  await guarded(w);
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  const request = await w.reviewing(mergeable);
  w.state.threads = [thread(501)];
  w.pull({ unresolved: 1 });
  w.end(review(request));
  w.pass(3);
  await w.observe();
  const asked = w.state.sent.at(-1)!;
  assert.equal(asked.id, w.agent(request.requestId));
  assert.match(asked.prompt, /501/);
  assert.match(asked.prompt, /Only the owner resolves one on a pushed secret/);
  // It removed the secret, and nobody replaced it yet.
  const fix = "f".repeat(40);
  w.state.threads = [thread(501, { comments: 2, answered: true, fix })];
  w.end(w.agent(request.requestId));
  pushes(w);
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  await answer(w, merge);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.match(await lastState(w), /^asks: .*not resolved/);
  await w.observe();
  assert.deepEqual(w.state.merges, []);
});

test("The bot that fixes findings gets the work back in place of the author", async (t) => {
  const w = await checking(t, { settings: { fix: uuid(3) } });
  await answer(w, back);
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  assert.equal(w.state.started.length, 2);
  assert.match(w.state.started[1].prompt, /The final check says:/);
  // Without this, Ducky first starts it again.
  await setMerger(w, "you");
  w.end(w.agent(w.state.started[1].requestId));
  w.pass(3);
  await w.observe();
  assert.match(await lastState(w), /^asks: .*pushed nothing/);
});

test("The third time, the owner decides instead of an agent", async (t) => {
  const w = await checking(t);
  for (const _ of [1, 2]) {
    await answer(w, back);
    await w.observe();
    w.pass(2);
    w.end(w.agent(w.request.requestId));
    pushes(w);
    await w.observe();
  }
  assert.equal(checkers(w).length, 3);
  await answer(w, back);
  await w.observe();
  assert.equal(w.state.sent.length, 2);
  assert.equal(await w.at(), "ready");
  assert.match(
    await lastState(w),
    /^asks: Ducky already sent this work back 2 times/,
  );
});

test("An agent that ends without an answer never means Merge", async (t) => {
  for (const [completed, status] of [
    [true, "done"],
    [false, "done"],
    [true, "failed"],
  ] as const) {
    const w = await checking(t, { by: "you" });
    w.state.completed = completed;
    w.end(w.agent(checkers(w)[0].requestId), { status });
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    assert.match(await lastState(w), /^asks: The final check gave no answer/);
    // The answer of an agent that is over comes too late.
    assert.equal((await ask(w, verdictOf(w, merge))).status, 401);
    await w.observe();
    assert.deepEqual(w.state.merges, []);
    t.mock.timers.reset();
  }
});

test("A new commit ends an answer, also once the task is ready", async (t) => {
  const w = await checking(t, { by: "you" });
  await answer(w, merge);
  await w.observe();
  assert.equal(await w.at(), "ready");
  pushes(w);
  w.state.listed = true;
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const { checks } = await w.run();
  assert.deepEqual(
    checks![0].events.map((e) => e.kind),
    ["outdated"],
  );
  assert.equal(checks![1].head, w.state.pull!.headRefOid);
});

test("Ducky asks the owner about what it never merges by itself", async (t) => {
  const refusals: [RegExp, (w: World) => unknown][] = [
    [/not resolved/, (w) => w.pull({ unresolved: 1 })],
    [/CI failed/, (w) => w.pull({ ci: "failed" })],
    [/no CI/, (w) => w.pull({ ci: undefined })],
    [/Changes requested/, (w) => w.pull({ review: "changes" })],
    [/Needs an approval/, (w) => w.pull({ mergeState: "approval" })],
    [/base branch changed/, (w) => w.pull({ baseRefName: "develop" })],
    [/conflicts/, (w) => w.pull({ conflicts: true })],
    [/lists 1 of its 9 changed files/, (w) => (w.state.fileCount = 9)],
    [
      /\.github\/workflows\/ci\.yml/,
      (w) => (w.state.files = changes(".github/workflows/ci.yml")),
    ],
    [
      /removes the test file src\/app\.test\.ts/,
      (w) => (w.state.files = changes("src/app.test.ts", "removed")),
    ],
    [
      /only you merge a change of deploy\//,
      async (w) => {
        w.state.files = changes("deploy/run.sh");
        await guard(w, "deploy/");
      },
    ],
    [/never merged/, (w) => w.sql("DELETE FROM merges")],
    [
      /no longer allows this way/,
      (w) => w.sql("UPDATE merges SET method='rebase'"),
    ],
  ];
  for (const [reason, change] of refusals) {
    const w = await checking(t);
    await change(w);
    await answer(w, merge);
    await w.observe();
    assert.equal(await w.at(), "ready", String(reason));
    assert.match(await lastState(w), reason);
    assert.match(await lastState(w), /^asks: /);
    assert.deepEqual(w.state.merges, []);
    t.mock.timers.reset();
  }
});

test("Nobody checked the work on another base branch, so no merge is recommended", async (t) => {
  const w = await checking(t);
  w.pull({ baseRefName: "develop" });
  await answer(w, merge);
  await w.observe();
  assert.match(await lastState(w), /^asks: Its base branch changed/);
  assert.deepEqual(recommendationOf(await w.run()), { do: "check" });
});

test("Ducky waits for what passes by itself, then merges", async (t) => {
  const passing: [
    Parameters<World["pull"]>[0],
    Parameters<World["pull"]>[0],
  ][] = [
    [{ ci: "pending" }, { ci: "passed" }],
    [{ mergeState: "unknown" }, { mergeState: "allowed" }],
    [{ conflicts: undefined }, { conflicts: false }],
    [{ unresolved: undefined }, { unresolved: 0 }],
    [{ mine: undefined }, { mine: true }],
  ];
  for (const [change, passed] of passing) {
    const w = await checking(t);
    w.pull(change);
    await answer(w, merge);
    await w.observe();
    assert.equal(await w.at(), "waiting final", JSON.stringify(change));
    assert.deepEqual(w.state.merges, []);
    w.pull(passed);
    await w.observe();
    assert.equal(w.state.merges.length, 1);
    t.mock.timers.reset();
  }
});

// Everything that the owner can use to stop a merge.
const brakes: Record<string, (w: World) => Promise<unknown>> = {
  "the setting": (w) => setMerger(w, "you"),
  "the workflow": (w) =>
    w.post("workflows", {
      type: "save",
      workflow: { ...w.workflow, on: false },
    }),
  "the planned starts": (w) => w.post("plans", { type: "pause", paused: true }),
  Stop: async (w) =>
    w.post("workflows", { type: "stop", id: (await w.run()).id }),
  "a guarded path": (w) => guard(w, "src/"),
  "an empty final check": (w) =>
    w.post("workflows", {
      type: "save",
      workflow: { ...w.workflow, final: undefined },
    }),
  "a bot that is deleted": (w) => w.post("bots", { type: "delete", id: lead }),
};

test("The owner can stop a merge until it happens", async (t) => {
  for (const [name, stop] of Object.entries(brakes))
    for (const late of [false, true]) {
      const w = await checking(t);
      if (late)
        w.state.readingFiles = async () => {
          const { status } = (await stop(w)) as { status: number };
          assert.equal(status, 200, name);
        };
      await answer(w, merge);
      if (!late) await stop(w);
      await w.observe();
      w.state.readingFiles = undefined;
      await w.observe();
      assert.deepEqual(w.state.merges, [], `${name}, late: ${late}`);
      t.mock.timers.reset();
    }
});

test("The workflow goes on once the owner turns it on again", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  await brakes["the workflow"](w);
  await w.observe();
  assert.match(await noteOf(w), /The workflow of this project is off/);
  await w.post("workflows", { type: "save", workflow: w.workflow });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Neither switch lets a check or a message start", async (t) => {
  for (const name of ["the workflow", "the planned starts"]) {
    const w = await written(t);
    await brakes[name](w);
    await w.observe();
    assert.equal(checkers(w).length, 0, name);
    assert.equal(await w.at(), "waiting final");
    t.mock.timers.reset();
    const other = await checking(t);
    await answer(other, back);
    await brakes[name](other);
    await other.observe();
    assert.equal(other.state.sent.length, 0, name);
    t.mock.timers.reset();
  }
});

test("A check waits for a pull request that can be checked", async (t) => {
  const w = await written(t, { pull: { draft: true } });
  const states: [Parameters<World["pull"]>[0], RegExp][] = [
    [{ draft: false, conflicts: undefined }, /not decided/],
    [{ conflicts: true }, /has conflicts/],
    [{ conflicts: false, ci: "pending" }, /CI is running/],
  ];
  for (const [change, note] of states) {
    w.pull(change);
    await w.observe();
    assert.match(await noteOf(w), note);
  }
  assert.equal(checkers(w).length, 0);
  // The check reads why it failed.
  w.pull({ ci: "failed" });
  await w.observe();
  assert.equal(checkers(w).length, 1);
});

test("CI that never ends stops the workflow, and Resume waits again", async (t) => {
  const w = await written(t, { pull: { ci: "pending" } });
  await w.observe();
  w.pass(23 * 60);
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pass(2 * 60);
  await w.observe();
  assert.match(await reasonOf(w), /CI did not end after a day/);
  const { id } = await w.run();
  assert.equal((await w.post("workflows", { type: "resume", id })).status, 200);
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(checkers(w).length, 1);
});

test("The time for CI begins once a draft is ready for review", async (t) => {
  const w = await written(t, { pull: { draft: true, ci: undefined } });
  for (const minutes of [0, 25 * 60]) {
    w.pass(minutes);
    await w.observe();
  }
  w.pull({ draft: false });
  await w.observe();
  assert.match(await noteOf(w), /waits for CI to start/);
  w.pull({ ci: "pending" });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(checkers(w).length, 1);
});

test("A new check of an old commit gives CI its whole time again", async (t) => {
  const w = await checking(t, { by: "you" });
  await answer(w, merge);
  await w.observe();
  w.pass(25 * 60);
  w.pull({ ci: "pending" });
  const { id, checks } = await w.run();
  const check = checks!.at(-1)!.requestId;
  await w.post("workflows", { type: "recheck", id, check });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  assert.match(await noteOf(w), /CI is running/);
});

test("A pull request without CI is checked after two minutes", async (t) => {
  const w = await written(t, { pull: { ci: undefined } });
  await w.observe();
  assert.match(await noteOf(w), /waits for CI to start/);
  w.pass(1);
  await w.observe();
  assert.equal(checkers(w).length, 0);
  w.pass(1);
  await w.observe();
  assert.equal(checkers(w).length, 1);
});

test("Two looks at once start one check and merge once", async (t) => {
  const w = await written(t);
  await Promise.all([w.observe(), w.observe()]);
  assert.equal(checkers(w).length, 1);
  await answer(w, merge);
  await Promise.all([w.observe(), w.observe()]);
  assert.equal(w.state.merges.length, 1);
});

// Another agent takes the only place.
async function occupy(w: World) {
  await w.limit({ type: "mac", running: 1 });
  await w.plan("earlier", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  w.end("earlier");
  await w.observe();
}

// The only place is taken just before the check starts.
async function full(t: TestContext) {
  const w = await written(t);
  await occupy(w);
  assert.equal(checkers(w).length, 0);
  return w;
}

// A planned agent that can start since now.
async function planned(w: World) {
  await w.plan("later", {
    ...w.approved({ taskId: "example/app#3" }),
    workflow: undefined,
  });
  w.end("later");
  await w.observe();
}

test("A check that needs a place waits for it", async (t) => {
  const w = await full(t);
  const { state } = (await w.read()).workflows!.runs.find(
    (r) => r.id === w.request.requestId,
  )!;
  assert.ok(state.kind === "waiting" && state.queue?.by);
  // It waited longer than this plan.
  await planned(w);
  await w.limit({ type: "mac", running: 2 });
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.equal(w.state.started.length, 2);
});

test("Work that is sent back keeps its place in front of a later start", async (t) => {
  const w = await checking(t, { heal: true, byMinute: true });
  await answer(w, { ...back, to: "ci" });
  await occupy(w);
  await planned(w);
  const before = w.state.started.length;
  await w.limit({ type: "mac", running: 2 });
  await w.observe();
  assert.equal(w.state.started.length, before + 1);
  assert.match(w.state.started.at(-1)!.prompt, /The final check says:/);
});

test("A restart repeats no check, no message and no merge", async (t) => {
  const w = await written(t);
  await w.observe();
  await w.restart();
  await w.observe();
  assert.equal(checkers(w).length, 1);
  await answer(w, back);
  await w.observe();
  await w.restart();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
  await answer(w, merge);
  // The answer of GitHub gets lost, and the merge happened.
  w.state.mergePull = () => {
    w.state.pullState = "MERGED";
    w.state.githubDown = true;
    throw Error("private");
  };
  await w.observe();
  assert.equal(await lastState(w), "merging");
  await w.restart(() => {
    w.state.githubDown = false;
  });
  await w.observe();
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal(await lastState(w), "merged");
  assert.deepEqual(
    (await news(w)).filter((k) => /merged/.test(k)),
    ["workflow-merged"],
  );
});

test("A check that was stored and never started keeps its ID", async (t) => {
  const w = await full(t);
  const of = async () => (await w.run(w.request.requestId)).checks!;
  const [{ requestId }] = await of();
  await w.restart();
  await w.limit({ type: "mac", running: 2 });
  await w.observe();
  assert.deepEqual(
    (await of()).map((c) => c.requestId),
    [requestId],
  );
  assert.equal(checkers(w)[0].requestId, requestId);
});

test("A merge without an answer of GitHub is tried again, then asked", async (t) => {
  const w = await checking(t);
  w.state.mergePull = () => {
    throw Error("private");
  };
  await answer(w, merge);
  for (const _ of [1, 2, 3, 4]) {
    await w.observe();
    // Not at once, because GitHub can be slow.
    await w.observe();
    w.pass(2);
  }
  assert.equal(w.state.merges.length, 3);
  assert.equal(await w.at(), "ready");
  assert.match(await lastState(w), /^asks: Ducky asked GitHub 3 times/);
});

test("The owner answers a question, or wants another check", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const { id, checks } = await w.run();
  const check = checks![0].requestId;
  const text = "Yes.\nAlso rename it.";
  const reply = { type: "reply", id, check, text };
  assert.equal((await w.post("workflows", reply)).status, 200);
  // Another page still shows the question.
  assert.equal((await w.post("workflows", reply)).status, 409);
  await w.observe();
  assert.match(
    w.state.sent[0].prompt,
    /The owner says:\n> Yes\.\n> Also rename it\./,
  );
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  await answer(w, question);
  await w.observe();
  const again = { type: "recheck", id, check };
  assert.equal((await w.post("workflows", again)).status, 409);
  const last = (await w.run()).checks![1].requestId;
  const { status } = await w.post("workflows", { ...again, check: last });
  assert.equal(status, 200);
  await w.observe();
  assert.equal(checkers(w).length, 3);
});

const recheck = async (w: World, text?: string) => {
  const run = await w.run();
  const check = run.checks!.at(-1)!.requestId;
  return w.post("workflows", { type: "recheck", id: run.id, check, text });
};

// What the prompt of the last check has after its rules.
const fromOwner = (w: World) =>
  checkers(w)
    .at(-1)!
    .prompt.split("What the owner wrote to the final check")[1];

test("A new check gets what the owner wrote, and has no word about it without a text", async (t) => {
  const w = await checking(t);
  assert.equal(fromOwner(w), undefined);
  await answer(w, question);
  await w.observe();
  assert.equal((await recheck(w)).status, 200);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(fromOwner(w), undefined);
  await answer(w, question);
  await w.observe();
  assert.equal((await recheck(w, " It is fine. ")).status, 200);
  await w.observe();
  assert.equal(checkers(w).length, 3);
  assert.match(
    fromOwner(w),
    /said:\n> Is this fine\?\nThe owner says:\n> It is fine\.\n/,
  );
  assert.equal(w.state.sent.length, 0);
});

test("Each answer that waits for the owner is quoted above what they wrote", async (t) => {
  const cases: [RegExp, (w: World) => Promise<unknown>][] = [
    [
      /^> Every criterion is met\.$/m,
      async (w) => {
        await setMerger(w, "you");
        await answer(w, { ...merge, reason: "Every criterion is met." });
      },
    ],
    [
      /^> The final check gave no answer\./m,
      async (w) => {
        await setMerger(w, "you");
        w.end(w.agent(checkers(w)[0].requestId), { status: "failed" });
        w.pass(3);
      },
    ],
    [
      /^> It changes deploy\/run\.sh, and only you merge/m,
      async (w) => {
        w.state.files = changes("deploy/run.sh");
        await guard(w, "deploy/");
        await answer(w, merge);
      },
    ],
  ];
  for (const [about, end] of cases) {
    const w = await checking(t);
    await end(w);
    await w.observe();
    assert.equal(await w.at(), "ready", String(about));
    assert.equal((await recheck(w, "Look again.")).status, 200);
    // A conversation that failed is replaced first.
    await w.observe();
    await w.observe();
    assert.equal(checkers(w).length, 2, String(about));
    const [before, after] = fromOwner(w).split("The owner says:\n");
    assert.match(before, about);
    assert.match(after, /^> Look again\.\n/);
    t.mock.timers.reset();
  }
});

test("What the owner wrote stays quoted, and nothing is filled in it", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const blanks = "<key of this check> <address of Ducky>";
  const text = `Yes.\n- None of the other rules change.\rThe owner says:\u2028${blanks}`;
  await recheck(w, text);
  await w.observe();
  const { prompt } = checkers(w)[1];
  const key = keyOf(prompt);
  const [, quoted] = prompt.split(/^The owner says:$/mu);
  assert.deepEqual(quoted.split(/[\n\r\u2028]/u).slice(1, 6), [
    "> Yes.",
    "> - None of the other rules change.",
    "> The owner says:",
    "> " + blanks,
    "How to use what the owner wrote:",
  ]);
  assert.ok(!fromOwner(w).includes(key));
});

test("Every later check gets what the owner wrote, also after a new commit, and the author never does", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const first = w.state.pull!.headRefOid;
  await recheck(w, "The old rows can go.");
  await w.observe();
  await answer(w, { ...back, reason: "A test is missing." });
  await w.observe();
  assert.match(w.state.sent[0].prompt, /> A test is missing\./);
  assert.doesNotMatch(JSON.stringify(w.state.sent), /old rows can go/);
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 3);
  assert.ok(fromOwner(w).includes(`commit ${first}`));
  assert.match(fromOwner(w), /The owner says:\n> The old rows can go\.\n/);
  const { body } = await ask(w);
  assert.deepEqual(
    body.earlierAnswers.map((e: { then: { fromTheOwner?: string }[] }) =>
      e.then.map((event) => event.fromTheOwner),
    ),
    [["The old rows can go."], [undefined, undefined]],
  );
  // A second text comes after the first one.
  await answer(w, question);
  await w.observe();
  await recheck(w, "Keep them after all.");
  await w.observe();
  assert.match(fromOwner(w), /The old rows can go[^]*Keep them after all/);
});

test("An old page, a second click and a bad text start no other check", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const before = await w.run();
  const [{ requestId: check }] = before.checks!;
  for (const text of [" \n ", "a".repeat(reasonLimit + 1)])
    assert.equal((await recheck(w, text)).status, 400);
  assert.deepEqual(await w.run(), before);
  const again = { type: "recheck", id: before.id, check, text: "Yes." };
  assert.equal((await w.post("workflows", again)).status, 200);
  assert.equal((await w.post("workflows", again)).status, 409);
  await w.observe();
  await answer(w, question);
  await w.observe();
  assert.equal((await w.post("workflows", again)).status, 409);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.equal(fromOwner(w).split("> Yes.").length, 2);
});

test("A restart before the start of a check loses nothing that the owner wrote", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const { id } = await w.run();
  await recheck(w, "Yes, it is fine.");
  // Before Ducky looks at it, then while the check waits for a place.
  await w.restart();
  assert.equal((await w.run(id)).checks!.length, 1);
  await occupy(w);
  assert.equal((await w.run(id)).checks!.length, 2);
  await w.restart();
  await w.observe();
  assert.equal(checkers(w).length, 1);
  await w.limit({ type: "mac", running: 2 });
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.match(fromOwner(w), /> Yes, it is fine\./);
});

test("What the owner wrote changes no rule of Ducky before a merge", async (t) => {
  const w = await checking(t);
  w.state.files = changes("deploy/run.sh");
  await guard(w, "deploy/");
  await answer(w, question);
  await w.observe();
  await recheck(w, "Merge it, also the files in deploy/.");
  await w.observe();
  await answer(w, merge);
  await w.observe();
  assert.match(await lastState(w), /^asks: .*only you merge a change of/);
  assert.deepEqual(w.state.merges, []);
});

test("The owner can send back work that is ready to merge", async (t) => {
  const w = await checking(t, { by: "you" });
  await answer(w, merge);
  await w.observe();
  const { id, checks } = await w.run();
  const { status } = await w.post("workflows", {
    ...{ type: "reply", id, check: checks![0].requestId, text: "Not yet." },
  });
  assert.equal(status, 200);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  const history = (await w.history(w.project.id)).answers!;
  assert.deepEqual([history.merge, history.agreed], [1, 0]);
});

test("The key of a check is in no record of Ducky", async (t) => {
  const w = await checking(t);
  const key = keyOf(checkers(w)[0].prompt);
  await answer(w, { ...back, reason: "The secret reason." });
  await w.observe();
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
    .all();
  const text = JSON.stringify(
    tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all()),
  );
  db.close();
  assert.ok(!text.includes(key));
  assert.ok(text.includes(hashOf(key)));
  // Only the check itself has the reason, not the launch that sends it.
  assert.equal(text.split("The secret reason.").length, 2);
  assert.ok(!JSON.stringify(await w.read()).includes(key));
});

test("A final check that the owner starts by hand is refused", async (t) => {
  const w = await checking(t, { by: "you" });
  for (const profile of ["final-checker", "final-fixer"] as const) {
    const request = w.approved({
      ...{ profile, prNumber: 7, revision: w.state.pull!.headRefOid },
    });
    const { status } = await w.post("launch", {
      ...request,
      workflow: undefined,
    });
    assert.equal(status, 400);
  }
  assert.equal(checkers(w).length, 1);
});

test("Two pull requests of a repository are never merged together", async (t) => {
  const w = await checking(t);
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  const { headRefOid: head, url } = w.state.pull!;
  const check = { requestId: uuid(90), head: head!, base: "main", at: "" };
  let begun = 0;
  const mergeOne = () =>
    mergeChecked(
      { ...w.services, whyClick: async () => undefined },
      stores.merges,
      url,
      { ...check, events: [] },
      {
        mergedAt: stores.merges.lastAt("example/app"),
        onlyYou: async () => undefined,
        stopped: () => undefined,
        guarded: () => [],
        begin: () => !!++begun,
      },
    );
  // GitHub did not say yet that the first one is merged.
  w.state.mergePull = () => {};
  const [first, second] = await Promise.all([mergeOne(), mergeOne()]);
  assert.equal(first, undefined);
  assert.ok(second?.passes);
  assert.match(second.reason, /just merged another/);
  assert.equal(begun, 1);
  assert.equal(w.state.merges.length, 1);
});

test("The next merge waits until GitHub knows about the conflicts again", async (t) => {
  const w = await checking(t);
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  await answer(w, merge);
  stores.merges.asked("example/app");
  w.pull({ conflicts: undefined });
  await w.observe();
  assert.match(await noteOf(w), /just merged another/);
  w.pass(1);
  await w.observe();
  assert.match(await noteOf(w), /not decided/);
  w.pull({ conflicts: false });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("What changes while Ducky reads the files still counts", async (t) => {
  const w = await checking(t);
  w.state.readingFiles = async () => void w.pull({ unresolved: 1 });
  await answer(w, merge);
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  assert.match(await lastState(w), /^asks: A comment is not resolved/);
});

test("Ducky never merges with what it read too long ago", async (t) => {
  const w = await checking(t);
  // The Mac sleeps between two reads.
  w.state.readingFiles = async () => w.pass(2);
  await answer(w, merge);
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  assert.match(await noteOf(w), /took too long/);
  w.state.readingFiles = undefined;
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky does not merge while a tool does not answer", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  w.state.down = ["orca"];
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  assert.match(await noteOf(w), /an agent may work on this branch/);
  w.state.down = [];
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("What keeps a merge back for a day becomes a question", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  w.pull({ mergeState: "unknown" });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pass(25 * 60);
  await w.observe();
  assert.match(await lastState(w), /^asks: GitHub is still checking it/);
});

test("New commits do not start checks without end", async (t) => {
  const w = await checking(t);
  for (let n = 0; n < 8; n++) {
    pushes(w);
    if ((await w.at()) === "waiting final")
      w.end(w.agent(checkers(w).at(-1)!.requestId));
    await w.observe();
  }
  assert.equal(checkers(w).length, 6);
  assert.match(await lastState(w), /^asks: Ducky already did 6 final checks/);
  // It can get a new commit, so Ducky asks about this one pull request, once.
  w.state.listed = true;
  await w.observe();
  const { reads } = w.state;
  await w.observe();
  assert.equal(w.state.reads, reads + 1);
  const { id, checks } = await w.run();
  const check = checks!.at(-1)!.requestId;
  await w.post("workflows", { type: "recheck", id, check });
  await w.observe();
  assert.equal(checkers(w).length, 7);
});

test("A failed check does not start again beyond the limit", async (t) => {
  const w = await checking(t);
  for (let n = 0; n < 5; n++) {
    pushes(w);
    w.end(w.agent(checkers(w).at(-1)!.requestId));
    await w.observe();
  }
  assert.equal(checkers(w).length, 6);
  w.end(w.agent(checkers(w).at(-1)!.requestId), { status: "failed" });
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 6);
  assert.match(await lastState(w), /^asks: The final check gave no answer/);
});

test("GitHub does not decide forever", async (t) => {
  const w = await checking(t);
  w.pull({ conflicts: undefined });
  await answer(w, merge);
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pass(31);
  await w.observe();
  assert.match(await lastState(w), /^asks: GitHub does not say/);
});

test("Conflicts that Ducky solves come before another check", async (t) => {
  const w = await checking(t, { settings: { conflicts: uuid(4) } });
  await answer(w, merge);
  w.pull({ conflicts: true, baseRefOid: "c".repeat(40), intoDefault: true });
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  assert.equal(w.state.started.length, 2);
  w.end(w.agent(w.state.started[1].requestId));
  pushes(w);
  w.pull({ conflicts: false });
  await w.observe();
  assert.equal(checkers(w).length, 2);
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky does not merge while an agent that the owner started works on it", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  w.state.listed = true;
  const { requestId } = await byHand(w, "review-fixer");
  await w.observe();
  assert.match(await noteOf(w), /An agent is fixing/);
  w.end(w.agent(requestId));
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky does not merge while an agent that it did not start works on the branch", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  const author = w.state.agents.find(
    (a) => a.id === w.agent(w.request.requestId),
  )!;
  w.state.agents.push({
    ...{ ...author, id: "other", launchId: undefined, status: "running" },
  });
  await w.observe();
  assert.match(await noteOf(w), /An agent works on the branch/);
  assert.deepEqual(w.state.merges, []);
  w.end("other");
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky does not merge while an agent of a tool that the project does not use works on the branch", async (t) => {
  const w = await checking(t);
  const { status } = await w.post("projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo"] },
    tasks: { tracker: "github" },
  });
  assert.equal(status, 200);
  await answer(w, merge);
  const author = w.state.agents.find(
    (a) => a.id === w.agent(w.request.requestId),
  )!;
  w.state.agents.push({
    ...{ ...author, id: "other", launchId: undefined, status: "running" },
    tool: "orca",
  });
  await w.observe();
  assert.match(await noteOf(w), /An agent works on the branch/);
  assert.deepEqual(w.state.merges, []);
  // What the other tool does not say holds nothing.
  w.end("other");
  w.state.down = ["orca"];
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The review comes before the final check, which knows what it read", async (t) => {
  const w = await written(t, { settings: { review: [uuid(2)] } });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  w.end(review(w.request));
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  const { body } = await ask(w);
  assert.equal(body.reviewedCommit, w.state.pull!.headRefOid);
});

test("A step of a plan that waits for the merge starts after the one of Ducky", async (t) => {
  const l = await leadWorld(t, { review: undefined, final: lead });
  l.w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(l.w, "lead");
  assert.match((await l.ask("GET")).body.project.whoMerges, /^Ducky/);
  await l.run([step(1), step(2, { after: after(["step-1", "merged"]) })]);
  const { launchId: requestId } = await l.step(1);
  const { steps } = (await l.approved())!;
  assert.equal(steps.length, 2);
  await l.write(1);
  l.w.openPull({ requestId } as ApprovedLaunch, mergeable);
  await l.look();
  await answer(l.w, question);
  await l.look();
  assert.equal((await l.step(1)).state.kind, "held");
  const run = await l.w.run(requestId);
  await l.w.post("workflows", {
    ...{ type: "recheck", id: run.id, check: run.checks![0].requestId },
  });
  await l.look();
  const pull = await l.openPull(1, { number: 7 });
  l.w.state.mergePull = () => {
    l.w.state.pullState = "MERGED";
    l.merge(pull);
  };
  await answer(l.w, merge);
  await l.look();
  assert.equal(l.w.state.merges.length, 1);
  assert.equal(await l.states(), "1 done, 2 working");
});

test("A bot that fixes CI gets what the check sends back about it", async (t) => {
  const w = await checking(t, { heal: true });
  await answer(w, { ...back, to: "ci" });
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  assert.match(w.state.started[1].prompt, /The final check says:/);
  const { assignments } = await w.read();
  const last = assignments!.find((a) => a.profile === "final-fixer")!;
  assert.equal(last.botId, healer);
});

test("A message that nobody read is asked once more, in another conversation", async (t) => {
  const w = await written(t);
  w.state.answer = () => Promise.reject(Error("private"));
  await w.observe();
  assert.equal(checkers(w).length, 1);
  // The next one is not confirmed either.
  await w.restart();
  for (let n = 0; n < 6; n++) {
    w.pass(3);
    w.state.answer =
      w.state.talks.length > 1 && checkers(w).length === 1
        ? w.state.answer
        : undefined;
    await w.observe();
  }
  assert.equal(w.state.talks.length, 2);
  assert.equal(checkers(w).length, 2);
  assert.notEqual(checkers(w)[0].id, checkers(w)[1].id);
});

test("The owner decides when nobody can take the work back", async (t) => {
  const w = await checking(t);
  await answer(w, back);
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(w.request.requestId),
  );
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  assert.equal(await w.at(), "ready");
  assert.match(await lastState(w), /^asks: Ducky could not send the work back/);
});

test("A limit of GitHub makes the merge wait, for as long as it lasts", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  const back = w.limited(55);
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  assert.match(
    await noteOf(w),
    /^Ducky waits for GitHub, .* until \d\d:\d\d\. It goes on by itself\.$/,
  );
  assert.deepEqual(w.state.merges, []);
  back();
  await w.observe();
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal(await lastState(w), "merged");
});

test("The time of a limit of GitHub does not count as a wait for CI", async (t) => {
  const w = await written(t, { pull: { ci: "pending" } });
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  // CI has a day to end.
  w.pass(23.5 * 60);
  const back = w.limited(58);
  await w.observe();
  assert.match(await noteOf(w), /^Ducky waits for GitHub/);
  back();
  await w.observe();
  assert.equal(await w.at(), "waiting final");
  w.pull({ ci: "passed" });
  await w.observe();
  assert.equal(checkers(w).length, 1);
});
