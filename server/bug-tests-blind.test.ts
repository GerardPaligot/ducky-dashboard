import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectFirst } from "../shared/project-first.ts";
import { approvedAs } from "../shared/architecture.ts";
import { canBeFork, comparisonPath } from "../shared/bug-tests.ts";
import { kindRules } from "../shared/finding-kinds.ts";
import { launchPrompt } from "../shared/launch.ts";
import { reviewPath } from "../shared/local.ts";
import { matcher, reviewer, tested } from "./bug-tests.fixture.ts";
import { found } from "./local.fixture.ts";
import { unfilled } from "./workflows.fixture.ts";

const texts = Array.from({ length: 6 }, (_, i) => `Invented problem ${i}.`);

test("The comparison never learns who wrote a finding", async (t) => {
  const b = await tested(t);
  const change = b.change("Look at the dates.");
  await b.begin({ pulls: 1, change });
  await b.next();
  await b.next();
  const [one] = b.test().cases;
  await b.review(
    texts.slice(0, 3).map((x) => found(x)),
    one.reviews[0].id,
  );
  await b.review(
    texts.slice(3).map((x) => found(x)),
    one.reviews[1].id,
  );
  await b.next();
  const { requestId } = b.last();
  assert.equal(requestId, one.comparison.id);
  const { body, status } = await b.ask(comparisonPath, b.key());
  assert.equal(status, 200);
  const said = JSON.stringify(body);
  const { id, cases, versions } = b.test();
  for (const secret of [
    ...[id, reviewer, matcher, b.w.project.id],
    ...cases[0].reviews.map((r) => r.id),
    ...[cases[0].comparison.id, ...versions.map((v) => v.instructions)],
  ])
    assert.equal(said.includes(secret), false, secret);
  // The command has a function of its tool with that name.
  const { read, ...rest } = body;
  assert.ok(read);
  assert.equal(
    /\btests?\b|version|codex|model/i.test(JSON.stringify(rest)),
    false,
  );
  // Sorted by a random name, so nothing says which ones came together.
  const labels = body.findings.map((f: { label: string }) => f.label);
  assert.deepEqual(labels, labels.toSorted());
  assert.deepEqual(
    body.findings.map((f: { text: string }) => f.text).toSorted(),
    texts,
  );
  assert.deepEqual(Object.keys(body.findings[0]).sort(), [
    ...["file", "label", "line", "proof", "text", "type"],
  ]);
  // The page neither, until they are compared.
  const [shown] = (await b.show()).tests;
  assert.equal(JSON.stringify(shown).includes(labels[0]), false);
});

test("The prompts of two versions differ only in their instructions", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1, change: b.change("Look at the dates.") });
  await b.next();
  await b.next();
  const [first, second] = b.launches();
  const same = (l: typeof first) =>
    unfilled(l.prompt).replaceAll(l.requestId, "<id>");
  assert.notEqual(first.prompt, second.prompt);
  assert.equal(
    same(first).replace("Be brief.", "Look at the dates."),
    same(second),
  );
  assert.equal(first.name, second.name);
  await b.review([], first.requestId);
  await b.review([found("The list is empty.")], second.requestId);
  await b.next();
  for (const { name, prompt } of b.launches()) {
    assert.match(name, /^Old commits/);
    assert.equal(
      /known bugs of|bug test|two versions|being tested/i.test(prompt + name),
      false,
    );
  }
  for (const { prompt } of [first, second])
    // That text speaks of the version of an instruction.
    assert.equal(
      /known bug|version/i.test(prompt.replace(projectFirst, "")),
      false,
    );
});

test("The prompt is the one of a review in Ducky, and one more sentence", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const { prompt, requestId } = b.last();
  const [{ commit }] = b.test().cases;
  const normal = launchPrompt(
    {
      ...{ requestId, projectId: b.w.project.id, orchestrator: "paseo" },
      ...{ profile: "reviewer", provider: "codex", revision: commit },
      ...{ bot: { id: reviewer, instructions: "Be brief." }, instructions: "" },
    },
    {
      ...{ agents: [], errors: {}, prs: [], tasks: [] },
      projects: [b.w.project],
    },
    ...([false, ""] as const),
  );
  const [start, end] = normal.split("<key of this review>");
  assert.ok(start && end);
  const rules = kindRules({
    ...{ profile: "reviewer", requestId, repository: "example/app" },
    ...{ where: "ducky", corrects: "all" },
  });
  const plain = prompt
    .replace(/Bearer [\w-]{43}"/g, 'Bearer <key of this review>"')
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, "<address of Ducky>");
  const address = /<[^<>]*address[^<>]*>/.exec(normal)![0];
  assert.equal(
    plain,
    [
      normal.replaceAll(address, "<address of Ducky>"),
      rules,
      `Judge the code as it is at \`${commit}\`. Read no comment and no review of this change, and no commit that came after it, here or on GitHub.`,
    ].join("\n"),
  );
});

test("A Guardian runs no code of a change that can come from a fork", async (t) => {
  const b = await tested(t, { pulls: 9 });
  const bot = { ...b.w.bots[1], id: crypto.randomUUID(), name: "Guard" };
  await b.w.post("bots", {
    type: "save",
    bots: [{ ...bot, kind: "guardian", comments: false }],
  });
  const { commit, launch } = b.addBug(120);
  b.addRun(launch, { commit, start: b.main });
  await b.begin({ botId: bot.id, pulls: 2 });
  await b.next();
  await b.next();
  // Ducky made the branch of the first one, and does not know that of the other one.
  assert.deepEqual(
    b.test().cases.map((c) => c.pull),
    [120, 109],
  );
  assert.deepEqual(
    b.launches().map((l) => l.prompt.includes(canBeFork)),
    [false, true],
  );
});

test("Only a Guardian has a rule about forks", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  assert.equal(b.last().prompt.includes(canBeFork), false);
});

test("An Architect hears of the design of the old change, or that there is none", async (t) => {
  const b = await tested(t);
  const architect = { ...b.w.bots[1], id: crypto.randomUUID() };
  await b.w.post("bots", {
    type: "save",
    bots: [{ ...architect, name: "Arch", kind: "architect", comments: false }],
  });
  await b.begin({ botId: architect.id, pulls: 1 });
  assert.equal(b.test().use, "architecture-reviewer");
  await b.next();
  assert.ok(b.last().prompt.includes(approvedAs.none));
  assert.equal(b.last().prompt.includes("<how to read"), false);
});

test("The key of a review opens no comparison, and the other way round", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const review = b.key();
  assert.equal((await b.ask(reviewPath, review)).status, 200);
  assert.equal((await b.ask(comparisonPath, review)).status, 401);
  await b.review([found("The list is empty.")]);
  await b.next();
  const comparison = b.key();
  assert.equal((await b.ask(comparisonPath, comparison)).status, 200);
  assert.equal((await b.ask(reviewPath, comparison)).status, 401);
  // Neither opens the page, with an answer that says what it can do.
  const page = await b.ask("/api/snapshot", comparison);
  assert.equal(page.status, 403);
  assert.match(page.body.error, /only read these findings and answer once/);
  assert.equal((await b.ask("/api/bug-tests", review)).status, 403);
  // An agent that ended has no key any more.
  b.w.end(b.w.agent(b.last().requestId));
  b.w.pass(10);
  assert.equal((await b.ask(comparisonPath, comparison)).status, 401);
});
