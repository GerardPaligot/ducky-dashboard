import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  describeCompletion,
  endPath,
  judgeLimit,
  judgePath,
} from "../shared/completions.ts";
import { ask, keyOf, setMerger } from "./final.fixture.ts";
import {
  asking,
  complete,
  finding,
  finished,
  investigating,
  judges,
  judging,
  type Ends,
} from "./completions.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { minute, taskId, uuid } from "./workflows.fixture.ts";

const written = ["comment example/app#1", "close example/app#1"];

const back = { answer: "back", reason: "The second criterion has no answer." };

const text = "Start with the second criterion.";

test("Ducky completes an issue once the check says that its result is complete", async (t) => {
  const e = await judging(t);
  assert.equal(await e.says(), "Checking the result");
  assert.deepEqual(e.hub.writes, []);
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  const [{ body, url }] = e.hub.comments;
  assert.ok(body.startsWith(finding + "\n"));
  assert.ok(body.endsWith("\n🤖"));
  assert.equal(await e.says(), "Completed");
  const last = (await e.shown())!.events.at(-1)!;
  assert.deepEqual(last, {
    ...{ kind: "completed", at: last.at, by: "ducky", comment: url },
  });
  assert.ok((await e.news()).includes("task-completed"));
  await e.look();
  assert.equal(e.hub.writes.length, 2);
});

test("The check reads the result, and its key ends with its answer", async (t) => {
  const e = await judging(t);
  const key = keyOf(judges(e)[0].prompt);
  const { status, body } = await ask(e, undefined, key, judgePath);
  assert.equal(status, 200);
  assert.deepEqual([body.result, body.task.id], [finding, taskId]);
  assert.equal((await ask(e, { answer: "close" }, key, judgePath)).status, 400);
  await e.judge(complete);
  assert.equal((await ask(e, undefined, key, judgePath)).status, 401);
});

test("An agent that ends with a question waits for the owner, and goes on with the answer", async (t) => {
  const e = await investigating(t);
  const first = keyOf(e.given());
  await e.ends(asking);
  await e.look();
  assert.equal(
    await e.says(),
    "Needs your answer · needs you · Do the old tabs count?",
  );
  assert.equal(judges(e).length, 0);
  assert.equal((await e.click("complete", { comment: "" })).status, 409);
  assert.equal((await e.click("send", { text: "Yes." })).status, 200);
  await e.look();
  assert.equal(e.state.sent.length, 1);
  assert.equal(e.state.sent[0].id, e.author);
  assert.match(e.given(), /^The owner says:\n> Yes\./);
  assert.equal((await e.say(finished, first)).status, 401);
  assert.equal(await e.says(), "Working");
  await e.ends(finished);
  await e.look();
  assert.equal(judges(e).length, 1);
});

test("An agent that says nothing needs the owner, and is never finished by itself", async (t) => {
  const e = await investigating(t);
  e.end(e.author);
  e.pass(5);
  await e.look();
  assert.match(await e.says(), /^Needs your answer · needs you · .*ended/);
  assert.equal(judges(e).length, 0);
  // The owner can still get a result from it.
  assert.equal((await e.click("send", { text: "Go on." })).status, 200);
  await e.look();
  await e.ends(finished);
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("Ducky refuses an answer that it cannot read, and says how to write it", async (t) => {
  const e = await investigating(t);
  for (const wrong of [
    { answer: "finished" },
    { ...asking, because: "a lot of work" },
    { ...finished, close: true },
    { ...finished, result: "a".repeat(4001) },
  ]) {
    const { status, body } = await e.say(wrong);
    assert.equal(status, 400);
    assert.ok(body.how.finished);
  }
  assert.equal((await e.say(finished)).status, 200);
  // A lost response is sent again, and another answer is not one.
  assert.equal((await e.say(finished)).status, 200);
  assert.equal((await e.say({ ...finished, result: "No." })).status, 409);
});

test("The key of an agent opens only its own answer, while the agent works", async (t) => {
  const e = await investigating(t);
  const key = keyOf(e.given());
  assert.equal((await ask(e, undefined, key, "/api/snapshot")).status, 403);
  assert.equal((await ask(e, {}, key, "/api/completions")).status, 403);
  assert.equal((await ask(e, undefined, key, judgePath)).status, 401);
  e.end(e.author);
  assert.equal((await e.say(finished, key)).status, 401);
});

test("What is missing goes back to the same agent, twice at most", async (t) => {
  const e = await judging(t);
  for (const times of [1, 2]) {
    await e.judge(back);
    await e.look();
    assert.equal(e.state.sent.length, times);
    assert.match(e.given(), /^The Chief of Staff checked .*\n> The second/);
    await e.ends(finished);
    await e.look();
    assert.equal(judges(e).length, times + 1);
  }
  await e.judge(back);
  await e.look();
  assert.equal(e.state.sent.length, 2);
  assert.match(await e.says(), /^Result ready · needs you · .*2 times.*second/);
  assert.deepEqual(e.hub.writes, []);
});

test("A task that stays open says why, and needs the owner on its day", async (t) => {
  const e = await judging(t);
  const until = new Date(Date.now() + 3 * 24 * 60 * minute)
    .toISOString()
    .slice(0, 10);
  await e.judge({ answer: "keep", reason: "A week has to pass.", until });
  await e.look();
  assert.equal(await e.says(), "Kept open · A week has to pass.");
  e.pass(4 * 24 * 60);
  assert.equal(await e.says(), "Kept open · needs you · A week has to pass.");
  await e.look();
  assert.deepEqual(e.hub.writes, []);
});

test("A question of the check waits for the owner, who can complete the task", async (t) => {
  const e = await judging(t);
  await e.judge({
    ...{ answer: "ask", because: "cost", question: "Is this enough?" },
    ...{ reason: "One tab was not read.", recommend: { do: "complete" } },
  });
  await e.look();
  assert.match(await e.says(), /^Needs your answer · needs you · Is this enou/);
  const words = { comment: "The owner read it." };
  assert.equal((await e.click("complete", words)).status, 200);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  assert.match(e.hub.comments[0].body, /^The owner read it\.\n/);
  // Nobody else hears of what the owner did.
  assert.ok(!(await e.news()).includes("task-completed"));
});

const waits = {
  "the owner completes the tasks": { by: "you" },
  "the repository is public": { by: "lead", audience: "public" },
} as const;

for (const [name, { by, ...more }] of Object.entries(waits))
  test(`A complete result waits for the owner when ${name}`, async (t) => {
    const e = await investigating(t, { by });
    Object.assign(e.hub, more);
    await e.ends(finished);
    await e.look();
    await e.judge(complete);
    await e.look();
    assert.match(await e.says(), /^Result ready · needs you · /);
    assert.deepEqual(e.hub.writes, []);
    assert.equal((await e.shown())!.comment, finding);
    assert.ok((await e.news()).includes("result-ready"));
    // An empty comment is none.
    assert.equal((await e.click("complete", { comment: "" })).status, 200);
    await e.look();
    assert.deepEqual(e.hub.writes, written.slice(1));
  });

test("The owner completes an Asana task, because Ducky never writes there", async (t) => {
  const e = await investigating(t, {
    request: { taskId: "42" },
    async prepare({ post, project, services }) {
      const tasks = { tracker: "asana", kind: "project", id: "345" } as const;
      Object.assign(services, {
        getAsanaProject: async () => ({ id: "345", name: "Tasks" }),
        readProjectSources: async () => ({
          ...{ issues: [], prs: [], errors: {} },
          tasks: [{ id: "42", title: "A private title", url: "" }],
        }),
      });
      const { sourceId, workspaceId } = project;
      await post("projects", { sourceId, workspaceId, tasks });
    },
  });
  await e.ends(finished);
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · .*Asana/);
  assert.equal((await e.click("complete", { comment: "" })).status, 409);
  // Somebody completes it there.
  e.hub.open = false;
  e.pass(6);
  await e.look();
  assert.equal(await e.says(), "Completed");
  assert.deepEqual(e.hub.writes, []);
});

test("A design is finished, and its task stays open for the code", async (t) => {
  const e = await investigating(t, { request: { profile: "architect" } });
  const code = e.approved({ requestId: uuid(90) });
  await e.plan(e.author, { ...code, workflow: undefined });
  await e.ends(finished);
  // The planned agent starts, because the design is finished.
  e.pass(3);
  await e.look();
  assert.ok(e.state.started.some((s) => s.requestId === code.requestId));
  assert.equal(await e.current(), undefined);
  assert.deepEqual(e.hub.writes, []);
});

test("Without a final check, the result waits for the owner", async (t) => {
  const e = await investigating(t, { settings: { final: undefined } });
  await e.ends(finished);
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · .*no final check/);
  assert.equal(judges(e).length, 0);
});

test("A result with a secret or a path of this Mac is never published", async (t) => {
  const e = await investigating(t);
  const result = "It is in /Users/sample/notes.txt.";
  await e.ends({ answer: "finished", result });
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · The result has/);
  const refused = await e.click("complete", { comment: result });
  assert.equal(refused.status, 409);
  assert.deepEqual(e.hub.writes, []);
  assert.equal((await e.click("complete", { comment: "Fine." })).status, 200);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("An issue whose text changed is checked again before it is completed", async (t) => {
  const e = await judging(t);
  e.hub.digest = "second";
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  assert.equal(judges(e).length, 2);
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("A text that changes after each check needs the owner in the end", async (t) => {
  const e = await judging(t);
  for (let n = 1; n <= judgeLimit; n++) {
    e.hub.digest = "text " + n;
    await e.judge(complete);
    await e.look();
  }
  assert.match(await e.says(), /^Result ready · needs you · The text of the/);
  assert.equal(judges(e).length, judgeLimit);
  assert.deepEqual(e.hub.writes, []);
});

test("The key of a check opens nothing once its agent ended", async (t) => {
  const e = await judging(t);
  const [{ prompt, requestId }] = judges(e);
  e.end(e.agent(requestId));
  assert.equal((await ask(e, complete, keyOf(prompt), judgePath)).status, 401);
});

test("An issue that somebody closed gets nothing from Ducky", async (t) => {
  const e = await judging(t);
  e.hub.open = false;
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  const last = (await e.shown())!.events.at(-1)!;
  assert.ok(last.kind === "completed" && last.by === "elsewhere");
});

test("An issue that somebody opened again is not closed a second time", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  // Ducky closed it, and somebody opened it before GitHub answered.
  e.hub.lost = () => {
    if (e.hub.open) return;
    Object.assign(e.hub, { open: true, reopened: true });
    throw Error("private");
  };
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  assert.match(await e.says(), /^Result ready · needs you · .*opened.*again/);
  await e.look();
  assert.equal(e.hub.writes.length, 2);
});

test("An issue opened again after its end stays open", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  await e.look();
  Object.assign(e.hub, { open: true, reopened: true });
  e.pass(10);
  await e.look();
  assert.equal(e.hub.writes.length, 2);
  assert.equal(await e.current(), undefined);
});

test("A lost answer of GitHub writes nothing twice", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.hub.lost = () => {
    throw Error("private");
  };
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  assert.equal(e.hub.comments.length, 1);
  assert.equal(await e.says(), "Completed");
});

test("Ducky goes on after a restart between the comment and the end", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.hub.closing = () => {
    throw Error("private");
  };
  await e.observe();
  await e.observe();
  assert.deepEqual(e.hub.writes, written.slice(0, 1));
  assert.match(await e.says(), /^Completing · GitHub did not confirm/);
  await e.restart();
  e.hub.closing = undefined;
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  assert.equal(await e.says(), "Completed");
});

test("Two checks at the same minute ask once and complete once", async (t) => {
  const e = await investigating(t);
  await e.ends(finished);
  await Promise.all([e.observe(), e.observe(), e.observe()]);
  await Promise.all([e.observe(), e.observe()]);
  assert.equal(judges(e).length, 1);
  await e.judge(complete);
  await Promise.all([e.observe(), e.observe(), e.observe()]);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("An issue that GitHub does not complete in an hour needs the owner", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.hub.closing = () => {
    throw Error("private");
  };
  await e.look();
  e.pass(61);
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · GitHub did not/);
  assert.deepEqual(e.hub.writes, written.slice(0, 1));
});

test("A pause of the planned agents holds the check and the end", async (t) => {
  const e = await investigating(t);
  await e.post("plans", { type: "pause", paused: true });
  await e.ends(finished);
  await e.look();
  assert.equal(judges(e).length, 0);
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.equal(judges(e).length, 1);
  await e.judge(complete);
  await e.post("plans", { type: "pause", paused: true });
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  assert.match(await e.says(), /^Completing · Planned starts are paused/);
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("The owner can stop a check, and go on with it", async (t) => {
  const e = await judging(t);
  assert.equal((await e.click("stop")).status, 200);
  const key = keyOf(judges(e)[0].prompt);
  assert.equal((await ask(e, complete, key, judgePath)).status, 401);
  await e.look();
  assert.equal(await e.says(), "Stopped · needs you · You stopped it.");
  assert.equal(judges(e).length, 1);
  assert.equal((await e.click("resume")).status, 200);
  e.end(e.agent(judges(e)[0].requestId));
  e.pass(5);
  await e.look();
  assert.equal(judges(e).length, 2);
});

test("A click never answers something newer", async (t) => {
  const e = await investigating(t);
  await e.ends(asking);
  const old = { type: "send", id: e.id, at: new Date(0).toISOString(), text };
  assert.equal((await e.post("completions", old)).status, 409);
  await e.look();
  assert.equal(e.state.sent.length, 0);
});

test("Another agent that is planned on the task keeps it open", async (t) => {
  const e = await investigating(t);
  const next = e.approved({ requestId: uuid(90) });
  await e.plan("agent-elsewhere", { ...next, workflow: undefined });
  await e.ends(finished);
  await e.look();
  assert.match(await e.says(), /^Kept open · An agent is planned/);
  assert.equal(judges(e).length, 0);
  assert.deepEqual(e.hub.writes, []);
});

test("Another agent that began the task takes its place", async (t) => {
  const e = await investigating(t);
  await e.ends(asking);
  await e.look();
  e.pass(1);
  await e.launch({ ...e.approved(), workflow: undefined });
  await e.look();
  assert.equal(await e.current(), undefined);
});

const writer = { request: { profile: "auto" } } as const;

test("An agent that finds nothing to change finishes its task", async (t) => {
  const e = await investigating(t, writer);
  assert.equal(await e.shown(), undefined);
  await e.ends(finished);
  await e.look();
  assert.equal(judges(e).length, 1, JSON.stringify(await e.shown()));
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  // Its workflow has nothing left.
  assert.ok((await e.run(e.id)).dismissed);
});

test("An agent that writes code can finish again after the check", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(finished);
  await e.look();
  await e.judge(back);
  await e.look();
  assert.match(e.given(), /> The second criterion/);
  await e.ends({ ...finished, result: "Both criteria are met." });
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("Code that follows a check goes on with its workflow", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(finished);
  await e.look();
  await e.judge(back);
  await e.look();
  e.write(e.request);
  e.pass(5);
  await e.look();
  assert.equal(await e.current(), undefined);
  assert.ok(!(await e.run(e.id)).dismissed);
  assert.notEqual(await e.at(), "waiting code");
  assert.deepEqual(e.hub.writes, []);
});

test("The end of its workflow also stops the check", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(finished);
  await e.look();
  e.pass(1);
  await e.post("workflows", { type: "stop", id: e.id });
  await e.look();
  assert.match(await e.says(), /^Stopped · needs you/);
});

test("A worktree that is gone leaves the result to the owner", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(finished);
  e.state.workspaces = e.state.workspaces.slice(0, 1);
  memory.removeWorktree(e.root, join(e.trees, e.id));
  // Until then its tool can only be late to list it.
  e.pass(30);
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · .*worktree/);
});

test("An agent in a tool that does not answer keeps the task open", async (t) => {
  const e = await investigating(t);
  const other = e.approved({ requestId: uuid(91), orchestrator: "orca" });
  await e.launch({ ...other, workflow: undefined });
  e.end(e.author);
  e.pass(30);
  // The one of this result began last.
  const { requestId } = e.approved();
  const last = {
    ...e.approved({ requestId, profile: "investigator", bot: undefined }),
    workflow: undefined,
  };
  await e.launch(last);
  const prompt = e.state.started.at(-1)!.prompt;
  const said = await ask(e, finished, keyOf(prompt), endPath);
  assert.equal(said.status, 200);
  e.end(e.agent(requestId));
  e.state.down = ["orca"];
  await e.look();
  const { completions } = await e.read();
  assert.match(
    describeCompletion(completions!.find((c) => c.id === requestId)!).reason!,
    /cannot check another agent/,
  );
  assert.equal(judges(e).length, 0);
});

test("An agent that its tool does not list yet keeps the task open", async (t) => {
  const e = await investigating(t);
  await e.launch({ ...e.approved(), workflow: undefined });
  const { requestId } = e.approved();
  const last = {
    ...e.approved({ requestId, profile: "investigator", bot: undefined }),
    workflow: undefined,
  };
  e.end(e.author);
  await e.launch(last);
  const { prompt } = e.state.started.at(-1)!;
  await ask(e, finished, keyOf(prompt), endPath);
  e.end(e.agent(requestId));
  const own = [e.author, e.agent(requestId)];
  e.state.agents = e.state.agents.filter((a) => own.includes(a.id));
  await e.look();
  const { completions } = await e.read();
  assert.match(
    describeCompletion(completions!.find((c) => c.id === requestId)!).reason!,
    /Another agent works on this task/,
  );
  assert.equal(judges(e).length, 0);
});

test("Ducky decides again before each try to complete an issue", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.hub.closing = () => {
    throw Error("private");
  };
  await e.look();
  e.hub.closing = undefined;
  await setMerger(e, "you");
  await e.look();
  assert.match(await e.says(), /^Result ready · needs you · .*You complete/);
  assert.deepEqual(e.hub.writes, written.slice(0, 1));
});

test("An agent that starts after the click keeps the issue open", async (t) => {
  const e = await investigating(t, { by: "you" });
  await e.ends(finished);
  await e.look();
  await e.judge(complete);
  await e.look();
  await e.post("plans", { type: "pause", paused: true });
  assert.equal((await e.click("complete", { comment: "" })).status, 200);
  e.pass(1);
  await e.launch({ ...e.approved(), workflow: undefined });
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  assert.equal(await e.current(), undefined);
});

test("What the owner adds is written beside the comment of the agent", async (t) => {
  const e = await investigating(t, { by: "you" });
  const url = "https://github.com/example/app/issues/1#issuecomment-9";
  e.hub.comments.push({
    ...{ url, body: finding, at: new Date().toISOString() },
    by: "sample-owner",
  });
  await e.ends({ ...finished, comment: url });
  await e.look();
  await e.judge(complete);
  await e.look();
  await e.click("complete", { comment: "One more thing." });
  await e.look();
  assert.deepEqual(e.hub.writes, written);
  assert.match(e.hub.comments[1].body, /^One more thing\./);
});

test("A newer result is written, although an older one was", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.hub.closing = () => {
    throw Error("private");
  };
  await e.look();
  e.hub.closing = undefined;
  e.hub.digest = "second";
  await e.look();
  await e.judge(back);
  await e.look();
  await e.ends({ ...finished, result: "The new cause." });
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.deepEqual(
    e.hub.comments.map((c) => c.body.split("\n")[0]),
    [finding, "The new cause."],
  );
  assert.equal(await e.says(), "Completed");
});

test("An agent that left work goes on with its workflow, whatever it said", async (t) => {
  const e = await investigating(t, writer);
  assert.equal((await e.say(finished)).status, 200);
  e.write(e.request);
  await e.look();
  assert.equal(judges(e).length, 0);
  assert.equal(await e.current(), undefined);
  assert.ok(await e.run(e.id));
  assert.deepEqual(e.hub.writes, []);
});

test("An agent that writes code can ask first, then writes it", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(asking);
  await e.look();
  assert.match(await e.says(), /^Needs your answer/);
  assert.equal((await e.click("send", { text })).status, 200);
  await e.look();
  assert.match(e.given(), /> Start with/);
  e.write(e.request);
  e.pass(5);
  await e.look();
  assert.equal(await e.current(), undefined);
  assert.notEqual(await e.at(), "waiting code");
});

test("The result stays after its agent and its worktree are gone", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  await e.look();
  e.state.agents = [];
  await e.restart();
  const { events } = (await e.shown())!;
  assert.deepEqual(
    events.flatMap((x) =>
      x.kind === "finished"
        ? [x.result]
        : x.kind === "judged"
          ? [x.reason]
          : [],
    ),
    [finding, complete.reason],
  );
});

// An agent that ended before Ducky asked for a result.
async function older(e: Ends) {
  e.sql("DELETE FROM completions");
  e.sql("DELETE FROM endKeys");
  e.end(e.author);
  await e.look();
}

test("A result from an older release waits for the owner, and nothing checks it", async (t) => {
  const e = await investigating(t);
  await older(e);
  assert.match(await e.says(), /^Result to read · needs you · /);
  assert.equal(judges(e).length, 0);
  assert.deepEqual(e.hub.writes, []);
  assert.equal((await e.click("complete", { comment: "" })).status, 200);
  await e.look();
  assert.deepEqual(e.hub.writes, written.slice(1));
  assert.equal(await e.says(), "Completed");
});

test("A comment that the agent already wrote is not written twice", async (t) => {
  const e = await investigating(t);
  const url = "https://github.com/example/app/issues/1#issuecomment-9";
  e.hub.comments.push({
    ...{ url, body: finding, at: new Date().toISOString() },
    by: "sample-owner",
  });
  await e.ends({ ...finished, comment: url });
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written.slice(1));
});

test("The comment of somebody else is not the result of the agent", async (t) => {
  const e = await investigating(t);
  const url = "https://github.com/example/app/issues/1#issuecomment-9";
  e.hub.comments.push({
    ...{ url, body: "Something else.", at: new Date().toISOString() },
    by: "somebody",
  });
  await e.ends({ ...finished, comment: url });
  await e.look();
  await e.judge(complete);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("GitHub that does not answer completes nothing", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  e.state.githubDown = true;
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  assert.match(await e.says(), /GitHub/);
  e.state.githubDown = false;
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("Nobody answers with the key of the page", async (t) => {
  const e = await investigating(t);
  const { csrf, origin } = e.page();
  for (const path of [endPath, judgePath]) {
    const { status } = await fetch(origin + path, {
      method: "POST",
      headers: {
        ...{ origin, "x-ducky-token": csrf },
        "content-type": "application/json",
      },
      body: JSON.stringify(finished),
    });
    assert.equal(status, 401);
  }
});

const copy = "copy.sqlite";

const goBack = (e: Ends, before = () => {}) =>
  e.restart(() => {
    before();
    restore(e.dbPath, copy);
  });

test("After a restore, Ducky completes nothing until the owner resumes it", async (t) => {
  const e = await judging(t);
  await e.judge(complete);
  backUp(e.dbPath, copy);
  await goBack(e);
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.deepEqual(e.hub.writes, []);
  assert.match(await e.says(), /needs you · Ducky was restored from a copy/);
  assert.equal((await e.click("resume")).status, 200);
  await e.look();
  assert.deepEqual(e.hub.writes, written);
});

test("What was completed since the copy is not completed again", async (t) => {
  const e = await judging(t);
  backUp(e.dbPath, copy);
  await e.judge(complete);
  await e.look();
  Object.assign(e.hub, { open: true, reopened: true });
  await goBack(e);
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.equal(await e.says(), "Completed");
  assert.equal(e.hub.writes.length, 2);
  assert.equal(judges(e).length, 1);
});

test("Without the replaced database, Ducky asks before it completes a task again", async (t) => {
  const e = await judging(t);
  backUp(e.dbPath, copy);
  await e.judge(complete);
  await e.look();
  await goBack(e, () => rmSync(e.dbPath));
  await e.post("plans", { type: "pause", paused: false });
  await e.look();
  assert.match(await e.says(), /needs you · Ducky was restored from a copy/);
  assert.equal(e.hub.writes.length, 2);
  assert.equal((await e.click("resume")).status, 200);
  await e.look();
  // It is closed on GitHub, so nothing is left to do.
  assert.equal(e.hub.writes.length, 2);
  assert.equal(await e.current(), undefined);
});

test("An agent at work during a restore keeps its answer, and waits for the owner", async (t) => {
  const e = await investigating(t);
  backUp(e.dbPath, copy);
  await goBack(e);
  await e.post("plans", { type: "pause", paused: false });
  await e.ends(finished);
  await e.look();
  assert.match(await e.says(), /needs you · Ducky was restored from a copy/);
  assert.equal(judges(e).length, 0);
  assert.equal((await e.click("resume")).status, 200);
  await e.look();
  assert.equal(judges(e).length, 1);
});

test("An agent that ends without an answer after a restore needs the owner", async (t) => {
  const e = await investigating(t);
  backUp(e.dbPath, copy);
  await goBack(e);
  await e.post("plans", { type: "pause", paused: false });
  e.end(e.author);
  e.pass(10);
  await e.look();
  assert.match(await e.says(), /needs you/);
  assert.equal((await e.shown())!.events.at(-1)!.kind, "silent");
});

test("An agent can still answer after its owner resumes the task", async (t) => {
  const e = await investigating(t);
  await e.ends(asking);
  await e.look();
  await e.click("send", { text });
  await e.look();
  backUp(e.dbPath, copy);
  await goBack(e);
  await e.post("plans", { type: "pause", paused: false });
  assert.equal((await e.click("resume")).status, 200);
  await e.ends(finished);
  await e.look();
  assert.equal(judges(e).length, 1);
});
