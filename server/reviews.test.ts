import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { partLimits } from "../shared/parts.ts";
import { allParts, type Part } from "../shared/schema/parts.ts";
import { findingDays, fixesPath, reviewPath } from "../shared/local.ts";
import { ask, checking, checkers, keyOf, reportOf } from "./final.fixture.ts";
import {
  found,
  inFix,
  inReview,
  local,
  setPlace,
  withArchitect,
  type Local,
} from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { createDucky } from "./server.ts";
import { uuid } from "./workflows.fixture.ts";

const list = [found("The list is empty.")];

// The answer of who fixes them, as fixed with this commit.
const fixed = async (l: Local, commit: string) =>
  (await l.findings()).map(({ id }) => ({
    ...{ id, commit },
    answer: "fixed" as const,
  }));

// Every route that has not this path refuses this key.
async function opensOnly(l: Local, key: string, own: string) {
  const { routes } = createDucky(l.services);
  assert.ok(routes.length > 30);
  for (const { method, path } of routes) {
    if (path === own) continue;
    const { status } = await ask(
      ...([l, method === "POST" ? {} : undefined, key] as const),
      path.replace(/:\w+/, l.request.requestId),
    );
    // They take a key too, but another one.
    const other =
      /^\/api\/(blocked|branch|check|comparison|compass\/agent|design-check|end|fixes|garden\/agent|judge|lead|lesson|own-bots\/agent|review|review-choice|split|talk)(\/|$)/;
    assert.equal(status, other.test(path) ? 401 : 403, method + " " + path);
  }
}

// What the page has does not open it.
async function refusesPage(l: Local, path: string) {
  const { csrf, origin } = l.page();
  for (const method of ["GET", "POST"]) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...{ origin, "x-ducky-token": csrf },
        ...(method === "POST" && { "content-type": "application/json" }),
      },
      body: method === "POST" ? '{"findings":[]}' : undefined,
    });
    assert.equal(response.status, 401, method);
    await response.body?.cancel();
  }
}

test("The key of a review opens nothing else", async (t) => {
  const l = await inReview(t);
  await opensOnly(l, await l.reviewKey(), reviewPath);
  await refusesPage(l, reviewPath);
});

test("The key of the findings opens nothing else", async (t) => {
  const l = await inFix(t);
  await opensOnly(l, l.fixKey(), fixesPath);
  await refusesPage(l, fixesPath);
});

test("The key of a final check opens no review", async (t) => {
  const w = await checking(t);
  const key = keyOf(checkers(w)[0].prompt);
  for (const path of [reviewPath, fixesPath])
    assert.equal((await ask(w, undefined, key, path)).status, 401);
});

test("A reviewer reads its commit, its files and what the others found", async (t) => {
  const l = await inReview(t, { settings: { review: [uuid(2), uuid(5)] } });
  await l.reviews(list);
  const { body, status } = await l.reads(await l.reviewKey(1));
  assert.equal(status, 200);
  assert.equal(body.commit, (await l.task()).local!.commit);
  assert.equal(body.base, "main");
  assert.equal(body.startsAt, memory.id(l.root, "origin/main"));
  assert.deepEqual(
    body.files.map((f: { path: string }) => f.path),
    ["src/app.ts"],
  );
  assert.equal(body.pullRequest, "None yet.");
  assert.deepEqual(
    body.earlierFindings.map((f: { text: string; became: object }) => [
      ...[f.text, f.became],
    ]),
    [["The list is empty.", { state: "open" }]],
  );
});

test("A review counts once, whatever is sent after it", async (t) => {
  const l = await inReview(t);
  const key = await l.reviewKey();
  const both = await Promise.all([l.sends(list, key), l.sends(list, key)]);
  assert.deepEqual(
    both.map(({ status }) => status),
    [200, 200],
  );
  // The answer got lost, so the agent sends it again.
  assert.equal((await l.sends(list, key)).status, 200);
  const other = await l.sends([found("The name is wrong.")], key);
  assert.equal(other.status, 409);
  const [finding, ...more] = await l.findings();
  assert.equal(more.length, 0);
  assert.equal(finding.id, l.reviewers[0].requestId + ".1");
});

test("The answers to the findings count once", async (t) => {
  const l = await inFix(t);
  l.change();
  const answers = await fixed(l, l.commit());
  assert.equal((await l.answers(answers)).status, 200);
  assert.equal((await l.answers(answers)).status, 200);
  const [{ id }] = answers;
  const other = { id, answer: "refused" as const, reason: "It is right." };
  assert.equal((await l.answers([other])).status, 409);
  assert.equal((await l.findings())[0].answer!.kind, "fixed");
});

test("Only an agent at work at its step can send", async (t) => {
  const l = await inReview(t);
  const key = await l.reviewKey();
  const id = l.request.requestId;
  // Another agent can have found the key after this one ended.
  l.set(l.agent(l.reviewers[0].requestId), { status: "done" });
  l.pass(3);
  for (const { status } of [await l.reads(key), await l.sends(list, key)])
    assert.equal(status, 401);
  l.set(l.agent(l.reviewers[0].requestId), { status: "running" });
  await l.post("workflows", { type: "stop", id });
  assert.equal((await l.sends(list, key)).status, 401);
  assert.equal((await l.findings()).length, 0);
});

test("The review is over once the findings went to the author", async (t) => {
  const l = await inFix(t);
  // It works again, and has its old key.
  l.set(l.agent(l.reviewers[0].requestId), { status: "running" });
  assert.equal((await l.reads()).status, 401);
  const same = await l.sends(list);
  // The same answer again changes nothing.
  assert.equal(same.status, 200);
  assert.equal((await l.findings()).length, 1);
  await l.fixes();
  assert.equal((await l.reads(l.fixKey(), fixesPath)).status, 401);
});

test("A task never takes the review of another one", async (t) => {
  const l = await inReview(t);
  const key = await l.reviewKey();
  const other = await l.launch(l.approved({ taskId: "example/app#2" }));
  assert.equal((await l.sends(list, key)).status, 200);
  const { body } = await l.get(`workflows/${other.requestId}/findings`);
  assert.deepEqual(body, { reviews: [], findings: [], reports: [] });
  assert.equal((await l.findings())[0].runId, l.request.requestId);
});

const secret = "ghp_" + "a1B2".repeat(9);

test("Only a file that Git has can look like an ID or a secret", async (t) => {
  const [kept, old] = ["users", "old"].map(
    (name) => `db/20240101120000_${name}.sql`,
  );
  const l = await local(t, {
    prepare({ root }) {
      mkdirSync(join(root, "db"));
      for (const file of [kept, old]) writeFileSync(join(root, file), "1");
      memory.add(root);
      const id = memory.commit(root, "Work");
      memory.setRef(root, "refs/remotes/origin/main", id);
    },
  });
  rmSync(join(l.path, old));
  await l.writes();
  await l.commits();
  const about = (file: string) => found(`Look at ${file} again.`, { file });
  const none = await l.sends([about("db/20240101120000_none.sql")]);
  assert.deepEqual(
    none.body.problems.map((p: { at: string }) => p.at),
    ["findings.0.file", "findings.0.text"],
  );
  // One that the change did not touch, and one that it removed.
  await l.reviews([about(kept), about(old)]);
  await l.observe();
  const answers = (await l.findings()).map(({ file, id }) => ({
    ...{ id, answer: "refused" as const },
    reason: `Nothing reads ${file}.`,
  }));
  assert.equal((await l.answers(answers)).status, 200);
});

test("No title of a task in Asana is in a finding or in an answer", async (t) => {
  const l = await inReview(t);
  const read = l.services.readProjectSources;
  const title = "Crash in app.ts after the sample partner page";
  const lists = (down: boolean) => {
    l.services.readProjectSources = async (...given) => ({
      ...(await read(...given)),
      tasks: [{ id: "1200000000000009", title, url: "" }],
      errors: down ? { asana: "Asana did not answer." } : {},
    });
  };
  lists(true);
  l.sql("UPDATE projects SET taskSource='asana:project:70'");
  const unread = await l.sends(list);
  assert.equal(unread.status, 502);
  assert.match(unread.body.error, /Send the same again in a minute/);
  lists(false);
  // Its own title has the name of the file that the finding is about.
  const told = await l.sends([found(`It is “${title}”.`)]);
  assert.equal(told.status, 400);
  assert.match(told.body.problems[0].problem, /the title of a task/);
  await l.reviews(list);
  await l.observe();
  const [{ id }] = await l.findings();
  const refuse = (reason: string) =>
    l.answers([{ id, answer: "refused", reason }]);
  assert.equal((await refuse(`See ${title}.`)).status, 400);
  lists(true);
  assert.equal((await refuse("It is right.")).status, 502);
  lists(false);
  assert.equal((await refuse("It is right.")).status, 200);
});

test("A project without Asana reads no list for a review", async (t) => {
  const l = await inReview(t);
  let reads = 0;
  const { readProjectSources } = l.services;
  l.services.readProjectSources = (...given) => {
    reads++;
    return readProjectSources(...given);
  };
  assert.equal((await l.sends(list)).status, 200);
  assert.equal(reads, 0);
});

test("Ducky refuses a review that it cannot keep, and says what to correct", async (t) => {
  const l = await inReview(t);
  const cases: [object, RegExp][] = [
    [found("x", { file: "/Users/sample/app.ts" }), /findings\.0\.file/],
    [found("x", { file: "src/../../secret" }), /findings\.0\.file/],
    [found("x", { file: "C:\\Users\\sample\\notes.txt" }), /findings\.0\.file/],
    // The name of a file does not make the same words pass in the text.
    [
      found(`The value ${secret} is wrong.`, { file: secret }),
      /findings\.0\.file.*findings\.0\.text/,
    ],
    [
      found("x", { file: "app.asana.com/0/1200000000000001/2" }),
      /findings\.0\.file/,
    ],
    [found("Two\nlines."), /findings\.0\.text/],
    [found("x".repeat(501)), /findings\.0\.text/],
    [found("Read /Users/sample/notes.txt first."), /findings\.0\.text/],
    [found("The key is " + secret), /findings\.0\.text/],
    [{ ...found("Good."), severity: "high" }, /findings\.0/],
  ];
  for (const [finding, problem] of cases) {
    const { body, status } = await l.sends([
      finding as ReturnType<typeof found>,
    ]);
    assert.equal(status, 400, JSON.stringify(finding));
    assert.match(JSON.stringify(body.problems), problem);
    assert.ok(body.how.send);
    // It never repeats what it refused.
    assert.doesNotMatch(JSON.stringify(body), /ghp_|sample/);
  }
  assert.equal((await l.findings()).length, 0);
  assert.equal((await l.sends(list)).status, 200);
});

test("Ducky refuses the answers that Git does not confirm", async (t) => {
  const l = await inFix(t, [found("The list is empty."), found("A second.")]);
  const [one, two] = await l.findings();
  const reviewed = (await l.task()).local!.commit!;
  const refused = async (answers: object[], problem: RegExp) => {
    const { body, status } = await l.answers(answers as never);
    assert.equal(status, 400, JSON.stringify(body));
    assert.match(JSON.stringify(body.problems), problem);
  };
  const as = ({ id }: { id: string }, commit: string) => ({
    ...{ id, commit },
    answer: "fixed",
  });
  await refused([as(one, reviewed), as(two, reviewed)], /before the review/);
  const loose = memory.commitOn(l.root, reviewed);
  await refused([as(one, loose), as(two, loose)], /not on the branch/);
  l.change();
  const commit = l.commit();
  await refused([as(one, commit)], /\.2 has no answer/);
  await refused([as(one, commit), as(one, commit)], /two answers/);
  const other = { id: uuid(9) + ".1" };
  await refused(
    [as(one, commit), as(two, commit), as(other, commit)],
    /not in the list/,
  );
  l.change("src/left.ts");
  await refused([as(one, commit), as(two, commit)], /uncommitted changes/);
  const last = l.commit();
  assert.equal(
    (await l.answers([as(one, commit), as(two, last)] as never)).status,
    200,
  );
});

test("No key is in what Ducky keeps", async (t) => {
  const l = await inFix(t);
  const keys = [await l.reviewKey(), l.fixKey()];
  const kept = JSON.stringify([
    await l.read(),
    (await l.get("snapshot")).body,
    await l.panel(),
  ]);
  for (const key of keys) assert.ok(!kept.includes(key));
  const db = new DatabaseSync(l.dbPath);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all();
  for (const { name } of tables) {
    const rows = JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all());
    for (const key of keys) assert.ok(!rows.includes(key), String(name));
  }
  db.close();
});

async function merged(t: TestContext) {
  const l = await inFix(t);
  await l.fixes({ "The list is empty.": "The list is never empty." });
  await l.observe();
  await l.opens();
  l.state.pullState = "MERGED";
  l.state.listed = true;
  await l.observe();
  return l;
}

test("The texts go away some time after the end of the task", async (t) => {
  const l = await merged(t);
  const day = 24 * 60;
  l.pass((findingDays - 1) * day);
  await l.observe();
  const [before] = await l.findings();
  assert.equal(before.text, "The list is empty.");
  l.pass(2 * day);
  await l.observe();
  const [after] = await l.findings();
  const { answer, file, line, text, type } = after;
  assert.deepEqual([file, line, text, type], [...Array(3), "fix"]);
  assert.ok(answer?.kind === "refused" && answer.reason === undefined);
  assert.equal((await l.panel()).reviews.length, 1);
});

test("The texts of a task that goes on stay", async (t) => {
  const l = await inFix(t);
  l.end(l.author);
  await l.observe();
  l.pass((findingDays + 9) * 24 * 60);
  await l.observe();
  assert.equal((await l.findings())[0].text, "The list is empty.");
});

test("A review and its report are kept together, or not at all", async (t) => {
  const l = await inReview(t);
  const key = await l.reviewKey();
  const { commit } = (await l.reads(key)).body;
  const report = reportOf(commit);
  const [checked] = report.checked;
  const leak = { ...checked, how: "Read /Users/somebody/app" };
  const send = (body: object) => ask(l, body, key, reviewPath);
  const wrong = await send({
    findings: list,
    report: { ...report, checked: [leak] },
  });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.problems[0].at, "report.checked.0.how");
  const refused = await send({
    ...{ findings: [found("In /Users/somebody/app")], report },
  });
  assert.equal(refused.status, 400);
  assert.deepEqual(await l.panel(), { findings: [], reports: [], reviews: [] });
  assert.equal((await send({ findings: list, report })).status, 200);
  assert.equal((await send({ findings: list, report })).status, 200);
  assert.equal((await send({ findings: list })).status, 409);
  const { findings, reports } = await l.panel();
  assert.deepEqual([findings.length, reports.length], [1, 1]);
  assert.deepEqual(reports[0].checked, report.checked);
});

test("The answers and their report are kept together, or not at all", async (t) => {
  const l = await inFix(t);
  l.change();
  const commit = l.commit("Fix it");
  const answers = await fixed(l, commit);
  const [checked] = reportOf(commit).checked;
  const leak = { ...checked, how: "Read /Users/somebody/app" };
  const send = (report: object) =>
    ask(l, { answers, report }, l.fixKey(), fixesPath);
  const wrong = await send(reportOf(commit, { checked: [leak] }));
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.problems[0].at, "report.checked.0.how");
  assert.equal((await l.findings())[0].answer, undefined);
  assert.equal((await send(reportOf(commit))).status, 200);
  assert.equal((await l.findings())[0].answer!.kind, "fixed");
  assert.equal((await l.panel()).reports.length, 1);
});

test("Each kind is taken, and a bug needs a proof without a leak", async (t) => {
  const l = await inReview(t);
  const secret = "ghp_" + "a1B2".repeat(9);
  const { proof: given, ...bare } = found("The list is empty.");
  const { kind: _, ...unnamed } = found("The name is wrong.", { kind: "test" });
  const cases: [ReturnType<typeof found>, string][] = [
    [bare, "findings.0.proof"],
    [unnamed, "findings.0.kind"],
    [
      { ...bare, proof: { ...given!, how: "Read /Users/sample/a.ts." } },
      "findings.0.proof.how",
    ],
    [
      { ...bare, proof: { ...given!, result: "It is " + secret } },
      "findings.0.proof.result",
    ],
    [
      found("A token is there.", { kind: "improvement", secret: true }),
      "findings.0.kind",
    ],
  ];
  for (const [finding, at] of cases) {
    const { body, status } = await l.sends([finding]);
    assert.equal(status, 400, at);
    assert.deepEqual(
      body.problems.map((p: { at: string }) => p.at),
      [at],
    );
    assert.doesNotMatch(JSON.stringify(body.problems), /ghp_|sample/);
  }
  const all = [
    found("The list is empty."),
    found("A test is missing.", { kind: "test" }),
    found("The name is long.", { kind: "improvement" }),
    // A secret needs no proof.
    found("A token is there.", { secret: true }),
  ];
  assert.equal((await l.sends(all)).status, 200);
  assert.deepEqual(
    (await l.findings()).map((f) => [f.kind, !!f.proof, f.toRead]),
    [
      ["bug", true, undefined],
      ["test", false, undefined],
      ["improvement", false, undefined],
      ["bug", false, undefined],
    ],
  );
});

test("A reviewer with an older prompt can send findings without a kind", async (t) => {
  const l = await inReview(t, {
    prepare: (w) => setPlace(w, { corrects: "bugs" }),
  });
  l.sql(
    "UPDATE assignments SET record=json_remove(record,'$.kinds') WHERE requestId=?",
    l.reviewers[0].requestId,
  );
  const { kind: _, proof: __, ...old } = found("The list is empty.");
  const secret = { ...old, text: "A token is there.", secret: true };
  assert.equal((await l.sends([old, secret])).status, 200);
  const [first, second] = await l.findings();
  assert.deepEqual([first.kind, first.toRead], [undefined, undefined]);
  assert.deepEqual([second.kind, second.toRead], ["bug", undefined]);
  assert.equal((await l.task()).local!.toRead, 0);
});

const inPart = (part: Part, n = 0) =>
  found(`Finding ${n} of ${part}.`, { kind: "improvement", part });

test("A review over the limit of a part is refused, and nothing of it is kept", async (t) => {
  const l = await inReview(t, withArchitect);
  const { requestId } = l.reviewers[0];
  const { prompt } = l.state.started.find((s) => s.requestId === requestId)!;
  assert.match(prompt, /also has exactly one part: architecture, simplicity/);
  const { how } = (await l.reads()).body;
  assert.equal(
    how.findings[0].part,
    "architecture or simplicity or documentation",
  );
  const full = allParts.flatMap((part) =>
    Array.from({ length: partLimits[part] }, (_, n) => inPart(part, n)),
  );
  const { part: _, ...without } = inPart("simplicity");
  for (const [findings, at] of [
    [[...full, inPart("simplicity", 9)], "findings"],
    [[without], "findings.0.part"],
  ] as const) {
    const { body, status } = await l.sends([...findings]);
    assert.equal(status, 400);
    assert.deepEqual(
      body.problems.map((p: { at: string }) => p.at),
      [at],
    );
    assert.deepEqual(body.how, how);
  }
  const unread = await l.sends([{ ...full[0], part: "speed" as Part }]);
  assert.deepEqual([unread.status, unread.body.how], [400, how]);
  assert.equal((await l.findings()).length, 0);
  const secret = found("A token is there.", {
    ...{ secret: true, part: "simplicity" },
  });
  assert.equal((await l.sends([...full, secret])).status, 200);
  const kept = await l.findings();
  assert.deepEqual(
    kept.map((f) => f.part),
    [...full, secret].map((f) => f.part),
  );
  // Whoever corrects them reads the part.
  l.end(l.agent(requestId));
  await l.observe();
  const { body } = await l.reads(l.fixKey(), fixesPath);
  assert.equal(body.findings[0].part, "architecture");
});

test("A review approved before the parts is taken without them", async (t) => {
  const l = await local(t, withArchitect);
  // The words of before had no part.
  l.sql(
    `UPDATE workflowRuns SET record=replace(record, 'Part \\"', 'Look at \\"')`,
  );
  await l.writes();
  await l.commits();
  const { requestId } = l.reviewers[0];
  const { prompt } = l.state.started.find((s) => s.requestId === requestId)!;
  assert.doesNotMatch(prompt, /exactly one part|`parts`|"parts"/);
  const record = (await l.history(requestId)).assignments.find(
    (a) => a.requestId === requestId,
  )!;
  assert.deepEqual([record.kinds, record.parts], [true, undefined]);
  const { how } = (await l.reads()).body;
  assert.equal("part" in how.findings[0], false);
  const many = Array.from({ length: 7 }, (_, n) => found("Finding " + n));
  assert.equal((await l.sends(many)).status, 200);
});
