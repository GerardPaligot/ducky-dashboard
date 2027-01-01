import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { endPath, judgePath } from "../shared/completions.ts";
import { hasUse, usesOf } from "../shared/schema/kinds.ts";
import { requestNames, requestsTo, talkJob } from "../shared/talks.ts";
import {
  answers,
  asked,
  choosing,
  questions,
  rests,
} from "./choices.fixture.ts";
import { finished, issueOf, judges } from "./completions.fixture.ts";
import { approval, approving, plan } from "./designs.fixture.ts";
import {
  ask,
  checkers,
  keyOf,
  mergeable,
  setMerger,
  row,
} from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { review } from "./workflows.fixture.ts";
import {
  answer as answerBlocked,
  looks,
  setAnswerer,
} from "./unblock.fixture.ts";

type Request = keyof typeof requestNames;

test("Each request to the Chief of Staff about one work is a message in the same conversation", async (t) => {
  const s = await approving(t, { settings: { review: undefined } });
  issueOf(s);
  s.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(s, "lead");
  await setAnswerer(s, "lead");
  const { build } = await s.start();
  const builder = s.agent(build.requestId);
  // Its workflow is not there before the design is approved.
  const state = async () => JSON.stringify((await s.run())?.state);

  // In the order of the work. Each step answers the request before it, and goes on until
  // Ducky makes its own. A new kind of request needs a step here.
  const steps: Record<Request, () => Promise<void>> = {
    async "design-checker"() {
      s.write(plan());
      s.rest();
      await s.look();
    },
    async "result-checker"() {
      await s.answer(approval);
      await s.look();
      const key = keyOf(s.builds()[0].prompt);
      const said = await ask(s, finished, key, endPath);
      assert.equal(said.status, 200, JSON.stringify(said.body));
      s.end(builder);
      await s.look();
    },
    // After such a question the workflow stays at its pull request, and Ducky takes no result
    // without code any more. So the result comes first.
    async "block-checker"() {
      const [{ prompt, requestId }] = judges(s);
      const back = { answer: "back", reason: "The column is not there." };
      const said = await ask(s, back, keyOf(prompt), judgePath);
      assert.equal(said.status, 200, JSON.stringify(said.body));
      s.end(s.agent(requestId));
      await s.look();
      assert.match(s.said(-1, builder)!, /> The column is not there\./);
      s.stops("Which name must the column have?");
      s.pass(3);
      await s.look();
    },
    async "final-checker"() {
      assert.equal(looks(s).length, 1, await state());
      await answerBlocked(s);
      await s.look();
      assert.match(s.said(-1, builder)!, /> Run them again\./);
      memory.commit(s.tree, "Build");
      s.end(builder);
      s.openPull(build, mergeable);
      await s.look();
    },
  };

  const conversations = new Set<string>();
  const made: string[] = [];
  // What the page reads after a request, and what the tools were asked.
  async function check(request?: Request) {
    const { agents, assignments, talks } = await s.read();
    assert.equal(talks!.length, 1);
    const [{ agentId, id, work }] = talks!;
    assert.equal(work, build.requestId);
    assert.ok(agentId);
    conversations.add([id, agentId].join(" "));
    assert.equal(conversations.size, 1, [...conversations].join(", "));
    assert.deepEqual(
      agents.filter((a) => a.talk).map((a) => [a.id, a.talk]),
      [[agentId, work]],
    );
    if (request) made.push(request);
    const chief = assignments!
      .filter((a) => hasUse("chief", a.profile))
      .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    assert.deepEqual(
      chief
        .filter((a) => a.requestId !== id)
        .map((a) => [a.profile, a.existingAgentId, a.agentId]),
      made.map((profile) => [profile, agentId, agentId]),
      await state(),
    );
    assert.deepEqual(
      s.state.talks.map((asked) => asked.requestId),
      [id],
    );
    // Only the designer and the builder have an agent of their own.
    assert.deepEqual(
      s.state.started.map((asked) => asked.requestId),
      [s.ids.design, s.ids.build].slice(0, s.builds().length + 1),
    );
    assert.deepEqual([...new Set(s.state.asked.map((a) => a.id))], [agentId]);
    return { agentId, assignments };
  }

  for (const [request, step] of Object.entries(steps)) {
    await step();
    await check(request as Request);
  }

  assert.equal(checkers(s).length, 1);
  const { body } = await ask(s);
  const verdict = {
    ...{ answer: "merge", reason: "Read all of it.", decisions: [] },
    proof: [row()],
  };
  const said = await ask(s, { commit: body.pullRequest.commit, ...verdict });
  assert.equal(said.status, 200, JSON.stringify(said.body));
  s.end(s.agent(checkers(s)[0].requestId));
  await s.look();
  assert.equal(s.state.merges.length, 1, await state());

  const { agentId, assignments } = await check();
  // `project-lead` prepares the plan of a project, and `start-chooser` reads what happened in
  // it, so they are about no single work.
  assert.deepEqual(
    made.toSorted(),
    usesOf("chief")
      .filter(
        (use) => !["project-lead", "start-chooser", talkJob].includes(use),
      )
      .toSorted(),
  );
  assert.deepEqual(
    requestsTo(agentId, assignments),
    Object.values(requestNames).map((name) => ({ name, count: 1 })),
  );
});

test("The question about the reviewers and the final check are in the same conversation", async (t) => {
  const w = await choosing(t);
  const request = await asked(w);
  await answers(w, "Bot 5", "Bot 6");
  rests(w);
  await w.observe();
  w.end(review(request, 0));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1);
  const { assignments, talks } = await w.read();
  const [{ agentId }] = talks!;
  assert.equal(talks!.length, 1);
  assert.deepEqual([questions(w)[0].id, checkers(w)[0].id], [agentId, agentId]);
  assert.deepEqual(requestsTo(agentId!, assignments), [
    { name: "reviewers", count: 1 },
    { name: "final check", count: 1 },
  ]);
});
