import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  garden,
  goal,
  goalsText,
  many,
  principle,
  principlesText,
  type Garden,
} from "./compass.fixture.ts";
import { openPages } from "./storage/pages.ts";
import { principlesFrom } from "./compass-check.ts";
import { memory } from "./repositories.fixture.ts";
import { openCompass } from "./storage/compass.ts";
import { ask, mergeable } from "./final.fixture.ts";
import { automatic, lead, uuid } from "./workflows.fixture.ts";

const files = {
  "docs/principles.md": principlesText,
  "docs/goals.md": goalsText,
};

const sourcesOf = async (g: Garden) =>
  ((await g.askAs()).body.decisions as { id: string }[]).map(({ id }) => ({
    choice: id,
  }));

const begun = async (t: TestContext, decisions: number, both = true) => {
  const g = await garden(t);
  if (both) g.files(files);
  g.decided(many(decisions));
  const { body, status } = await g.propose();
  assert.equal(status, 200, JSON.stringify(body));
  return g;
};

test("Which sources can show a principle depends on how many decisions there are", () => {
  assert.equal(principlesFrom(5, 0), "all");
  assert.equal(principlesFrom(4, 1), "answers");
  assert.equal(principlesFrom(0, 3), "answers");
  assert.equal(principlesFrom(4, 0), "none");
});

test("One agent reads the decisions and the files, and the owner gets its lines with links and the numbers of Ducky", async (t) => {
  const g = await begun(t, 6);
  const [{ prompt }] = g.compassAgents();
  assert.match(prompt, /Be kind\./);
  assert.match(prompt, /Never propose a target/);
  assert.doesNotMatch(prompt, /Decision number/);
  const { body } = await g.askAs();
  assert.equal(body.principlesFrom, "all");
  assert.equal(body.files.principles.text, principlesText);
  assert.equal(body.decisions.length, 6);
  const [one, two] = body.decisions as { id: string }[];
  const sent = {
    principles: [
      principle("One photo", [{ choice: one.id }]),
      principle("Offline first", [{ choice: one.id }, { choice: two.id }], {
        change: "changed",
      }),
    ],
    goals: [
      goal("Small app"),
      goal("Few errors", {
        command: undefined,
        today: { notMeasured: "no log", next: "Write a log." },
      }),
      goal("Fast start", { change: "changed" }),
    ],
    questions: [{ situation: "A plant dies.", options: ["Hide it", "Say it"] }],
  };
  assert.deepEqual((await g.askAs(sent)).body, { taken: true });
  // Its work is over, and so is its key.
  assert.equal((await g.askAs(sent)).status, 401);
  const view = await g.view();
  const { goals, principles, state } = view.proposal!;
  assert.equal(state.kind, "proposed");
  assert.deepEqual(
    principles.map((l) => [l.name, l.change, l.single]),
    [
      ["Offline first", "changed", false],
      ["One photo", "new", true],
    ],
  );
  assert.equal(principles[0].before!.choose, "data on the phone");
  assert.match(principles[1].sources[0].choice!, /^check:/);
  assert.match(view.decisions[one.id].said, /^Decision number/);
  const [fast, small, few] = goals;
  assert.match(small.fields.today, /^12 MB on \d{4}-\d\d-\d\d$/);
  assert.equal(small.printed, "size: 12 MB");
  assert.equal(few.fields.today, "Not measured: no log");
  assert.equal(few.fields.next, "Write a log.");
  // Only the owner changes a target.
  assert.equal(fast.fields.target, "500 ms");
  const [head] = (await g.read()).compass!;
  assert.deepEqual([head.state, head.waits], ["proposed", 6]);
  assert.doesNotMatch(JSON.stringify(head), /photo/);
});

test("Ducky refuses what the agent may not propose, and says why", async (t) => {
  const g = await begun(t, 6);
  const [one] = await sourcesOf(g);
  const has = async (body: object, pattern: RegExp) => {
    const problems = await g.problems(body);
    assert.ok(
      problems.some((p) => pattern.test(p)),
      problems.join("\n"),
    );
  };
  const p = (more: object = {}, name = "One photo") =>
    principle(name, [one], more);
  await has({ principles: [p(), p()] }, /earlier one has this name/i);
  await has({ principles: [p({}, "Offline first")] }, /has this name already/);
  await has({ principles: [p({ change: "changed" })] }, /no such name/);
  await has({ principles: [principle("One", [])] }, /Name what shows it/);
  await has(
    { principles: [principle("One", [{ choice: "check:no" }])] },
    /did not give check:no/,
  );
  await has(
    { principles: [principle("One", [{ comment: 5, pull: 3 }])] },
    /did not give 3:5/,
  );
  await has({ goals: [goal("Small", { target: "10 MB" })] }, /target/i);
  await has({ goals: [goal("Small", { command: undefined })] }, /command/);
  await has(
    { goals: [goal("Small", { today: { number: 1, unit: "s" } })] },
    /goals\.0/,
  );
  await has(
    { principles: Array.from({ length: 9 }, (_, i) => p({}, `Name ${i}`)) },
    /principles/,
  );
  await has(
    {
      questions: Array.from({ length: 6 }, () => ({
        ...{ situation: "a", options: ["b", "c"] },
      })),
    },
    /questions/,
  );
});

test("A private title is in no line, no command and no question", async (t) => {
  const g = await garden(t);
  g.files(files);
  g.decided(many(6));
  // A private task in a list that Ducky knows.
  const hidden = {
    id: "1234567890123",
    title: "A sample hidden plan",
    url: "",
  };
  const pages = openPages(g.dbPath);
  pages.saveList(g.projectId, JSON.stringify([hidden]), Date.now());
  pages.close();
  assert.equal((await g.propose()).status, 200);
  const [one] = await sourcesOf(g);
  for (const text of [
    ...["Follow a sample  HIDDEN plan", "As 1234567890123 says"],
    "/Users/sample/plants",
  ]) {
    for (const body of [
      { principles: [principle("One photo", [one], { over: text })] },
      { goals: [goal("Small", { command: "cat " + text })] },
      { questions: [{ situation: text, options: ["a", "b"] }] },
      { questions: [{ situation: "x", options: ["a", text] }] },
    ])
      assert.match((await g.problems(body)).join(), /Leave that out/);
  }
});

test("With few decisions, only the answers of the owner to questions show a principle", async (t) => {
  const g = await begun(t, 4, false);
  assert.equal((await g.askAs()).body.principlesFrom, "none");
  const own = await sourcesOf(g);
  assert.match(
    (await g.problems({ principles: [principle("One", [own[0]])] })).join(),
    /fewer than 5 decisions, so propose no principle/,
  );
  const questions = ["A", "B", "C"].map((situation) => ({
    ...{ situation, options: ["Yes", "No"] },
  }));
  assert.equal(
    (await g.askAs({ principles: [], goals: [], questions })).status,
    200,
  );
  g.end(g.agent(g.compassAgents()[0].requestId));
  // Without an answer, nothing new could come.
  assert.equal((await g.propose()).status, 409);
  const { id, questions: asked } = (await g.view()).proposal!;
  const answer = () =>
    g.sendCompass({
      ...{ type: "answer", id, question: asked[0].id, text: "Yes, always." },
    });
  assert.equal((await answer()).status, 200);
  assert.equal((await answer()).status, 409);
  assert.equal((await g.propose()).status, 200);
  const { body } = await g.askAs();
  assert.equal(body.principlesFrom, "answers");
  const said = body.decisions.find(
    (d: { kind: string }) => d.kind === "question",
  );
  assert.equal(said.said, "Yes, always.");
  assert.match(said.asked, /^A\n- Yes\n- No$/);
  const both = [own[0], { choice: said.id }];
  assert.match(
    (await g.problems({ principles: [principle("One", both)] })).join(),
    /only the answers of the owner/,
  );
  const { status } = await g.askAs({
    ...{ principles: [principle("One", [both[1]])], goals: [], questions: [] },
  });
  assert.equal(status, 200);
});

test("A comment of a person counts as a decision, and one of a bot does not", async (t) => {
  const g = await garden(t);
  g.decided(many(4));
  const at = new Date(Date.now() - 1000).toISOString();
  g.services.readEnded = async () => [
    { number: 3, state: "merged", createdAt: at, at, byYou: true },
  ];
  g.services.readPersonComments = async () => [
    { id: 5, login: "Sample-Owner" },
    { id: 7, login: "colleague" },
  ];
  assert.equal((await g.propose()).status, 200);
  const { body } = await g.askAs();
  assert.deepEqual(body.pullRequests, [{ number: 3, state: "merged" }]);
  assert.match(
    (
      await g.problems({
        principles: [principle("One", [{ comment: 6, pull: 3 }])],
      })
    ).join(),
    /did not give 3:6/,
  );
  const sent = { principles: [principle("One", [{ comment: 5, pull: 3 }])] };
  const { principles } = await (async () => {
    const answer = await g.askAs({ ...sent, goals: [], questions: [] });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return (await g.view()).proposal!;
  })();
  assert.match(principles[0].sources[0].url!, /pull\/3.*5/);
});

test("A comment of a colleague can be named, and does not count as a decision", async (t) => {
  const g = await garden(t);
  g.decided(many(4));
  const at = new Date(Date.now() - 1000).toISOString();
  g.services.readEnded = async () => [
    { number: 3, state: "merged", createdAt: at, at, byYou: true },
  ];
  g.services.readPersonComments = async () => [{ id: 7, login: "colleague" }];
  assert.equal((await g.propose()).status, 200);
  // Only what the agent read counts.
  assert.equal((await g.askAs()).body.decisions.length, 4);
  const problems = await g.problems({
    principles: [principle("One", [{ comment: 7, pull: 3 }])],
  });
  assert.match(problems.join(), /fewer than 5 decisions/);
  assert.doesNotMatch(problems.join(), /did not give/);
});

test("A decision about a result or a plan has a link to it", async (t) => {
  const g = await garden(t);
  g.files(files);
  g.decided([
    ...many(5),
    { id: "completion:one:x", kind: "completion", said: "Two." },
    { id: "evaluation:one:y", kind: "evaluation", said: "Start the work." },
    { id: "plan:two", kind: "plan", said: "No." },
  ]);
  await g.propose();
  const { decisions } = (await g.askAs()).body as {
    decisions: { id: string }[];
  };
  const sources = decisions
    .filter(({ id }) => /^(completion|evaluation|plan)/.test(id))
    .map(({ id }) => ({ choice: id }));
  assert.equal(sources.length, 3);
  const sent = { principles: [principle("One", sources)] };
  await g.askAs({ ...sent, goals: [], questions: [] });
  const line = (await g.view()).proposal!.principles.at(-1)!;
  for (const { choice, url } of line.sources)
    assert.equal(
      url,
      choice === "plan:two" ? "#open/Roadmap%3Atwo" : "#open/Result%3Aone",
    );
});

// The owner refused a line and answered a question, so Propose can go on.
async function refusedAndAnswered(t: TestContext) {
  const g = await begun(t, 6);
  const [one] = await sourcesOf(g);
  await g.askAs({
    ...{ principles: [principle("Bad idea", [one])], goals: [] },
    questions: [{ situation: "A plant dies.", options: ["Hide", "Say"] }],
  });
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.decideAll("refused");
  const { id, questions } = (await g.view()).proposal!;
  const question = questions[0].id;
  await g.sendCompass({ type: "answer", id, question, text: "Say it." });
  return { g, id, one };
}

test("What the owner refused stays refused when they propose again with their answers", async (t) => {
  const { g, one } = await refusedAndAnswered(t);
  assert.equal((await g.propose()).status, 200);
  assert.equal((await g.askAs()).body.refused[0].name, "Bad idea");
  assert.match(
    (await g.problems({ principles: [principle("Bad idea", [one])] })).join(),
    /refused this/,
  );
});

test("A start that fails after an answer gives the owner the proposals back", async (t) => {
  const { g, id } = await refusedAndAnswered(t);
  const before = (await g.view()).proposal;
  g.state.accounts = false;
  assert.equal((await g.propose()).status, 409);
  assert.deepEqual((await g.view()).proposal, before);
  // The owner can still change their mind about the line.
  const store = openCompass(g.dbPath);
  assert.deepEqual(store.proposals.refusedOf(g.projectId), []);
  store.close();
  g.state.accounts = true;
  assert.equal((await g.propose()).status, 200);
  assert.notEqual((await g.view()).proposal!.id, id);
  assert.equal((await g.askAs()).body.refused.length, 1);
});

test("Only accepted principles that leave something in the file can be tested", async (t) => {
  const g = await begun(t, 6);
  const [one] = await sourcesOf(g);
  const removed = { change: "removed", name: "Offline first", sources: [one] };
  await g.askAs({
    principles: [removed, principle("One photo", [one])],
    ...{ goals: [], questions: [] },
  });
  g.end(g.agent(g.compassAgents()[0].requestId));
  const testable = async () => (await g.view()).testable;
  const { id, principles } = (await g.view()).proposal!;
  const decide = (line: string, answer: "accepted" | "refused") =>
    g.sendCompass({ type: "decide", id, line, answer });
  assert.equal(await testable(), false);
  await decide(principles[0].id, "accepted");
  assert.equal(await testable(), false);
  await decide(principles[1].id, "accepted");
  assert.equal(await testable(), true);
  await g.sendCompass({ type: "close", id });
  assert.equal(await testable(), false);
});

// One accepted principle, whose agent writes it now.
async function applied(t: TestContext) {
  const g = await garden(t, {
    ...{ ...automatic, review: undefined, final: lead },
  });
  g.files(files);
  g.decided(many(6));
  await g.propose();
  const [one] = await sourcesOf(g);
  await g.askAs({
    ...{ principles: [principle("One photo", [one])], goals: [] },
    questions: [],
  });
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.decideAll();
  const request = await g.applying();
  const { body, status } = await g.post("launch", request);
  assert.equal(status, 200, JSON.stringify(body));
  return { g, request };
}

test("The final check gets the exact files of Apply, also when the owner chose others since", async (t) => {
  const { g, request } = await applied(t);
  const { prompt } = g.state.started.at(-1)!;
  assert.equal(
    (
      await g.sendCompass({
        ...{ type: "paths", projectId: g.projectId },
        ...{ principles: "rules/how.md", goals: "rules/goals.md" },
      })
    ).status,
    200,
  );
  g.write(request);
  g.openPull(request, mergeable);
  // The conversation with the Chief of Staff starts first.
  await g.observe();
  await g.observe();
  const said = JSON.stringify((await ask(g)).body);
  const text = `${principlesText}
## One photo
- When: a plant needs a photo
- Choose: one photo
- Over: many photos
- Cost: less detail One photo
`;
  assert.ok(prompt.includes(text), prompt);
  assert.ok(
    said.includes(JSON.stringify({ path: "docs/principles.md", text })),
    said,
  );
  assert.doesNotMatch(said, /rules\/how/);
});

test("The owner sees applied proposals again once their agent stopped, and not before", async (t) => {
  const { g, request } = await applied(t);
  const { id, principles } = (await g.view()).proposal!;
  const reopen = () => g.sendCompass({ type: "reopen", id });
  assert.match((await reopen()).body.error, /still writes/);
  g.end(g.agent(request.requestId), { status: "failed" });
  for (let i = 0; i < 3; i++) {
    g.pass(5);
    await g.observe();
  }
  assert.equal((await reopen()).status, 200);
  const { proposal } = await g.view();
  assert.equal(proposal!.state.kind, "proposed");
  assert.deepEqual(proposal!.principles, principles);
  assert.equal(
    (await g.post("launch", await g.applying({ requestId: uuid(77) }))).status,
    200,
  );
});

test("The agent reads no pull request of Ducky, and none of a decision that is kept aside", async (t) => {
  const g = await garden(t);
  const { status } = await g.post("launch", g.approved());
  assert.equal(status, 200);
  g.decided(many(15, { pull: 6 }));
  const pull = (
    number: number,
    minutes: number,
    state: "merged" | "closed",
  ) => {
    const at = new Date(Date.now() + minutes * 60_000).toISOString();
    return { number, state, createdAt: at, at, byYou: true };
  };
  g.services.readEnded = async () => [
    ...[pull(3, -60, "merged"), pull(4, 60, "merged")],
    ...[pull(5, 60, "closed"), pull(6, -60, "merged")],
  ];
  assert.equal((await g.propose()).status, 200);
  assert.equal((await g.view()).kept, 5);
  assert.deepEqual((await g.askAs()).body.pullRequests, [
    { number: 3, state: "merged" },
    { number: 5, state: "closed" },
  ]);
});

test("Nothing starts when GitHub does not answer", async (t) => {
  const g = await garden(t);
  g.services.readEnded = async () => {
    throw Error("private");
  };
  const { body, status } = await g.propose();
  assert.equal(status, 502);
  assert.match(body.error, /could not read the pull requests/);
  assert.doesNotMatch(body.error, /private/);
  assert.equal(g.compassAgents().length, 0);
  assert.equal((await g.view()).proposal, undefined);
});

test("The owner decides, orders and applies, and one pull request gets the exact files", async (t) => {
  const g = await garden(t, { final: lead });
  g.files(files);
  g.decided(many(6));
  assert.equal((await g.propose()).status, 200);
  const [one] = await sourcesOf(g);
  await g.askAs({
    principles: [principle("One photo", [one]), principle("Bad idea", [one])],
    ...{ goals: [goal("Small app")], questions: [] },
  });
  g.end(g.agent(g.compassAgents()[0].requestId));
  const { goals, id, principles } = (await g.view()).proposal!;
  const [offline, photo, bad] = principles;
  const small = goals[1];
  const decide = (line: string, more: object = {}) =>
    g.sendCompass({ type: "decide", id, line, answer: "accepted", ...more });
  assert.match((await decide(small.id)).body.error, /target first/);
  const { fields } = small;
  const leaky = { ...fields, target: "10 MB", guard: "/Users/someone/plants" };
  assert.equal(
    (await decide(small.id, { fields: leaky as never })).status,
    400,
  );
  const target = { ...fields, target: "10 MB", today: "1 MB" };
  assert.equal(
    (await decide(small.id, { fields: target as never })).status,
    200,
  );
  assert.equal((await decide(photo.id)).status, 200);
  const early = await g.applying();
  assert.match((await g.post("launch", early)).body.error, /Accept or refuse/);
  assert.equal((await decide(bad.id, { answer: "refused" })).status, 200);
  const order = (lines: string[]) =>
    g.sendCompass({ type: "order", id, kind: "principles", lines });
  assert.equal((await order([photo.id])).status, 409);
  assert.equal((await order([photo.id, offline.id, bad.id])).status, 200);
  const request = await g.applying();
  assert.equal(request.workflow!.final?.byYou, true);
  const { body, status } = await g.post("launch", request);
  assert.equal(status, 200, JSON.stringify(body));
  const { prompt } = g.state.started.at(-1)!;
  const text = `# Principles

The higher one wins.

## One photo
- When: a plant needs a photo
- Choose: one photo
- Over: many photos
- Cost: less detail One photo

## Offline first
`;
  assert.ok(prompt.includes(text), prompt);
  assert.match(prompt, /- Target: 10 MB/);
  // The number is what the command printed, whatever the page sent.
  assert.match(prompt, /- Today: 12 MB on/);
  assert.doesNotMatch(prompt, /Bad idea/);
  const { proposal } = await g.view();
  assert.equal(proposal!.state.kind, "applied");
  // The next agent does not propose it again.
  const { state } = proposal!;
  assert.ok(state.kind === "applied");
  g.files({ "docs/principles.md": text + "- When: x\n" });
  g.write(request);
  g.openPull(request);
  assert.equal((await g.propose()).status, 200);
  const said = await g.askAs();
  assert.equal(said.body.refused[0].name, "Bad idea");
  const own = await sourcesOf(g);
  for (const again of [
    principle("bad idea!", [own[0]], { cost: "other" }),
    principle("Other", [own[0]], { cost: "less detail Bad idea" }),
  ])
    assert.match(
      (await g.problems({ principles: [again] })).join(),
      /refused this/,
    );
});

test("Apply stops when a file changed since, and so does the agent", async (t) => {
  const g = await garden(t);
  g.files(files);
  g.decided(many(6));
  assert.equal((await g.propose()).status, 200);
  const [one] = await sourcesOf(g);
  const sent = {
    ...{
      principles: [principle("One photo", [one])],
      goals: [],
      questions: [],
    },
  };
  assert.equal((await g.askAs(sent)).status, 200);
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.decideAll();
  const request = await g.applying();
  g.files({ "docs/principles.md": principlesText + "\n" });
  const { body, status } = await g.post("launch", request);
  assert.equal(status, 409);
  assert.match(body.error, /changed on the default branch/);
  const { id } = (await g.view()).proposal!;
  assert.equal((await g.sendCompass({ type: "close", id })).status, 200);
  assert.equal((await g.propose()).status, 200);
  g.files({ "docs/goals.md": goalsText + "\n" });
  assert.equal((await g.askAs(sent)).status, 401);
  const { state } = (await g.view()).proposal!;
  assert.ok(state.kind === "stopped");
  assert.match(state.reason, /changed on the default branch/);
});

test("The owner can choose other files, and a file that nobody can read stops a proposal", async (t) => {
  const g = await garden(t);
  const paths = (principles: string, goals = "goals.md") =>
    g.sendCompass({ type: "paths", projectId: g.projectId, principles, goals });
  for (const path of ["../a.md", "/a.md", "a.txt", "goals.md"])
    assert.equal((await paths(path)).status, 400, path);
  for (const path of ["a'b.md", "a;b.md", "$(id).md", "-a.md", "~/a.md"])
    assert.equal((await paths(path)).status, 400, path);
  assert.equal((await paths("rules/été my rules.md")).status, 200);
  assert.equal((await paths("rules/how.md")).status, 200);
  g.files({ "rules/how.md": "No heading.\n" });
  const { principles } = (await g.view()).files;
  assert.deepEqual(
    [principles.path, principles.state],
    ["rules/how.md", "unreadable"],
  );
  const { body, status } = await g.propose();
  assert.equal(status, 409);
  assert.match(body.error, /rules\/how\.md/);
});

test("Only the default branch counts", async (t) => {
  const g = await begun(t, 5);
  const { id } = g.project;
  assert.ok(id);
  memory.commit(g.root, "Local only");
  assert.equal((await g.view()).files.principles.state, "ready");
});

test("An agent that ends without an answer stops its proposal, and its key ends", async (t) => {
  const g = await begun(t, 5);
  g.end(g.agent(g.compassAgents()[0].requestId));
  for (let i = 0; i < 4; i++) {
    g.pass(2);
    await g.observe();
  }
  const { proposal } = await g.view();
  assert.equal(proposal!.state.kind, "stopped");
  assert.equal((await g.askAs()).status, 401);
  assert.equal((await g.propose()).status, 200);
});
