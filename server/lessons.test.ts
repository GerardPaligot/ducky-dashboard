import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { lessonPath } from "../shared/lessons.ts";
import { type Thread } from "../shared/findings.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type LessonRequest } from "../shared/schema/lessons.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer,
  ask as check,
  checkers,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { follow, found, setPlace } from "./local.fixture.ts";
import {
  automatic,
  lead,
  minute,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const day = 24 * 60;

const teacher = uuid(40);

// One comment of each pull request, whose ID is the number with 0 at the end.
const idOf = (pull: number) => pull * 10;

type Rule = Record<string, unknown>;

const rule = (pulls: number[], more: Rule = {}): Rule => ({
  ...{ type: "add", how: "test", text: "Each date has a time zone." },
  ...{ file: "src/dates.test.ts", comments: pulls.map(idOf), ...more },
});

// A project with an Assistant, and this many merged pull requests, a minute apart. The
// reviewers found one problem in each, and it was fixed.
async function start(
  t: TestContext,
  merged = 4,
  settings: Partial<Workflow> = {},
) {
  const w = await world(t, settings);
  const pulls: { number: number; mergedAt: string }[] = [];
  const threads = new Map<number, Thread[]>();
  const reads: number[] = [];
  const fixed = (id: number, more: Partial<Thread> = {}): Thread => ({
    ...thread(id),
    ...{ at: new Date().toISOString(), resolved: true, answered: true },
    ...{ robot: true, fix: "a".repeat(7), ...more },
  });
  const merge = (count: number) => {
    for (let i = 0; i < count; i++) {
      const number = 101 + pulls.length;
      w.pass(1);
      pulls.push({ number, mergedAt: new Date().toISOString() });
      threads.set(number, [fixed(idOf(number))]);
    }
  };
  const readFindings = w.services.readFindings;
  w.services.readMergedTimes = async () => {
    if (w.state.githubDown) throw Error("private");
    return pulls.toReversed();
  };
  w.services.readFindings = async (repository, number, ...rest) => {
    const own = threads.get(number);
    if (!own) return readFindings(repository, number, ...rest);
    reads.push(number);
    return { head: "", threads: own };
  };
  const bot: Bot = {
    ...{ id: teacher, sourceId: w.root, name: "Mole", picture: "cat" },
    ...{ kind: "assistant", comments: false, instructions: "Be kind." },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  };
  await w.post("bots", { type: "save", bots: [bot] });
  merge(merged);
  const send = (request: LessonRequest) => w.post("lessons", request);
  const learners = () =>
    w.state.started.filter((s) => s.prompt.includes(lessonPath));
  const key = (n = -1) =>
    /Bearer ([\w-]{43})"/.exec(learners().at(n)!.prompt)![1];
  const l = {
    ...{ w, bot, pulls, threads, reads, fixed, merge, send, learners, key },
    learn: () => send({ type: "learn", projectId: w.project.id }),
    async ask(body?: object, bearer = key(), path = lessonPath) {
      const response = await fetch(w.page().origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + bearer,
          ...(body && { "content-type": "application/json" }),
        },
        body: body && JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    all: async () => (await w.read()).lessons!,
    async last() {
      return (await l.all()).list.find((x) => x.projectId === w.project.id);
    },
    kind: async () => (await l.last())?.state.kind,
    // An agent learns this, and ends.
    async taught(rules: Rule[], more: object = {}) {
      assert.equal((await l.learn()).status, 200);
      const { status, body } = await l.ask({ rules, ...more });
      assert.equal(status, 200, JSON.stringify(body));
      w.end(w.agent(learners().at(-1)!.requestId));
      return (await l.last())!;
    },
    async problems(rules: Rule[], more: object = {}) {
      const { status, body } = await l.ask({ rules, ...more });
      assert.equal(status, 400, JSON.stringify(body));
      return (body.problems as { at: string; problem: string }[]).map(
        (p) => `${p.at}: ${p.problem}`,
      );
    },
    async decide(n: number, answer?: "accepted" | "refused", text?: string) {
      const { id, rules } = (await l.last())!;
      return send({
        ...{ type: "decide", id, rule: rules[n].id, answer, text },
      });
    },
    close: async () => send({ type: "close", id: (await l.last())!.id }),
    // What the form sends to write the accepted rules.
    async apply(more: Partial<LaunchRequest> = {}) {
      w.state.lessons = await l.all();
      const [{ id }] = w.state.lessons.list;
      return w.approved({ taskId: undefined, lessons: id, ...more });
    },
  };
  return l;
}

const look = async (w: World, minutes = 1) => {
  w.pass(minutes);
  await w.observe();
};

test("One agent reads the comments of the merged pull requests, and the owner gets its rules with the numbers of Ducky", async (t) => {
  const l = await start(t);
  const [one, two] = [101, 102];
  l.threads.get(one)!.push(
    // A person wrote in this one, so nobody reads it.
    l.fixed(7, { robot: false }),
    l.fixed(8, { fix: undefined }),
    l.fixed(9, { fix: undefined, answered: false, resolved: false }),
  );
  l.threads.set(two, []);
  assert.equal((await l.learn()).status, 200);
  assert.equal(await l.kind(), "working");
  const [{ account, prompt }] = l.learners();
  assert.equal(account, "codex");
  assert.match(prompt, /Be kind\.$/);
  assert.match(prompt, /Never change a file, commit, push/);
  const { body, status } = await l.ask();
  assert.equal(status, 200);
  assert.deepEqual(
    body.pullRequests.map((p: { number: number }) => p.number),
    [104, 103, 101],
  );
  assert.deepEqual(body.pullRequests[2].comments, [
    { id: 1010, result: "fixed", fixed: true },
    { id: 8, result: "refused", fixed: false },
    { id: 9, result: "open", fixed: false },
  ]);
  assert.deepEqual(body.withoutComments, [two]);
  // The text of other people never comes with this command.
  assert.match(body.read, /\.user\.login == "sample-owner"/);
  assert.match(body.read, /test\("🤖\\\\s\*\\\\z"\)/);
  const sent = [
    rule([101, 103, 104], { comments: [1010, 1030, 1040, 1040] }),
    {
      ...{ type: "remove", text: "Use tabs.", file: "AGENTS.md" },
      reason: "The formatter does it.",
    },
  ];
  assert.deepEqual((await l.ask({ rules: sent })).body, {
    taken: true,
    rules: 2,
  });
  const { rules, state } = (await l.last())!;
  assert.equal(state.kind, "proposed");
  assert.deepEqual(rules[0].type === "add" && rules[0].comments, [
    { id: 1010, pull: 101 },
    { id: 1030, pull: 103 },
    { id: 1040, pull: 104 },
  ]);
  assert.deepEqual([rules[1].type, rules[1].text], ["remove", "Use tabs."]);
  // The card asks the owner, so the agent does not.
  l.w.end(l.w.agent(l.learners()[0].requestId));
  const { agents } = await l.w.read();
  assert.equal(agents.at(-1)!.progress!.kind, "finished");
  // Its work is over, and so is its key.
  assert.equal((await l.ask({ rules: [] })).status, 401);
  assert.equal((await l.ask()).status, 401);
});

test("The key opens only the reviews of its project, and the token of the page does not open them", async (t) => {
  const l = await start(t);
  await l.learn();
  const snapshot = await l.ask(undefined, l.key(), "/api/snapshot");
  assert.equal(snapshot.status, 403);
  assert.match(snapshot.body.error, /only read the reviews/);
  assert.equal(
    (await l.ask({ type: "learn" }, l.key(), "/api/lessons")).status,
    403,
  );
  assert.equal((await l.ask(undefined, "x".repeat(43))).status, 401);
  assert.equal((await l.w.post("lesson", { rules: [] })).status, 401);
  // Nothing that Ducky keeps or shows has the key.
  assert.ok(!JSON.stringify(await l.w.read()).includes(l.key()));
});

test("Nothing starts without enough pull requests, without an Assistant or without GitHub", async (t) => {
  const l = await start(t, 2);
  const few = await l.learn();
  assert.equal(few.status, 409);
  assert.match(few.body.error, /^2 pull requests were merged/);
  l.merge(1);
  l.w.state.githubDown = true;
  assert.equal((await l.learn()).status, 502);
  l.w.state.githubDown = false;
  await l.w.post("bots", { type: "delete", id: teacher });
  const nobody = await l.learn();
  assert.match(nobody.body.error, /no Assistant/);
  assert.equal(l.learners().length, 0);
  assert.equal(await l.kind(), undefined);
});

test("Two starts at the same time are one agent", async (t) => {
  const l = await start(t);
  const both = await Promise.all([l.learn(), l.learn()]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
  assert.equal(l.learners().length, 1);
  // Neither does the next click, until the owner decided.
  assert.equal((await l.learn()).status, 409);
  await l.ask({ rules: [rule([101, 102, 103])] });
  assert.match((await l.learn()).body.error, /Decide about the proposals/);
});

test("Ducky says what it cannot read, and the owner sees nothing of it", async (t) => {
  const l = await start(t);
  l.threads.get(104)![0].fix = undefined;
  await l.learn();
  for (const body of [{ rule: [] }, { rules: [{ type: "add" }] }]) {
    const { status, body: said } = await l.ask(body);
    assert.equal(status, 400);
    assert.ok(said.problems.length && said.how.send);
  }
  assert.deepEqual(await l.problems([rule([101, 102])]), [
    "rules.0.comments: The problem came back in 2 pull requests, and 3 are needed.",
  ]);
  assert.deepEqual(await l.problems([rule([101, 102, 103, 104, 999])]), [
    "rules.0.comments: The comment 1040 was not fixed.",
    "rules.0.comments: The comment 9990 is not in the list of Ducky.",
  ]);
  const six = Array.from({ length: 6 }, (_, i) =>
    rule([101, 102, 103], { text: "Rule " + i }),
  );
  assert.match((await l.problems(six))[0], /^rules: /);
  for (const file of ["/etc/hosts", "../a.md", "a/../../b", "~/x", "C:\\x"])
    assert.match(
      (await l.problems([rule([101, 102, 103], { file })]))[0],
      /^rules\.0\.file: /,
    );
  assert.equal(await l.kind(), "working");
  // It ends without a better answer.
  l.w.end(l.w.agent(l.learners()[0].requestId));
  await look(l.w, 5);
  const { state } = (await l.last())!;
  assert.equal(state.kind, "stopped");
  assert.match("reason" in state ? state.reason : "", /without an answer/);
  assert.equal((await l.ask({ rules: [] })).status, 401);
  // What it read is still new for the next one.
  assert.equal((await l.learn()).status, 200);
  assert.equal((await l.ask()).body.pullRequests.length, 4);
});

test("A rule never has something private, from the agent or from the owner", async (t) => {
  const l = await start(t);
  const { readSources } = l.w.services;
  l.w.services.readSources = async (...asked) => {
    const found = await readSources(...asked);
    const hidden = { id: "1234567890123", title: "A sample hidden plan" };
    return { ...found, tasks: [...found.tasks, { ...hidden, url: "" }] };
  };
  await l.learn();
  for (const [text, what] of [
    ["See https://app.asana.com/0/1/2 first.", /a link to a task/],
    ["As 1234567890123 says.", /the ID of a task/],
    ["Read /Users/sample/notes.md.", /a path of this computer/],
    ["Never write password: hunter2hunter2.", /like a secret/],
    ["Ask sample@example.com.", /an email address/],
    ["Follow a sample  HIDDEN plan here.", /the title of a task/],
  ] as const) {
    const [problem] = await l.problems([rule([101, 102, 103], { text })]);
    assert.match(problem, what);
  }
  await l.ask({ rules: [rule([101, 102, 103])] });
  const refused = await l.decide(0, "accepted", "Read ~/notes.md.");
  assert.equal(refused.status, 400);
  assert.equal((await l.decide(0, "accepted", "Use UTC.")).status, 200);
  const [mine] = (await l.last())!.rules;
  assert.deepEqual([mine.text, mine.answer], ["Use UTC.", "accepted"]);
});

test("Without a rule worth it, the owner reads that, and the next agent reads only what came since", async (t) => {
  const l = await start(t);
  const { rules, state } = await l.taught([]);
  assert.deepEqual([rules, state.kind], [[], "empty"]);
  assert.equal((await l.learn()).status, 409);
  l.merge(60);
  assert.equal((await l.learn()).status, 200);
  await l.ask();
  const last = (await l.last())!;
  // The latest 50 of the 60 new ones.
  assert.deepEqual(
    [last.pulls.length, last.pulls[0].number, last.pulls.at(-1)!.number],
    [50, 164, 115],
  );
});

test("A refused rule comes back only when twice as many comments are about it", async (t) => {
  const l = await start(t, 3);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "refused");
  await l.close();
  assert.equal(await l.kind(), undefined);
  l.merge(3);
  await l.learn();
  const { refusedRules } = (await l.ask()).body;
  assert.equal(refusedRules.length, 1);
  const [{ comments, id }] = refusedRules;
  assert.equal(comments, 3);
  // In the same words, with other signs.
  const again = rule([104, 105, 106], { text: "Each date has a TIME zone" });
  assert.match((await l.problems([again]))[0], /The owner refused this rule/);
  // Five are fewer than six.
  await l.ask({ rules: [], again: [{ id, comments: [1040, 1050] }] });
  assert.equal(await l.kind(), "empty");
  l.w.end(l.w.agent(l.learners().at(-1)!.requestId));
  l.merge(3);
  const { rules, state } = await l.taught([], {
    again: [{ id, comments: [1070] }],
  });
  assert.equal(state.kind, "proposed");
  const [back] = rules;
  assert.ok(back.type === "add" && back.again);
  assert.deepEqual([back.id, back.comments.length], [id, 6]);
  assert.equal(back.answer, undefined);
  // Refused once more, it needs twelve.
  await l.decide(0, "refused");
  await l.close();
  l.merge(3);
  const next = await l.taught([], { again: [{ id, comments: [1100] }] });
  assert.equal(next.state.kind, "empty");
});

test("One agent writes only the accepted rules, once the owner decided about each", async (t) => {
  const l = await start(t, 4, automatic);
  await l.taught([
    rule([101, 102, 103]),
    rule([102, 103, 104], {
      text: "Never log a name.",
      how: "check",
      file: ".github/workflows/ci.yml",
    }),
  ]);
  const count = l.w.state.started.length;
  await l.decide(0, "accepted", "Each date has a zone.\nNo exception.");
  const early = await l.w.post("launch", await l.apply());
  assert.equal(early.status, 409);
  assert.match(early.body.error, /Accept or refuse each rule/);
  await l.decide(1, "refused");
  const request = await l.apply();
  assert.match(
    request.prompt,
    /> Each date has a zone\.\n {3}> No exception\./,
  );
  assert.doesNotMatch(request.prompt, /Never log a name/);
  // Another device changed a rule since the form opened.
  await l.decide(0, "accepted", "Each date has a zone.");
  const late = await l.w.post("launch", request);
  assert.equal(late.status, 409);
  const good = await l.apply();
  const twin = { ...(await l.apply()) };
  const answers = await Promise.all([
    l.w.post("launch", good),
    l.w.post("launch", twin),
  ]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.equal(l.w.state.started.length, count + 1);
  const { state } = (await l.last())!;
  assert.equal(state.kind, "applied");
  const run = await l.w.run();
  assert.deepEqual(
    [run.lessons, run.title, run.taskId],
    [(await l.last())!.id, "Project rules", undefined],
  );
  // The refused one is remembered.
  l.merge(3);
  await l.send({ type: "close", id: (await l.last())!.id });
  await l.learn();
  assert.deepEqual(
    (await l.ask()).body.refusedRules.map((r: { text: string }) => r.text),
    ["Never log a name."],
  );
});

test("A start that fails keeps the proposals, and so does an agent that stops", async (t) => {
  const l = await start(t, 4, automatic);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  l.w.state.accounts = false;
  assert.equal((await l.w.post("launch", await l.apply())).status, 409);
  assert.equal(await l.kind(), "proposed");
  l.w.state.accounts = true;
  const request = await l.apply();
  assert.equal((await l.w.post("launch", request)).status, 200);
  const { id } = (await l.last())!;
  assert.equal((await l.send({ type: "reopen", id })).status, 409);
  l.w.end(l.w.agent(request.requestId), { status: "failed" });
  await look(l.w, 5);
  assert.equal((await l.w.run()).state.kind, "stopped");
  assert.equal((await l.send({ type: "reopen", id })).status, 200);
  assert.equal(await l.kind(), "proposed");
});

test("An agent that stopped with a pull request keeps its rules, and one that is shown again is over", async (t) => {
  const l = await start(t, 4, automatic);
  await l.taught([
    rule([101, 102, 103]),
    rule([102, 103, 104], { text: "Never log a name." }),
  ]);
  await l.decide(0, "accepted");
  await l.decide(1, "refused");
  const request = await l.apply();
  // Started without the next steps, so Ducky follows no pull request.
  assert.equal(
    (await l.w.post("launch", { ...request, workflow: undefined })).status,
    200,
  );
  const { id } = (await l.last())!;
  const again = () => l.send({ type: "reopen", id });
  l.w.write(request);
  l.w.openPull(request);
  await look(l.w, 5);
  const open = await again();
  assert.equal(open.status, 409);
  assert.match(open.body.error, /^#7 has these rules/);
  l.w.state.githubDown = true;
  assert.equal((await again()).status, 502);
  l.w.state.githubDown = false;
  l.w.state.pullState = "MERGED";
  assert.equal((await again()).status, 409);
  l.w.state.pullState = "CLOSED";
  assert.equal((await again()).status, 200);
  assert.equal(await l.kind(), "proposed");
  // The owner takes the refusal back, and nothing remembers it.
  await l.decide(1);
  await l.close();
  l.merge(3);
  await l.learn();
  assert.deepEqual((await l.ask()).body.refusedRules, []);
});

test("Rules whose agent stopped wait for the owner, and its workflow ends when they are shown again", async (t) => {
  const l = await start(t, 10, automatic);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const request = await l.apply();
  assert.equal((await l.w.post("launch", request)).status, 200);
  l.w.end(l.w.agent(request.requestId), { status: "failed" });
  await look(l.w, 5);
  // Neither the owner nor the week can hide them with new ones.
  l.merge(10);
  const hides = await l.learn();
  assert.equal(hides.status, 409);
  assert.match(hides.body.error, /Show them again or close them/);
  await l.send({ type: "weekly", projectId: l.w.project.id, on: true });
  await look(l.w, 8 * day);
  assert.equal(await l.kind(), "applied");
  const { id } = (await l.last())!;
  assert.equal((await l.send({ type: "reopen", id })).status, 200);
  assert.equal((await l.w.run()).dismissed, true);
});

test("No other agent learns before a pull request has the accepted rules, also without a workflow", async (t) => {
  const l = await start(t, 10, automatic);
  const { id: projectId } = l.w.project;
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const request = { ...(await l.apply()), workflow: undefined };
  assert.equal((await l.w.post("launch", request)).status, 200);
  l.merge(10);
  await l.send({ type: "weekly", projectId, on: true });
  const refused = async (reason: RegExp, status = 409) => {
    const { body, status: got } = await l.learn();
    assert.equal(got, status);
    assert.match(body.error, reason);
    await look(l.w, 8 * day);
    assert.equal(await l.kind(), "applied");
  };
  await refused(/still writes the last rules/);
  l.w.write(request);
  await look(l.w, 5);
  await refused(/Show them again or close them/);
  l.w.openPull(request);
  l.w.state.pullState = "CLOSED";
  await refused(/Show them again or close them/);
  l.w.state.pullState = "MERGED";
  assert.equal((await l.learn()).status, 200);
});

test("A pull request that the owner closed without a merge does not have the rules", async (t) => {
  const l = await start(t, 10, automatic);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const request = await l.apply();
  await l.w.post("launch", request);
  l.w.write(request);
  l.w.openPull(request);
  await look(l.w);
  assert.equal((await l.w.run()).pull?.number, 7);
  l.w.state.pullState = "CLOSED";
  await look(l.w, 5);
  l.merge(10);
  assert.match((await l.learn()).body.error, /No pull request has the last/);
  await l.send({ type: "weekly", projectId: l.w.project.id, on: true });
  await look(l.w, 8 * day);
  assert.equal(await l.kind(), "applied");
});

test("The rules of the next lesson leave the workflow of the last ones alone", async (t) => {
  const l = await start(t, 4, automatic);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const first = await l.apply();
  await l.w.post("launch", first);
  l.w.write(first);
  l.w.openPull(first);
  await look(l.w);
  const before = await l.w.run(first.requestId);
  assert.equal(before.state.kind, "waiting");
  l.merge(3);
  await l.taught([rule([105, 106, 107], { text: "Never log a name." })]);
  await l.decide(0, "accepted");
  const second = await l.apply();
  assert.equal((await l.w.post("launch", second)).status, 200);
  const after = await l.w.run(first.requestId);
  assert.deepEqual([after.state.kind, after.dismissed], ["waiting", undefined]);
  assert.equal((await l.w.run(second.requestId)).state.kind, "waiting");
});

test("A rule that came back is refused as before once its proposals are shown again", async (t) => {
  const l = await start(t, 3, automatic);
  await l.taught([rule([101, 102, 103])]);
  const { id } = (await l.last())!.rules[0];
  await l.decide(0, "refused");
  await l.close();
  l.merge(3);
  await l.taught([], { again: [{ id, comments: [1040, 1050, 1060] }] });
  await l.decide(0, "accepted");
  const request = await l.apply();
  await l.w.post("launch", request);
  l.w.end(l.w.agent(request.requestId), { status: "failed" });
  await look(l.w, 5);
  const lesson = (await l.last())!.id;
  assert.equal((await l.send({ type: "reopen", id: lesson })).status, 200);
  await l.decide(0);
  await l.close();
  l.merge(3);
  await l.learn();
  const { refusedRules } = (await l.ask()).body;
  assert.deepEqual(
    refusedRules.map((r: { id: string }) => r.id),
    [id],
  );
});

test("Every week asks again soon when GitHub did not answer", async (t) => {
  const l = await start(t, 10);
  l.w.state.githubDown = true;
  const { id: projectId } = l.w.project;
  await l.send({ type: "weekly", projectId, on: true });
  await look(l.w);
  assert.equal(l.learners().length, 0);
  l.w.state.githubDown = false;
  await look(l.w);
  assert.equal(l.learners().length, 1);
});

test("A decision without new words keeps those of another device", async (t) => {
  const l = await start(t);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, undefined, "From the phone.");
  await l.decide(0, "accepted");
  const [{ answer: given, text }] = (await l.last())!.rules;
  assert.deepEqual([given, text], ["accepted", "From the phone."]);
});

test("Ducky never merges the rules, also when the Chief of Staff merges the others", async (t) => {
  const l = await start(t, 4, {
    ...{ ...automatic, review: undefined, final: lead },
  });
  l.w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(l.w, "lead");
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const request = await l.apply();
  assert.equal(request.workflow!.final!.byYou, true);
  // A page that leaves it out changes nothing.
  const { byYou: _, ...final } = request.workflow!.final!;
  const sly = { ...request, workflow: { ...request.workflow, final } };
  assert.equal((await l.w.post("launch", sly)).status, 409);
  assert.equal((await l.w.post("launch", request)).status, 200);
  l.w.write(request);
  l.w.openPull(request, mergeable);
  await look(l.w);
  await look(l.w);
  await answer(l.w, { answer: "merge" });
  l.w.end(l.w.agent(checkers(l.w)[0].requestId));
  for (let i = 0; i < 4; i++) await look(l.w, 5);
  assert.deepEqual(l.w.state.merges, []);
  assert.equal((await l.w.run()).state.kind, "ready");
});

test("Comments that Ducky cannot read stop the answer, so none of them is lost", async (t) => {
  const l = await start(t);
  const { readFindings } = l.w.services;
  await l.learn();
  l.w.services.readFindings = async (repository, number, ...rest) => {
    if (number === 102) throw Error("private");
    return readFindings(repository, number, ...rest);
  };
  const blind = await l.ask();
  assert.equal(blind.status, 502);
  assert.match(blind.body.error, /Ask again in a minute/);
  assert.equal((await l.ask({ rules: [] })).status, 502);
  assert.equal(await l.kind(), "working");
  l.w.services.readFindings = readFindings;
  assert.equal((await l.ask()).body.pullRequests.length, 4);
  assert.equal((await l.ask({ rules: [] })).status, 200);
});

test("Without the current titles of Asana, Ducky takes no rule", async (t) => {
  const l = await start(t);
  l.w.sql("UPDATE projects SET taskSource='asana:project:70'");
  let down = true;
  // The list of the page is older, and does not have this task yet.
  l.w.services.readProjectSources = async () => ({
    ...{ prs: [], tasks: [{ id: "123", title: "A new sample plan", url: "" }] },
    errors: down ? { asana: "Asana did not answer." } : {},
  });
  await l.learn();
  const good = [rule([101, 102, 103])];
  assert.equal((await l.ask({ rules: good })).status, 502);
  down = false;
  const text = "As in a new sample plan.";
  const [problem] = await l.problems([rule([101, 102, 103], { text })]);
  assert.match(problem, /the title of a task/);
  assert.equal((await l.ask({ rules: good })).status, 200);
  down = true;
  // Only new words need them.
  assert.equal((await l.decide(0, "accepted", "Use UTC.")).status, 502);
  assert.equal((await l.decide(0, "accepted")).status, 200);
});

test("An agent whose project or tool is gone does not hold the reviews", async (t) => {
  const l = await start(t);
  await l.learn();
  const close = async () => l.send({ type: "close", id: (await l.last())!.id });
  assert.equal((await close()).status, 409);
  l.w.state.hiding = ["paseo"];
  await look(l.w);
  await look(l.w, 10);
  const { state } = (await l.last())!;
  assert.equal(state.kind, "stopped", JSON.stringify(state));
  l.w.state.hiding = [];
  await look(l.w, 10);
  assert.equal((await l.learn()).status, 200);
  l.w.state.down = ["paseo"];
  await look(l.w, 10);
  assert.equal(await l.kind(), "working");
  const last = l.key();
  assert.equal((await close()).status, 200);
  l.w.state.down = [];
  await look(l.w, 10);
  assert.equal((await l.ask(undefined, last)).status, 401);
});

test("The owner can have an underscore in the name of the account, and nothing that a shell reads", async (t) => {
  const l = await start(t);
  const named = (account: string) => {
    l.w.services.readCommenter = async () => ({ account, audience: "private" });
  };
  await l.learn();
  named("sample_corp");
  assert.match((await l.ask()).body.read, /"sample_corp"/);
  named('x" or true');
  const strange = await l.ask();
  assert.equal(strange.status, 502);
  assert.equal(strange.body.read, undefined);
});

test("Every week stops at once when the owner turns it off during a start", async (t) => {
  const l = await start(t, 10);
  l.w.bots.length = 0;
  const bot = {
    ...l.bot,
    settings: { ...l.bot.settings, orchestrator: "orca" },
  };
  await l.w.post("bots", { type: "save", bots: [bot] });
  const { id: projectId } = l.w.project;
  await l.send({ type: "weekly", projectId, on: true });
  l.w.state.queue = () => l.send({ type: "weekly", projectId, on: false });
  await look(l.w);
  await look(l.w);
  assert.equal(l.learners().length, 0);
  assert.equal(await l.kind(), undefined);
});

test("The pull request of the rules follows the workflow, and its final check knows them", async (t) => {
  const l = await start(t, 4, {
    ...{ ...automatic, review: undefined, final: lead },
  });
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const request = await l.apply();
  assert.equal((await l.w.post("launch", request)).status, 200);
  l.w.write(request);
  l.w.openPull(request, mergeable);
  await look(l.w);
  await look(l.w);
  const [{ prompt }] = checkers(l.w);
  assert.match(prompt, /The owner accepted some rules of the project/);
  const { body } = await check(l.w);
  assert.match(body.goal, /accepted some rules/);
  assert.deepEqual(body.rules, [
    {
      ...{ type: "add", text: "Each date has a time zone." },
      ...{ file: "src/dates.test.ts", how: "test" },
    },
  ]);
  await answer(l.w, { answer: "merge" });
  await look(l.w);
  assert.equal((await l.w.run()).state.kind, "ready");
});

test("Every week starts only when it is on, with ten merged pull requests, and once", async (t) => {
  const l = await start(t, 10);
  const { id: projectId } = l.w.project;
  await look(l.w);
  assert.equal(l.learners().length, 0);
  await l.send({ type: "weekly", projectId, on: true });
  assert.deepEqual((await l.all()).weekly, [projectId]);
  await look(l.w);
  assert.equal(l.learners().length, 1);
  await l.ask({ rules: [] });
  l.w.end(l.w.agent(l.learners()[0].requestId));
  l.merge(9);
  // The week is over, and nine are too few.
  await look(l.w, 8 * day);
  assert.equal(l.learners().length, 1);
  l.merge(1);
  await look(l.w, 61);
  assert.equal(l.learners().length, 2);
  // The proposals wait for the owner, so no other one starts.
  await l.ask({ rules: [rule([111, 112, 113])] });
  l.merge(10);
  await look(l.w, 8 * day);
  assert.equal(l.learners().length, 2);
  await l.close();
  await l.send({ type: "weekly", projectId, on: false });
  await look(l.w, 8 * day);
  assert.equal(l.learners().length, 2);
});

test("The agent of the week waits for a free place, for the switch and for its account", async (t) => {
  const l = await start(t, 10, automatic);
  const { id: projectId } = l.w.project;
  const waits = async () => {
    const { state } = (await l.last())!;
    return state.kind === "waiting" ? state : undefined;
  };
  // An agent of a workflow has the only place.
  await l.w.limit({ type: "mac", running: 1 });
  const before = await l.w.launch();
  l.w.write(before);
  l.w.openPull(before);
  await look(l.w);
  await l.send({ type: "weekly", projectId, on: true });
  await look(l.w);
  assert.equal((await waits())?.queue?.by, "mac");
  assert.equal(l.learners().length, 0);
  // Then its account is over the limit.
  await l.w.limit({ type: "mac", running: "none" });
  const at = new Date().toISOString();
  const resetsAt = new Date(Date.now() + 60 * minute).toISOString();
  l.w.state.quotas.paseo = [
    {
      ...{ provider: "codex", account: "codex", at },
      windows: [{ kind: "session", used: 95, resetsAt }],
    },
  ];
  await look(l.w);
  await look(l.w);
  assert.equal((await waits())?.queue?.account?.account, "codex");
  assert.equal(l.learners().length, 0);
  assert.ok((await l.w.news()).includes("quota-waiting"));
  l.w.state.quotas.paseo = [];
  await l.w.post("plans", { type: "pause", paused: true });
  await look(l.w, 61);
  assert.equal((await waits())?.queue?.by, "switch");
  await l.w.post("plans", { type: "pause", paused: false });
  await look(l.w);
  assert.equal(l.learners().length, 1);
  assert.equal(await l.kind(), "working");
  // It counts in the limits, unlike one that the owner starts.
  const [mine] = (await l.w.read()).assignments!.filter(
    (a) => a.profile === "lesson-finder",
  );
  assert.equal(mine.planned, true);
  await look(l.w);
  const news = (await l.w.read()).activity!;
  assert.equal(
    news.find((a) => a.kind === "plan-started")!.title,
    "Learn from the reviews",
  );
});

test("The owner can start at once what waits, or cancel it", async (t) => {
  const l = await start(t, 10);
  const { id: projectId } = l.w.project;
  await l.w.post("plans", { type: "pause", paused: true });
  await l.send({ type: "weekly", projectId, on: true });
  await look(l.w);
  assert.equal(await l.kind(), "waiting");
  assert.equal((await l.learn()).status, 200);
  assert.equal(l.learners().length, 1);
  await l.ask({ rules: [] });
  await l.close();
  l.w.end(l.w.agent(l.learners()[0].requestId));
  l.merge(10);
  await look(l.w, 8 * day);
  assert.equal(await l.kind(), "waiting");
  await l.send({ type: "weekly", projectId, on: false });
  assert.notEqual(await l.kind(), "waiting");
});

test("A rule to remove that the owner refused never comes back, and one that nobody decided can", async (t) => {
  const l = await start(t);
  const remove = (text: string) => ({
    ...{ type: "remove", text, file: "AGENTS.md", reason: "Nobody needs it." },
  });
  await l.taught([remove("Use tabs."), remove("Sort the imports.")]);
  await l.decide(0, "refused");
  await l.close();
  l.merge(3);
  await l.learn();
  assert.match(
    (await l.problems([remove("use tabs")]))[0],
    /The owner refused this rule/,
  );
  const { body } = await l.ask({ rules: [remove("Sort the imports.")] });
  assert.equal(body.rules, 1);
});

test("Ducky takes back a decision, and nobody decides about proposals that are over", async (t) => {
  const l = await start(t);
  const { id, rules } = await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "refused");
  await l.decide(0);
  assert.equal((await l.last())!.rules[0].answer, undefined);
  await l.close();
  const late = await l.send({
    ...{ type: "decide", id, rule: rules[0].id, answer: "accepted" },
    text: "Too late.",
  });
  assert.equal(late.status, 409);
  // Nobody refused it, so it can be proposed again.
  l.merge(3);
  await l.learn();
  assert.deepEqual((await l.ask()).body.refusedRules, []);
});

test("A restart keeps the work of the agent, and a start that it cut is over", async (t) => {
  const l = await start(t);
  await l.learn();
  await l.w.restart();
  assert.equal((await l.ask()).status, 200);
  await l.ask({ rules: [] });
  await l.w.restart(() =>
    l.w.sql(
      "UPDATE lessons SET record=json_set(record, '$.state', json(?))",
      JSON.stringify({ kind: "waiting" }),
    ),
  );
  l.w.sql("DELETE FROM assignments");
  await look(l.w);
  assert.equal(await l.kind(), "stopped");
  assert.equal(l.learners().length, 1);
});

test("Only the Workflow tab starts an agent that learns, and only Apply writes the rules", async (t) => {
  const l = await start(t, 4, automatic);
  const { workflow: _, ...plain } = l.w.approved();
  const learn = await l.w.post("launch", {
    ...{ ...plain, taskId: undefined, profile: "lesson-finder" },
    bot: { id: teacher, instructions: "Be kind." },
  });
  assert.equal(learn.status, 400);
  assert.match(learn.body.error, /in the Workflow tab/);
  await l.taught([rule([101, 102, 103])]);
  await l.decide(0, "accepted");
  const good = await l.apply();
  for (const [more, status] of [
    [{ lessons: crypto.randomUUID() }, 409],
    [{ taskId: l.w.approved().taskId }, 400],
    [{ profile: "investigator" }, 400],
  ] as const) {
    const { status: got } = await l.w.post("launch", { ...good, ...more });
    assert.equal(got, status, JSON.stringify(more));
  }
  assert.equal(await l.kind(), "proposed");
});

test("The findings of a review in Ducky teach like the comments of GitHub", async (t) => {
  const l = await start(t, 2, { ...automatic, review: [uuid(2)] });
  const { w } = l;
  await setPlace(w);
  w.state.inDucky = { summary: true };
  const { requestId } = await w.launch();
  const f = follow(w, requestId);
  await f.writes();
  await f.commits();
  await f.reviews([
    found("The date has no time zone."),
    found("The name is wrong."),
  ]);
  await w.observe();
  await f.fixes({ "The name is wrong.": "It comes from the design." });
  await w.observe();
  await f.opens();
  // Nobody wrote on this pull request.
  l.threads.set(7, []);
  l.pulls.push({ number: 7, mergedAt: new Date().toISOString() });
  assert.equal((await l.learn()).status, 200);
  const { body } = await l.ask();
  const { comments } = body.pullRequests.find(
    (p: { number: number }) => p.number === 7,
  );
  const [first, second] = await f.findings();
  assert.deepEqual(
    comments.map((c: Record<string, unknown>) => [
      ...[c.id, c.fixed, c.text, c.refusedBecause],
    ]),
    [
      [first.id, true, "The date has no time zone.", undefined],
      [second.id, false, "The name is wrong.", "It comes from the design."],
    ],
  );
  assert.match(body.inDucky, /GitHub does not have it/);
  const cited = { comments: [idOf(101), idOf(102), first.id] };
  const { status, body: taken } = await l.ask({ rules: [rule([], cited)] });
  assert.equal(status, 200, JSON.stringify(taken));
  const [{ comments: kept }] = (await l.last())!.rules as {
    comments: object;
  }[];
  assert.deepEqual(kept, [
    { id: idOf(101), pull: 101 },
    { id: idOf(102), pull: 102 },
    { id: first.id, pull: 7 },
  ]);
});
