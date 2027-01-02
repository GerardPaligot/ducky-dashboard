import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";
import { stageTools } from "./lib/stages.mjs";

// Outside the demo: what the page reads, and a text while something else happens.
await prove(async (tools) => {
  const { page, base, dialog, now, openLine } = tools;
  const { focused, opened, reach, summary } = stageTools(tools);
  const { keyboard } = page;
  const views = viewsOf(tools);
  const { projectId, scoped, synthetic } = await answerProject(page);
  const [builder] = synthetic.bots;
  const { sourceId } = builder;
  const boss = bot(sourceId, "Boss", { kind: "chief" });
  const [id, check] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  // Nothing keeps it from a merge.
  Object.assign(scoped.prs[0], {
    ...{ ci: "passed", review: "approved", mine: true, conflicts: false },
    ...{ mergeState: "allowed", unresolved: 0 },
  });
  const { url } = scoped.prs[0];
  const question = "Can the old rows go?";
  const checkOf = (requestId, answer) => ({
    ...{ requestId, head: "c".repeat(40), base: "main", at, events: [] },
    answer: { at, ...answer },
  });
  const run = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    ...{ pull: { number: 42, url }, state: { kind: "ready", at, open: 0 } },
    botId: builder.id,
    steps: [
      { id: "code", by: builder.id, requestId: id },
      { id: "final", by: boss.id, requestId: check },
    ],
    checks: [
      checkOf(check, {
        ...{ kind: "ask", because: "loss", question },
        reason: "They are gone then.",
      }),
    ],
  };
  const workflows = {
    saved: [{ sourceId, on: true, openPR: true, final: boss.id }],
    runs: [run],
  };
  const image = (side) => ({
    ...{ src: "/api/screenshots/" + side, width: 800, height: 500 },
  });
  // No agent of the task, because it would need the owner first.
  Object.assign(scoped, { workflows, agents: [] });
  Object.assign(synthetic, {
    ...{ workflows, agents: [], bots: [...synthetic.bots, boss] },
    screenshots: [
      {
        ...{ url, commit: "a".repeat(40), outdated: false, takenAt: at },
        pairs: [
          {
            ...{ title: "Home", size: "wide" },
            ...{ before: image("before"), after: image("after") },
          },
        ],
      },
    ],
  });
  const asked = new Set();
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    const [kind] =
      pathname.match(
        /(?<=^\/api\/|^\/api\/page\/)(costs|results|screenshot)\b/,
      ) ?? [];
    if (kind) asked.add(kind);
  });

  // Only an open line reads its images, its costs and its results.
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await now.getByText(question).waitFor();
  await dialog.getByText("2 images", { exact: true }).waitFor();
  const again = page.waitForResponse("**/api/page/overview*");
  await page.clock.runFor(15_000);
  await again;
  assert.deepEqual([...asked], []);
  const costs = page.waitForRequest("**/api/costs/task*");
  const results = page.waitForRequest("**/api/results*");
  await openLine("Cost and results");
  await Promise.all([costs, results]);
  assert.deepEqual([...asked].sort(), ["costs", "results"]);
  const images = page.waitForRequest("**/api/page/screenshot?*");
  await openLine("Screens");
  await images;

  // The owner writes, and another check answers meanwhile.
  const field = now.getByRole("textbox", { name: "Your answer" });
  const merge = now.getByRole("button", { name: "Merge #42" });
  await merge.waitFor();
  await field.focus();
  await keyboard.type("Keep them");
  run.checks[0].events = [{ kind: "outdated", at }];
  run.checks.push(
    checkOf(crypto.randomUUID(), { kind: "merge", reason: "All is done." }),
  );
  const changed = now.getByText("This changed while you were writing.");
  await later(changed, { within: 20_000 });
  await focused(field);
  await keyboard.type(" for a year.");
  const text = "Keep them for a year.";
  assert.equal(await field.inputValue(), text);
  await now.getByText("Needs you", { exact: true }).waitFor();
  await now.getByText(question).waitFor();
  assert.deepEqual((await opened().allTextContents()).sort(), [
    "Cost and results",
    "Screens",
  ]);
  // The question is not about the commit that a merge would take now.
  assert.equal(await merge.count(), 0);
  await views("changed");

  // The new question comes when the owner asks for it, and the text is kept.
  await reach(now.getByRole("button", { name: "Show what is new" }));
  await keyboard.press("Enter");
  await now.getByText("Ready to merge", { exact: true }).waitFor();
  await focused(now);
  assert.equal(await changed.count(), 0);
  assert.equal(await now.getByText(question).count(), 0);
  await summary("Decisions").getByText("Text that was not sent").waitFor();
  const decisions = await openLine("Decisions");
  await decisions
    .getByRole("region", { name: "Text that was not sent" })
    .getByText(text, { exact: true })
    .waitFor();
  await views("not-sent");

  // The task goes on. What is open and the focus stay, at each new stage.
  await reach(summary("Decisions"));
  const open = await opened().allTextContents();
  const next = { ...checkOf(crypto.randomUUID()), answer: undefined };
  run.checks.push(next);
  const ready = run.state;
  for (const [state, answer, label] of [
    [{ kind: "waiting", step: "final" }, undefined, "Final check"],
    [ready, { at, kind: "merge", reason: "It is done." }, "Ready to merge"],
  ]) {
    Object.assign(run, { state });
    Object.assign(next, { answer });
    await later(now.getByText(label, { exact: true }), { within: 20_000 });
    await focused(summary("Decisions"));
    assert.deepEqual(await opened().allTextContents(), open);
  }
});

// What the demo has no task for: a question while findings have no answer, a draft, and a
// pull request that is ready without a final check.
await prove(async (tools) => {
  const { page, base, now } = tools;
  const { screen } = stageTools(tools);
  const { projectId, scoped, synthetic } = await answerProject(page);
  const [builder] = synthetic.bots;
  const [pr] = scoped.prs;
  const [id, send] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  const counts = { found: 1, fixed: 0, refused: 0, open: 1, secrets: 0 };
  const image = { src: "/api/screenshots/a", width: 800, height: 500 };
  const pairs = [{ title: "Home", size: "wide", before: image, after: image }];
  Object.assign(synthetic, {
    ...{ agents: [] },
    screenshots: [
      ...[{ url: pr.url, commit: "a".repeat(40), outdated: false, pairs }],
    ].map((s) => ({ ...s, takenAt: at })),
  });
  const show = async (more, pull) => {
    const run = {
      ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
      ...{ botId: builder.id, pull: { number: 42, url: pr.url } },
      steps: [
        { id: "code", by: builder.id, requestId: id },
        { id: "fix", by: "author", requestId: send },
        { id: "open", by: "author" },
      ],
      ...more,
    };
    const workflows = { saved: [], runs: more ? [run] : [] };
    Object.assign(synthetic, { workflows });
    Object.assign(scoped, { workflows, agents: [], prs: [{ ...pr, ...pull }] });
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/123`);
    await now.waitFor();
    return screen();
  };

  const asks = await show({
    state: { kind: "waiting", step: "fix", you: true, note: "No answer." },
    local: { ...counts, sends: [send], unanswered: true },
    blocks: [
      {
        ...{ id: crypto.randomUUID(), step: "fix", agentId: "writer", at },
        ...{ updatedAt: at, said: "Which one?", why: "It stopped." },
        answer: {
          ...{ kind: "ask", at, question: "Which key?", message: "The old." },
          reason: "Only the owner has it.",
        },
        events: [],
      },
    ],
  });
  assert.deepEqual(asks.mains, ["Send to the agent"]);
  assert.deepEqual(asks.others, ["Send again", "Go on anyway"]);

  const note = "#42 is a draft. Mark it ready for review.";
  const draft = await show(
    { state: { kind: "waiting", step: "open", you: true, note } },
    { draft: true, ci: "passed" },
  );
  await now.getByText(note).waitFor();
  assert.deepEqual(draft.mains, ["Open #42"]);

  const ready = await show(
    { state: { kind: "ready", at, open: 0 } },
    {
      ...{ ci: "passed", review: "approved", mine: true, conflicts: false },
      ...{ mergeState: "allowed", unresolved: 0 },
    },
  );
  assert.equal(ready.label, "Ready for you");
  assert.deepEqual(ready.mains, ["Merge #42"]);
  // Its first images, which have no answer here.
  await now.getByText("Home").waitFor();
  await now.getByText("This image did not load.").nth(1).waitFor();

  // One that waits for an approval needs nothing from the owner.
  const waits = await show(undefined, {
    ...{ ci: "passed", review: "pending", unresolved: 2 },
    ...{ mine: true, conflicts: false },
  });
  assert.deepEqual(waits.mains, []);
  assert.deepEqual(waits.others, ["Address feedback", "See the comments"]);
});
