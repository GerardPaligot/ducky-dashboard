import "../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { terminal } from "../command/flow.fixture.ts";
import { globalPrompt } from "../shared/launch.ts";
import { startsInProject } from "../shared/tasks.ts";
import { runLabel, stepState } from "../shared/workflows-words.ts";
import { aloneWorld, type Alone } from "./alone.fixture.ts";
import { type WorktreeList } from "../shared/schema/worktrees.ts";
import { talkPath } from "../shared/talks.ts";
import { ask, keyOf, question, row } from "./final.fixture.ts";
import { found } from "./local.fixture.ts";
import { branchHere, withLocalDefaults } from "./orchestrators/index.ts";
import { memory } from "./repositories.fixture.ts";
import { folder } from "../testing/folder.ts";
import { lead, noteOf, uuid } from "./workflows.fixture.ts";

// A project whose work stays on this Mac.

const promptsOf = ({ state }: Alone) =>
  [...state.started, ...state.sent, ...state.talks, ...state.asked].map(
    (s) => s.prompt,
  );

// Until its author committed the work and every reviewer ended without a finding.
async function finished(
  t: TestContext,
  given: Parameters<typeof aloneWorld>[1] = {},
) {
  const w = await aloneWorld(t, given);
  const l = await w.start();
  await l.writes();
  const commit = await l.commits();
  await l.reviews();
  await l.observe();
  return Object.assign(l, { commit, start: w.start });
}

const branchOf = ({ request }: Alone) => "ducky/" + request.requestId;

const taskOf = async (l: Alone) =>
  (await l.read()).tasks.find((task) => task.id === l.id);

test("The work of a folder without a service goes from its text to Done on this Mac", async (t) => {
  const w = await aloneWorld(t, { settings: { openPR: true } });
  const l = await w.start("Count the words", "Show how many words a page has.");
  const shown = await taskOf(l);
  assert.equal(shown?.title, "Count the words");
  await l.writes();
  assert.equal(await l.at(), "waiting commit");
  await l.commits();
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  const last = await l.fixes();
  await l.observe();
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  const { end, stays } = run.local!;
  assert.ok(stays);
  assert.deepEqual(end, {
    ...{ branch: branchOf(l), commit: last, path: l.path },
    ...{ files: ["src/app.ts"], count: 1 },
  });
  assert.deepEqual(
    run.steps.map((s) => s.id),
    ["code", "commit", "review", "fix"],
  );
  // Every agent knows the goal, and none of them hears of a pull request to open.
  const prompts = promptsOf(l);
  assert.equal(prompts.length, 4);
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /GitHub|\bgh\b|folder:|origin\/HEAD/);
    assert.match(prompt, /never push|do not push/i);
  }
  for (const { prompt } of l.state.started)
    assert.match(prompt, /> Show how many words a page has\./);
  assert.match(l.state.sent[0].prompt, /It has no CI/);
  assert.deepEqual(l.commands, []);
  // The owner says it once, and a second click changes nothing.
  for (const _ of [1, 2])
    assert.equal(
      (await l.post("workflows", { type: "done", id: run.id })).status,
      200,
    );
  const ended = await l.task();
  assert.deepEqual([ended.dismissed, ended.local!.done!.by], [true, "you"]);
  // Its steps stay done.
  assert.deepEqual(
    ended.steps.map((s) => stepState(ended, s.id)),
    run.steps.map((s) => stepState(run, s.id)),
  );
  assert.equal((await taskOf(l))!.completed, true);
});

for (const [how, merge] of [
  ["with a commit of its own", (l: Alone) => void l.main.merge(branchOf(l))],
  ["without one", (l: Alone) => memory.reset(l.root, branchOf(l))],
] as const)
  test(`Ducky sees a merge by hand ${how}, and the work is done`, async (t) => {
    const l = await finished(t);
    assert.equal((await l.task()).state.kind, "ready");
    l.main.commit();
    await l.observe();
    assert.equal((await l.task()).local!.done, undefined);
    merge(l);
    await l.observe();
    const { dismissed, local } = await l.task();
    assert.deepEqual([dismissed, local!.done?.by], [true, "branch"]);
    assert.equal((await taskOf(l))!.completed, true);
  });

test("After a squash, only the owner can tell that the work is done", async (t) => {
  const l = await finished(t);
  l.main.commit("The same work, squashed");
  memory.branch(l.root, "keep");
  await l.observe();
  const run = await l.task();
  assert.deepEqual([run.state.kind, run.local!.done], ["ready", undefined]);
  const done = await l.post("written/done", { id: l.id });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await l.task()).local!.done?.by, "you");
  assert.equal((await taskOf(l))!.completed, true);
});

test("More finished work asks Git nothing more at each check", async (t) => {
  const l = await finished(t);
  const questions = async () => {
    await l.observe();
    memory.asked();
    await l.observe();
    const asked = memory.asked().map(({ name }) => name);
    return asked.filter((n) =>
      /refs|branches|commitAt|contains|beyond/i.test(n),
    );
  };
  const one = await questions();
  const next = await l.start("Count the lines", "Show how many lines it has.");
  await next.writes();
  await next.commits();
  await next.reviews();
  await next.observe();
  assert.equal((await next.task()).state.kind, "ready");
  assert.deepEqual(await questions(), one);
  l.main.merge(branchOf(next));
  await l.observe();
  assert.equal((await next.task()).local!.done?.by, "branch");
});

test("Git that does not answer is no missing branch, so the work waits", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  await l.writes();
  const next = {
    ...{ id: "work:" + uuid(90), title: "Count the lines" },
    text: "Show how many lines it has.",
  };
  await w.post("written", { ...next, projectId: w.project.id });
  w.tasks.push({ ...next, url: "" } as (typeof w.tasks)[number]);
  await w.plan("earlier", {
    ...w.approved({ taskId: next.id }),
    workflow: undefined,
  });
  w.end("earlier");
  const noBranchRead = "Ducky cannot read the default branch of the folder.";
  const answers = memory.fail("slow", "refs");
  t.after(answers);
  await l.commits();
  const plan = async () => (await l.read()).plans!.list[0];
  assert.deepEqual((await plan())?.state, {
    ...{ kind: "waiting", note: noBranchRead },
  });
  assert.equal(await l.at(), "waiting commit", await noteOf(l));
  const before = l.state.started.length;
  answers();
  await l.observe();
  assert.equal(await l.at(), "waiting review", await noteOf(l));
  // The reviewer and the planned agent.
  assert.equal(l.state.started.length, before + 2);
});

test("A refresh asks Git again about finished work only after something changed", async (t) => {
  const l = await finished(t);
  const look = async () => {
    // Longer than Ducky keeps the files of a worktree.
    l.pass(1);
    memory.asked();
    const { agents } = await l.read();
    const asked = memory.asked().map(({ name }) => name);
    return {
      asked: asked.filter((n) => /beyond|commitAt|localDefault/i.test(n)),
      commits: agents.find((a) => a.id === l.author)!.unpushed?.commits,
    };
  };
  assert.equal((await look()).commits, 1);
  assert.deepEqual(await look(), { asked: [], commits: 1 });
  l.main.merge(branchOf(l));
  const after = await look();
  assert.deepEqual([after.commits, after.asked], [undefined, ["countBeyond"]]);
});

test("The work ends with one notification", async (t) => {
  const l = await finished(t);
  for (const _ of [1, 2, 3]) await l.observe();
  const news = await l.news();
  assert.equal(
    news.filter((k) => /workflow|run/.test(k)).length,
    1,
    news.join(),
  );
});

test("A restart keeps the work and still sees its merge", async (t) => {
  const l = await finished(t);
  const before = await l.task();
  await l.restart();
  await l.observe();
  assert.deepEqual((await l.task()).local, before.local);
  await l.restart(() => void l.main.merge(branchOf(l)));
  await l.observe();
  assert.equal((await l.task()).local!.done?.by, "branch");
});

test("The final check reads the work without a pull request, and sends it back", async (t) => {
  const w = await aloneWorld(t, { settings: { final: lead } });
  // Between the answer and the check of each minute, which this is about.
  w.byMinute();
  const l = await w.start();
  await l.writes();
  const first = await l.commits();
  await l.reviews();
  await l.observe();
  await l.observe();
  assert.equal(await l.at(), "waiting final", await noteOf(l));
  const check = () => l.state.asked.at(-1)!;
  const key = keyOf(check().prompt);
  assert.doesNotMatch(check().prompt, /pull request #|GitHub|\bgh\b|folder:/);
  assert.match(check().prompt, /no CI/);
  const { body } = await ask(l, undefined, key);
  assert.equal(body.work.commit, first);
  assert.equal(body.pullRequest, undefined);
  assert.match(body.task.text, /number of words/);
  // Its findings are in the review, so nothing is missing.
  assert.deepEqual(body.notRead, []);
  const sends = async (value: object) => {
    const { status, body } = await ask(l, value, keyOf(check().prompt));
    assert.equal(status, 200, JSON.stringify(body));
    // What the page says until the next check of Ducky.
    const { label } = runLabel(await l.task());
    l.end(l.agent(check().requestId));
    await l.observe();
    return label;
  };
  await sends({
    ...{ answer: "back", to: "findings", newCommit: true, commit: first },
    ...{ reason: "A test is missing.", decisions: [] },
  });
  await l.observe();
  const back = l.state.sent.at(-1)!.prompt;
  assert.match(back, /A test is missing/);
  assert.match(back, /Do not push/);
  l.change("src/app.test.ts");
  const second = l.commit("Add the test");
  l.end(l.author);
  await l.observe();
  await l.observe();
  const merging = await sends({
    ...{ answer: "merge", commit: second, decisions: [] },
    ...{ reason: "Every criterion is met.", proof: [row()] },
  });
  assert.equal(merging, "Finishing the work");
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.equal(run.local!.end!.commit, second);
  assert.equal(run.local!.end!.count, 2);
  // Nothing merged it.
  assert.deepEqual([l.state.merges, l.commands], [[], []]);
  assert.notEqual(memory.id(l.root, "main"), second);
});

test("An agent that changed nothing sends the owner to its answer, not to a pull request", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  l.says("Which language is it for?");
  l.pass(30);
  await l.observe();
  await l.observe();
  const note = await noteOf(l);
  assert.match(note!, /has no work to finish. Read its answer/);
  assert.doesNotMatch(note!, /pull request/);
});

test("Without a workflow, the work still ends on this Mac", async (t) => {
  const w = await aloneWorld(t, { settings: { on: false } });
  const l = await w.start();
  await l.writes();
  await l.commits();
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.deepEqual(
    run.steps.map((s) => s.id),
    ["code", "commit"],
  );
});

test("An origin that is not on GitHub is never asked for a pull request", async (t) => {
  const l = await finished(t, { remote: "git@code.example.com:team/app.git" });
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.deepEqual(l.commands, []);
});

test("Work that only the default branch of this computer has is not asked for again", async (t) => {
  const w = await aloneWorld(t, {
    remote: "git@code.example.com:team/app.git",
  });
  const l = await w.start();
  l.change();
  l.commit();
  // The owner merged it by hand, and origin went on without it.
  memory.reset(w.root, branchOf(l));
  memory.commit(w.github, "Something else");
  memory.fetch(w.root);
  w.end(l.author);
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  assert.match(await noteOf(w), /no work to finish/);
});

test("An origin that began with another commit does not replace the folder", async (t) => {
  const w = await aloneWorld(t, {
    remote: "git@code.example.com:team/app.git",
  });
  const here = w.main.commit("The first one of this folder");
  const l = await w.start();
  assert.equal(memory.id(l.path), here);
  await l.writes();
  const commit = await l.commits();
  await l.reviews();
  await l.observe();
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.equal(run.local!.end!.commit, commit);
});

test("A branch that the owner only tries is not the default branch", async (t) => {
  const w = await aloneWorld(t);
  // Nothing in Git says that this is the default branch.
  memory.renameBranch(w.root, "trunk");
  const again = await w.post("projects", {
    ...{ sourceId: w.root, workspaceId: w.root, orchestrators: [] },
    ...{ tasks: w.project.tasks, code: "none" },
  });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  w.state.base = "trunk";
  const l = await w.start();
  await l.writes();
  await l.commits();
  await l.reviews();
  await l.observe();
  memory.checkout(l.root, { create: "try" });
  l.main.merge(branchOf(l));
  await l.observe();
  assert.equal((await l.task()).local!.done, undefined);
  const { body: seen } = await l.get("changes?id=" + l.author);
  assert.equal(seen.base, "trunk", JSON.stringify(seen));
  assert.equal(seen.files.length, 1);
  l.pass(8 * 24 * 60);
  const own = async () =>
    ((await l.get("worktrees")).body as WorktreeList).worktrees.find(
      (x) => x.id === l.path,
    )!;
  assert.deepEqual([(await own()).group, (await own()).commits], ["risk", 1]);
  memory.checkout(l.root, "trunk");
  l.main.merge(branchOf(l));
  await l.observe();
  assert.equal((await l.task()).local!.done?.by, "branch");
});

test("The default branch is the one of origin, then what Ducky saw, then main", async () => {
  const there = folder("there");
  memory.init(there);
  memory.commit(there, "base");
  memory.renameBranch(there, "develop");
  const root = folder("here");
  memory.init(root, there);
  memory.connect(root, there);
  memory.fetch(root);
  memory.reset(root, "origin/develop");
  for (const name of ["develop", "trunk"]) memory.branch(root, name);
  const found = async (seen?: string) => {
    const git = withLocalDefaults(
      memory.git,
      () => true,
      () => seen,
    );
    const { branch, commits, refs } = (await branchHere(git, root)) ?? {};
    assert.equal(commits?.length, refs?.length);
    return [branch, refs?.length];
  };
  assert.deepEqual(await found(), ["main", 1]);
  assert.deepEqual(await found("trunk"), ["trunk", 1]);
  // One that is gone says nothing.
  assert.deepEqual(await found("gone"), ["main", 1]);
  memory.setDefault(root, "develop");
  assert.deepEqual(await found(), ["develop", 2]);
  assert.deepEqual(await found("trunk"), ["develop", 2]);
});

test("The owner answers the final check in the conversation of the work", async (t) => {
  const w = await aloneWorld(t, { settings: { final: lead } });
  const l = await w.start();
  await l.writes();
  const commit = await l.commits();
  await l.reviews();
  await l.observe();
  await l.observe();
  const check = l.state.asked.at(-1)!;
  const asked = { commit, decisions: [], reason: "Read all of it." };
  const { status } = await ask(
    l,
    { ...asked, ...question },
    keyOf(check.prompt),
  );
  assert.equal(status, 200);
  l.end(l.agent(check.requestId));
  await l.observe();
  const key = /Bearer ([\w-]{43})"/.exec(
    (l.state.asked.at(-1) ?? l.state.talks.at(-1)!).prompt,
  )![1];
  const talking = l.talk();
  const said = await ask(
    l,
    { do: "answer", once: "one", answer: { ...asked, answer: "merge" } },
    key,
    talkPath,
  );
  assert.equal(said.status, 200, JSON.stringify(said.body));
  const seen = await ask(l, undefined, key, talkPath);
  assert.doesNotMatch(JSON.stringify(seen.body), /folder:/);
  l.end(talking);
  await l.observe();
  const run = await l.task();
  assert.equal(run.state.kind, "ready");
  assert.equal(run.checks!.at(-1)!.answer!.kind, "merge");
  assert.deepEqual([l.state.merges, l.commands], [[], []]);
});

test("The text of a work never changes once its agent started", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start("One", "Do one thing.");
  const save = (title: string, id = l.id) =>
    l.post("written", {
      id,
      projectId: l.project.id,
      title,
      text: "Do one thing.",
    });
  assert.equal((await save("One")).status, 200);
  const { body, status } = await save("Two");
  assert.equal(status, 409);
  assert.match(body.error, /already started/);
  assert.equal((await save("Two", "work:" + uuid(90))).status, 200);
});

test("The Mac opens the folder of finished work, while it is there", async (t) => {
  const l = await finished(t);
  const { id } = await l.task();
  const open = (run: string) => l.post("workflows/folder", { id: run });
  const { act } = terminal(l);
  const { code, text } = await act("do", "folder", l.id);
  assert.equal(code, 0, text);
  assert.deepEqual(l.opened, [l.path]);
  assert.equal((await open(uuid(91))).status, 404);
  rmSync(l.path, { recursive: true });
  const gone = await open(id);
  assert.equal(gone.status, 404);
  assert.match(gone.body.error, /not on this Mac any more/);
  assert.equal(l.opened.length, 1);
});

test("Where nothing can show a folder, Ducky says to copy its path", async (t) => {
  const l = await finished(t, { shows: false });
  const { id } = await l.task();
  const { body, status } = await l.post("workflows/folder", { id });
  assert.deepEqual(
    [status, body.error],
    [409, "This computer cannot show a folder. Copy its path instead."],
  );
});

test("Only its project starts another agent for the text of the owner", async (t) => {
  const l = await finished(t);
  const request = {
    ...{ requestId: uuid(93), orchestrator: "paseo" as const },
    ...{ provider: "codex" as const, profile: "auto" as const },
    ...{ instructions: "Go on", taskId: l.id },
  };
  const before = l.state.started.length;
  const { body, status } = await l.post("action", {
    ...{ ...request, type: "start" },
    prompt: globalPrompt(request),
  });
  assert.deepEqual([status, body.error], [409, startsInProject]);
  assert.equal(l.state.started.length, before);
});
