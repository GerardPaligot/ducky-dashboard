import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mostFiles } from "../shared/reviewer-choice.ts";
import { exceptDocumentation } from "../shared/rules.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  answers,
  askedAbout,
  because,
  choicesOf,
  choosing,
  factsOf,
  files,
  first,
  opened,
  pause,
  questions,
  asked,
  reply,
  rests,
  second,
  setRule,
  shown,
  started,
  stored,
  third,
} from "./choices.fixture.ts";
import { checkers, pushes } from "./final.fixture.ts";
import { studio } from "./designs.fixture.ts";
import { toStart } from "./slots-launchers.ts";
import { setPlace } from "./local.fixture.ts";
import {
  automatic,
  lead,
  review,
  thread,
  type World,
} from "./workflows.fixture.ts";
import { guarded } from "./guarded.fixture.ts";

const docs = files("docs/guide.md");
const onlyCode = { files: exceptDocumentation };
const byRule = "skipped: only documentation changed";
const byLead = "skipped: lead: " + because;

const failedOf = async (w: World) => (await w.run()).choosing?.failed;

// How often Ducky read the files.
function counted(w: World) {
  const reads = { count: 0 };
  w.state.readingFiles = async () => void reads.count++;
  return reads;
}

test("A reviewer that the Chief of Staff does not need takes no place, and the task says why", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  assert.deepEqual(started(w, request), []);
  assert.deepEqual((await w.run()).choosing, {});
  assert.deepEqual(factsOf(w).files, w.state.files);
  // One place for the first reviewer and one for the needed one.
  await w.limit({ type: "mac", running: 2 });
  await answers(w, "Bot 5");
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 2]);
  assert.deepEqual(await shown(w), ["working", byLead, "working"]);
  assert.equal((await w.run()).choosing, undefined);
  await w.observe();
  assert.equal(questions(w).length, 1);
});

test("With All of them, nothing is asked or read", async (t) => {
  const w = await choosing(t, {}, null);
  const reads = counted(w);
  const request = await opened(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
  for (const place of [0, 1, 2]) w.end(review(request, place));
  w.pass(3);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  assert.equal(questions(w).length, 0);
  assert.equal(reads.count, 0);
});

test("Without an answer in 5 minutes, every reviewer starts, and the task says why", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  w.pass(4);
  await w.observe();
  assert.deepEqual(started(w, request), []);
  w.pass(1);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
  assert.equal(
    await failedOf(w),
    "The Chief of Staff did not answer in 5 minutes, so every reviewer that no rule skips starts.",
  );
});

test("An answer that Ducky cannot read does not close the question, and then all start", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  const { status, body } = await reply(w, {
    reviewers: [{ id: factsOf(w).reviewers[0].id, needed: false }],
  });
  assert.equal(status, 400);
  assert.ok(body.how.reviewers && body.problems.length);
  await w.observe();
  assert.deepEqual(started(w, request), []);
  w.pass(5);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

test("Once its turn ended without an answer, every reviewer starts at the next check", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
  assert.match((await failedOf(w))!, /ended without an answer/);
});

test("The wait for a free place does not count in the 5 minutes", async (t) => {
  const w = await choosing(t);
  const request = await opened(w);
  await pause(w);
  for (let i = 0; i < 4; i++) {
    await w.observe();
    w.pass(4);
  }
  assert.equal(questions(w).length, 0);
  assert.equal(choicesOf(w).length, 1);
  assert.equal(choicesOf(w)[0].failed, undefined);
  await pause(w, false);
  await w.observe();
  assert.equal(questions(w).length, 1);
  assert.deepEqual(started(w, request), []);
});

test("A conversation that stays busy for 5 minutes does not hold the reviewers", async (t) => {
  const w = await choosing(t);
  const request = await opened(w);
  w.talk();
  await w.observe();
  assert.deepEqual(started(w, request), []);
  w.pass(5);
  await w.observe();
  assert.equal(questions(w).length, 0);
  assert.deepEqual(started(w, request), [0, 1, 2]);
  assert.match((await failedOf(w))!, /^Ducky could not ask/);
});

const chosen = { always: [second] };

test("When the message cannot start, the task goes on and all the reviewers start", async (t) => {
  const w = await choosing(t);
  const request = await opened(w);
  // Its conversation is gone, and another one cannot start.
  const [{ agentId }] = (await w.read()).talks!;
  w.state.agents = w.state.agents.filter((a) => a.id !== agentId);
  w.pass(10);
  // The reviewers use the same account, which is back just after.
  Object.defineProperty(w.state, "accounts", {
    get: () => !!stored(w).choices?.at(-1)?.failed,
  });
  await w.observe();
  assert.match((await failedOf(w))!, /^Ducky could not ask/);
  await w.observe();
  assert.equal(questions(w).length, 0);
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

test("The question names neither the first reviewer nor one with Always for this task", async (t) => {
  const w = await choosing(t);
  const request = { ...w.approved(), ...chosen } as ApprovedLaunch;
  await asked(w, request);
  assert.deepEqual(askedAbout(w), ["Bot 6"]);
  await answers(w, "Bot 6");
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("The Guardian starts without a question when a file of CI changed", async (t) => {
  const w = await choosing(t, { review: [first, second] });
  await guarded(w);
  const request = await opened(w);
  w.state.files = files("src/app.ts", ".github/workflows/ci.yml");
  await w.observe();
  await w.observe();
  assert.deepEqual(askedAbout(w), ["Bot 5"]);
  await answers(w, "Bot 5");
  await w.observe();
  assert.deepEqual(started(w, request), [0, 2]);
});

test("A rule comes first, and the task shows both reasons", async (t) => {
  const w = await choosing(t);
  await setRule(w, onlyCode);
  w.state.files = docs;
  const request = await asked(w);
  assert.deepEqual(askedAbout(w), ["Bot 6"]);
  await answers(w, "Bot 6");
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await shown(w), ["working", byRule, byLead]);
});

for (const [name, close] of Object.entries({
  "no answer in 5 minutes": (w: World) => w.pass(5),
  "a turn that ended without an answer": rests,
}))
  test(`A rule holds after ${name}, and no file is read again`, async (t) => {
    const w = await choosing(t);
    await setRule(w, onlyCode);
    w.state.files = docs;
    const reads = counted(w);
    const request = await asked(w);
    assert.equal(reads.count, 1);
    close(w);
    await w.observe();
    assert.equal(reads.count, 1);
    assert.deepEqual(started(w, request), [0, 2]);
    assert.deepEqual(await shown(w), ["working", byRule, "working"]);
  });

test("A new commit while the question is open: the rule reads its files", async (t) => {
  const w = await choosing(t);
  await setRule(w, onlyCode);
  w.state.files = docs;
  const request = await asked(w);
  pushes(w);
  w.state.files = files("docs/guide.md", "src/app.ts");
  rests(w);
  await w.observe();
  await w.observe();
  // Bot 5 is new in it, because the rule does not skip it any more.
  assert.deepEqual(askedAbout(w), ["Bot 5"]);
  await answers(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

const unread: Record<string, (w: World) => void> = {
  "is missing": (w) =>
    (w.state.readingFiles = () => Promise.reject(Error("private"))),
  "is incomplete": (w) => (w.state.fileCount = 3001),
};

for (const [name, doubt] of Object.entries(unread))
  test(`When the list of files ${name}, no rule applies and all start without a question`, async (t) => {
    const w = await choosing(t);
    await setRule(w, onlyCode);
    w.state.files = docs;
    doubt(w);
    const request = await opened(w);
    await w.observe();
    assert.deepEqual(started(w, request), [0, 1, 2]);
    assert.equal(questions(w).length, 0);
    assert.match((await failedOf(w))!, /^Ducky could not read every/);
    // An empty list would skip a reviewer.
    assert.equal(choicesOf(w)[0].files, undefined);
  });

test("With too many files, nothing is asked and a rule still applies", async (t) => {
  const w = await choosing(t);
  await setRule(w, onlyCode);
  w.state.files = files(
    ...Array.from({ length: mostFiles + 1 }, (_, i) => `docs/${i}.md`),
  );
  const request = await opened(w);
  await w.observe();
  assert.equal(questions(w).length, 0);
  assert.deepEqual(started(w, request), [0, 2]);
  assert.match((await failedOf(w))!, /too many files/);
});

test("A restart between the end of the question and the first start keeps the rule", async (t) => {
  const w = await choosing(t);
  await setRule(w, onlyCode);
  w.state.files = docs;
  const request = await asked(w);
  const reads = counted(w);
  await w.restart(() =>
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record,'$.choices[0].failed','Sample.')",
    ),
  );
  await w.observe();
  assert.equal(reads.count, 0);
  assert.deepEqual(started(w, request), [0, 2]);
});

const turnedOn = { byHand: [second] };

test("A reviewer that the owner turned on by hand is not in the question, and starts", async (t) => {
  const w = await choosing(t);
  const request = { ...w.approved(), ...turnedOn } as ApprovedLaunch;
  await asked(w, request);
  assert.deepEqual(askedAbout(w), ["Bot 6"]);
  await answers(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

for (const [name, more, about] of [
  ["turned on by hand", turnedOn, ["Bot 6"]],
  ["of the default list", {}, ["Bot 5", "Bot 6"]],
] as const)
  test(`A plan keeps a reviewer ${name} until its question`, async (t) => {
    const w = await choosing(t);
    const request = w.approved();
    w.state.agents.push({
      ...{ id: "before", tool: "paseo", provider: "codex", title: "Earlier" },
      ...{ parsableTitle: "", status: "running", reusable: false },
      ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
    });
    const plan = {
      ...{ type: "create", request, ...more },
      condition: { type: "agent", id: "before" },
    };
    assert.equal((await w.post("plans", plan)).status, 200);
    w.end("before");
    await w.observe();
    await asked(w, request);
    assert.deepEqual(askedAbout(w), about);
    await answers(w, ...about);
    await w.observe();
    assert.deepEqual(started(w, request), about.length === 1 ? [0, 1] : [0]);
  });

for (const [name, more, kept] of [
  ["turned on by hand", turnedOn, [0, 1]],
  ["of the default list", {}, [0]],
] as const)
  test(`A design keeps a reviewer ${name} for its builder`, async (t) => {
    const s = await studio(t, {
      settings: { ...automatic, review: [first, second, third], final: lead },
    });
    await setPlace(s, { in: "github", chooses: "lead" });
    const form = s.form();
    assert.equal((await s.send({ ...form, ...more })).status, 200);
    const { design } = { design: form.request.requestId };
    s.ids = { design, build: form.build.requestId };
    s.tree = (await s.shown())[0] && s.trees + "/" + design;
    s.write("# Plan\n");
    s.rest();
    await s.observe();
    assert.equal((await s.approve()).status, 200);
    await s.observe();
    const { review = [] } = form.build.workflow!;
    assert.deepEqual(
      stored(s).kept,
      kept.map((place) => review[place].requestId),
    );
  });

test("A rule still skips a reviewer that the owner turned on by hand", async (t) => {
  const w = await choosing(t);
  await setRule(w, onlyCode);
  w.state.files = docs;
  const request = { ...w.approved(), ...turnedOn } as ApprovedLaunch;
  await asked(w, request);
  await answers(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 2]);
});

test("A restart before the message, after it and after the answer asks once", async (t) => {
  const w = await choosing(t);
  const waiting = await opened(w);
  await pause(w);
  await w.observe();
  assert.equal(choicesOf(w).length, 1);
  await w.restart();
  await pause(w, false);
  await w.observe();
  assert.equal(questions(w).length, 1);
  await w.restart();
  await w.observe();
  assert.equal(questions(w).length, 1);
  await answers(w, "Bot 5");
  await w.restart();
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, waiting), [0, 2]);
  assert.equal(questions(w).length, 1);
});

test("After a restore, and without a Chief of Staff, every reviewer starts", async (t) => {
  const ways: Record<string, (w: World) => Promise<unknown>> = {
    "Ducky was restored": async (w) =>
      w.sql(
        "UPDATE workflowRuns SET record=json_set(record,'$.restored',json('true'))",
      ),
    "This project has no Chief": (w) =>
      w.post("bots", { type: "delete", id: lead }),
  };
  for (const [reason, lose] of Object.entries(ways)) {
    const w = await choosing(t);
    const request = await opened(w);
    await lose(w);
    await w.observe();
    assert.deepEqual(started(w, request), [0, 1, 2], reason);
    assert.ok((await failedOf(w))!.startsWith(reason), await failedOf(w));
    t.mock.timers.reset();
  }
});

test("A new commit before the first start asks only about a new file and who was left out", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  await answers(w, "Bot 5");
  rests(w);
  pushes(w);
  await pause(w);
  await w.observe();
  assert.equal(choicesOf(w).length, 1);
  pushes(w);
  w.state.files = files("src/app.ts", "src/page.css");
  await pause(w, false);
  await w.observe();
  assert.equal(questions(w).length, 2);
  assert.deepEqual(askedAbout(w), ["Bot 5"]);
  await answers(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
});

test("Once the reviews began, a reviewer that a rule skips is in no question", async (t) => {
  const w = await choosing(t);
  await setRule(w, { files: ["src/"] });
  const request = await asked(w);
  await answers(w, "Bot 5", "Bot 6");
  rests(w);
  // The next commit is only for the rule of the second one.
  await pause(w);
  await w.observe();
  pushes(w);
  w.state.files = files("lib/app.ts");
  await pause(w, false);
  await w.observe();
  await answers(w, ...askedAbout(w));
  rests(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  assert.match((await shown(w))[1], /^skipped: (?!lead)/);
  // It has a finding, and the fix is for the rule. But the rules decide only once.
  w.state.threads = [thread(501)];
  w.end(review(request, 0));
  w.pass(3);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  pushes(w);
  w.state.files = files("lib/app.ts", "src/page.css");
  w.pass(3);
  await w.observe();
  assert.equal(questions(w).length, 3);
  assert.deepEqual(askedAbout(w), ["Bot 6"]);
});

test("A question needs one place, and only until its message started", async (t) => {
  const w = await choosing(t);
  const request = await opened(w);
  const launched = new Set<string>();
  const needed = () =>
    toStart(stored(w), {
      projects: {
        assignment: (id: string) => launched.has(id) || undefined,
        list: () => [w.project],
      },
      bots: { list: () => w.bots },
      workflows: { list: () => [w.workflow] },
    } as unknown as Parameters<typeof toStart>[1]).length;
  await pause(w);
  await w.observe();
  await w.observe();
  assert.equal(needed(), 1);
  launched.add(choicesOf(w)[0].id);
  assert.equal(needed(), 0);
  await pause(w, false);
  await asked(w, request);
  await answers(w, "Bot 5");
  await w.observe();
  assert.equal(needed(), 2);
  // The answer ended its turn for the limits, although it still works.
  const { assignments } = await w.read();
  const { requestId } = questions(w)[0];
  assert.ok(assignments!.find((a) => a.requestId === requestId)!.ended);
});

test("An older release opens the database, and reads who was left out", async (t) => {
  const w = await choosing(t);
  const version = () => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return user_version;
  };
  // The conversation of the task needs a later format, as without a question.
  const request = await opened(w);
  const before = version();
  await asked(w, request);
  await answers(w, "Bot 5");
  await w.observe();
  assert.equal(version(), before);
  const { requestId } = request.workflow!.review![1];
  assert.deepEqual(stored(w).skipped!.reasons, { [requestId]: because });
});
