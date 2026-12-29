import "../testing/setup.ts";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewer, tested, urlOf } from "./bug-tests.fixture.ts";
import { type ProjectCosts } from "../shared/schema/costs.ts";
import { openCosts } from "./storage/costs.ts";
import { formatOf } from "./storage/format.ts";
import { openLocal } from "./storage/local.ts";

test("A whole test leaves nothing in the results, in a review or on GitHub", async (t) => {
  const b = await tested(t);
  const results = async () => {
    const { status, body } = await b.w.get(`results?project=${b.w.project.id}`);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const before = await results();
  const findings = b.results.findings(urlOf(110));
  await b.begin({ change: b.change() });
  await b.finish();
  await b.next();
  await b.w.noted();
  const after = await results();
  const jobs = new Set(b.jobs().map((j) => j.id));
  assert.equal(
    after.steps.some((s: { id: string }) => jobs.has(s.id)),
    false,
  );
  assert.deepEqual(after.steps, before.steps);
  assert.deepEqual(after.findings, before.findings);
  assert.deepEqual(b.results.findings(urlOf(110)), findings);
  assert.equal(
    [...b.results.ends().keys()].some((id) => jobs.has(id)),
    false,
  );
  const local = openLocal(b.w.dbPath);
  t.after(() => local.close());
  assert.deepEqual(local.withText(), []);
  for (const id of [b.test().id, ...jobs]) {
    assert.deepEqual(local.findings(id), []);
    assert.equal(local.reviewDigest(id), undefined);
  }
  // Nobody got a message, and no prompt says how to write on GitHub.
  assert.deepEqual(b.w.state.sent, []);
  assert.deepEqual(b.w.state.asked, []);
  for (const { prompt } of b.launches()) {
    assert.equal(/gh api .*-X (POST|PATCH|PUT)/i.test(prompt), false);
    assert.equal(/gh pr (comment|review|create|merge)/.test(prompt), false);
  }
});

test("An agent of a test belongs to its project, and to no bot and no pull request", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const { requestId } = b.last();
  const launch = b.projects.assignment(requestId)!;
  assert.deepEqual(
    [launch.botId, launch.prNumber, launch.revision, launch.taskId],
    [undefined, undefined, undefined, undefined],
  );
  assert.equal(launch.workflow, undefined);
  assert.equal(launch.projectId, b.w.project.id);
  assert.equal(launch.planned, true);
  const { projects } = await b.w.read();
  assert.ok(projects!.some((p) => p.id === launch.projectId));
  assert.notEqual(launch.botId, reviewer);
});

test("The cost of a test is in its project, and not in the bot", async (t) => {
  const b = await tested(t);
  const costs = openCosts(b.w.dbPath);
  t.after(() => costs.close());
  await b.begin({ pulls: 1 });
  await b.next();
  const { requestId } = b.last();
  const agentId = b.w.agent(requestId);
  costs.save([
    {
      ...{ file: "one", agentId, compactions: [], state: {} as never },
      messages: [
        {
          ...{ id: "a", at: new Date().toISOString(), model: "fake-one" },
          ...{ input: 1234, output: 0, cacheRead: 0, cacheWrite: 0 },
          cacheWriteLong: 0,
        },
      ],
    },
  ]);
  const { status, body } = await b.w.get(
    `costs/project?project=${b.w.project.id}`,
  );
  assert.equal(status, 200, JSON.stringify(body));
  const { periods }: ProjectCosts = body;
  assert.ok(periods.length);
  for (const { bots } of periods) {
    const own = bots.filter((x) => x.cost.tokens.input === 1234);
    assert.deepEqual(
      own.map((x) => x.botId),
      [undefined],
    );
  }
});

test("Nobody can start an agent of a test without one", async (t) => {
  const b = await tested(t);
  for (const profile of ["commit-reviewer", "finding-matcher"] as const) {
    const request = b.w.approved({
      ...{ profile, taskId: undefined, bot: undefined },
    });
    const { status, body } = await b.w.post("launch", {
      ...{ ...request, workflow: undefined },
    });
    assert.equal(status, 400);
    assert.match(body.error, /on the page of its bot/);
  }
  assert.equal(b.w.state.started.length, 0);
});

test("Opening the page changes no format, and the first launch does", async (t) => {
  const b = await tested(t);
  b.w.sql("PRAGMA user_version = 27");
  const read = () => {
    const db = new DatabaseSync(b.w.dbPath);
    const format = formatOf(db);
    db.close();
    return format;
  };
  await b.show();
  assert.equal(read(), 27);
  await b.begin({ pulls: 1 });
  assert.equal(read(), 27);
  await b.next();
  assert.equal(read(), 28);
});

test("An agent that answered is no work for the owner", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  const { requestId } = b.last();
  await b.review([]);
  b.w.end(b.w.agent(requestId));
  b.w.pass(10);
  const agent = (await b.w.read()).agents.find(
    (a) => a.id === b.w.agent(requestId),
  );
  assert.equal(agent?.progress?.kind, "finished");
});
