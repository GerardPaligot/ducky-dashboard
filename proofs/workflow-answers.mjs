import assert from "node:assert/strict";
import { pausedNote } from "../shared/plans.ts";
import { restoredReason, stepNames } from "../shared/workflows-words.ts";
import { bot, mate } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { missed, noteIn, sends, tryAgain } from "./lib/clicks.mjs";
import { pairedDevice } from "./lib/page.mjs";
import { answerTask } from "./lib/server.mjs";
import { areaViewsOf as viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";
import { followed } from "./lib/workflow-start.mjs";

// Outside the demo: what the page sends, and what it does when Ducky cannot answer.
await prove(async (tools) => {
  const { page, base, map, dialog, button, tabs, shot, narrow, wide } = tools;
  const { fits, now, newAgent, openLine, openMore } = tools;
  const { server, project } = await answerTask(page);
  const { id, sourceId: root } = project;
  const coder = bot(root, "Coder");
  const checker = bot(root, "Checker", { kind: "reviewer", comments: true });
  const second = bot(root, "Second", { kind: "reviewer", comments: true });
  const bots = [coder, checker, second];
  const saved = {
    ...{ sourceId: root, on: true, openPR: false },
    ...{ review: [checker.id, second.id], fix: "author" },
  };
  Object.assign(server, { bots, workflows: { saved: [saved], runs: [] } });
  const open = async (state = {}) => {
    Object.assign(server, { unread: false, noBase: false, posts: [] }, state);
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    await openMore();
    await newAgent.click();
    // Other bots can take the task too.
    await mate(dialog, "Coder").check();
    await follow.waitFor();
  };
  const launch = button("Start Coder");
  const follow = dialog.getByRole("switch", { name: followed });

  // Without the account, no reviewer starts in silence. The task can start alone.
  await open({ unread: true });
  await dialog.getByText("Ducky could not read your GitHub").waitFor();
  assert(await launch.isDisabled());
  await shot("no-account-dark");
  await follow.uncheck();
  await launch.click({ trial: true });
  await follow.check();
  server.unread = false;
  await button("Retry").click();
  await launch.click({ trial: true });
  await open({ noBase: true });
  await dialog.getByText("Git did not answer.").waitFor();
  assert(await launch.isDisabled());
  await dialog.getByText("The prompts are not ready.").waitFor();
  server.noBase = false;
  await button("Try again").click();
  await launch.click({ trial: true });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  assert.match(
    await steps.getByRole("listitem").first().innerText(),
    /^You\s+open the pull request$/,
  );

  // A retry sends the same steps, so that none starts twice.
  server.refused = "The workflow changed. Check the next steps again.";
  await launch.click();
  await noteIn(dialog).getByText(server.refused).waitFor();
  server.refused = undefined;
  await tryAgain(page);
  await launch.click();
  await page.locator(".toast").getByText("Agent launched").waitFor();
  const [first, again] = server.posts.map(([, body]) => body);
  assert.deepEqual(first, again);
  const { review, fix, open: asks } = first.workflow;
  assert.equal(asks, undefined);
  assert.deepEqual(
    review.map((r) => r.bot.id),
    [checker.id, second.id],
  );
  for (const { comments } of review)
    assert.deepEqual(comments, {
      account: "sample-owner",
      audience: "private",
    });
  assert.equal(fix.profile, "findings-fixer");
  assert.equal(
    new Set([first, ...review, fix].map((r) => r.requestId)).size,
    4,
  );

  // Only the approval of the design starts who only compares the code with it, unless the
  // owner chose it. Two other bots review the rest.
  const sage = bot(root, "Sage", { kind: "architect" });
  const inspector = bot(root, "Inspector", {
    ...{ kind: "architect", comments: true },
  });
  const { workflows } = server;
  const others = [
    bot(root, "Trimmer", { kind: "simplifier", comments: true }),
    bot(root, "Scribe", { kind: "documenter", comments: true }),
  ];
  const rest = others.map(({ id }) => [id, undefined]);
  server.bots = [coder, checker, sage, inspector, ...others];
  server.workflows = {
    saved: [
      {
        ...saved,
        review: [checker.id, inspector.id, ...others.map(({ id }) => id)],
      },
    ],
    runs: [],
  };
  const reviewOf = async (clicks) => {
    await open();
    await dialog.getByRole("switch", { name: "Start with a design" }).check();
    await mate(dialog, "Sage").check();
    const box = dialog.getByRole("checkbox", { name: "Inspector" });
    for (let n = 0; n < clicks; n++) await box.click();
    await button("Start Sage").click();
    await page.locator(".toast").getByText("Design started").waitFor();
    const [path, { type, build }] = server.posts[0];
    assert.deepEqual([path, type], ["/api/page/change-design", "start"]);
    return build.workflow.review.map((r) => [r.bot.id, r.withDesign]);
  };
  assert.deepEqual(await reviewOf(0), [
    [checker.id, undefined],
    [inspector.id, true],
    ...rest,
  ]);
  assert.deepEqual(await reviewOf(1), [[checker.id, undefined], ...rest]);
  assert.deepEqual(await reviewOf(2), [
    [checker.id, undefined],
    [inspector.id, undefined],
    ...rest,
  ]);
  Object.assign(server, { workflows, bots });

  // A change that Ducky refuses is not shown as saved.
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + id);
  await tabs.getByText("Workflow").click();
  const { line, toggle } = workflowIn(page);
  const opens = line("Pull request");
  await opens.open();
  const opening = opens.choice("How does it open?");
  server.refused = "Enable this project first.";
  await opening.value("By itself").click();
  // The reason is in its line.
  await noteIn(opens.area).getByText(server.refused).waitFor();
  await opening.is("You open it");
  await opens.stateIs("You");
  assert.equal(await noteIn(map).count(), 1);

  // Without bots, a workflow that is on can still be turned off.
  server.refused = undefined;
  server.bots = [];
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + id);
  await tabs.getByText("Workflow").click();
  assert(await toggle.isChecked());
  await toggle.click();
  await page.locator(".toast").getByText("Workflow saved").waitFor();
  assert.equal(server.posts.at(-1)[1].workflow.on, false);
  server.bots = bots;

  // One reviewer works, and the other one waits.
  const waits = (note, by) => ({
    saved: [],
    runs: [
      {
        ...{
          id: checker.id,
          projectId: id,
          taskId: "42",
          title: "Sample task",
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        steps: [
          { id: "review", by: checker.id, requestId: id, review: "working" },
          {
            ...{ id: "review", by: second.id, requestId: second.id },
            review: "waiting",
          },
        ],
        state: {
          ...{ kind: "waiting", step: "review", note },
          queue: { since: "2026-01-01T00:00:00.000Z", by },
        },
      },
    ],
  });
  for (const [note, label, by] of [
    ["3 of 3 agents are running on this Mac.", "Waiting for room", "mac"],
    [
      "2 of 2 agents are running in this project.",
      "Waiting for room",
      "project",
    ],
    ["Ducky cannot check Paseo.", "Waiting to start"],
  ]) {
    server.workflows = waits(note, by);
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    const line = (await openLine("Steps"))
      .locator("ol > li")
      .filter({ hasText: "Second" });
    await line.getByText(label, { exact: true }).waitFor();
    await dialog.getByText(note).waitFor();
    assert.equal(
      await dialog.getByRole("link", { name: "Change this limit" }).count(),
      by ? 1 : 0,
    );
  }
  await shot("waiting-dark");

  // The workflow of a project that is gone still opens, and can be dismissed.
  const run = "22222222-2222-4222-8222-222222222222";
  server.refused = undefined;
  server.projects = [];
  server.tasks = [];
  server.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: run, projectId: id, taskId: "42", title: "Sample task" },
        createdAt: "2026-01-01T00:00:00.000Z",
        steps: [
          { id: "code", requestId: run },
          { id: "open", by: "you" },
        ],
        state: {
          kind: "stopped",
          step: "code",
          reason: "Its project is gone.",
        },
      },
    ],
  };
  await page.goto("about:blank");
  await page.goto(base + "/#open/Workflow%3A" + run);
  await dialog.getByText("Its project is gone.").waitFor();
  await shot("gone-dark");
  await openMore();
  await dialog.getByRole("button", { name: "Dismiss", exact: true }).click();
  await page.locator(".toast").getByText("Workflow dismissed").waitFor();
  assert.deepEqual(server.posts.at(-1), [
    "/api/page/change-workflow",
    { type: "dismiss", id: run },
  ]);

  // One whose project is not found for some minutes needs the owner, and only waits.
  const [stopped] = server.workflows.runs;
  const note =
    "This project is unavailable. Git gave no address for this project, and you linked example/app. Check the origin of its checkout. Then the workflow continues by itself.";
  const waiting = { kind: "waiting", step: "code", note };
  const listed = map
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: /^Workflows without a project/ }),
    })
    .locator(".session");
  const projects = async (state) => {
    server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    await page.goto("about:blank");
    await page.goto(base + "/#projects");
    await map.getByText("Not available", { exact: true }).waitFor();
  };
  server.unavailable = [
    {
      ...{ id, name: "Backlog", sourceId: root },
      ...{ reason: "repository", detail: "Git gave no address." },
      repository: "example/app",
    },
  ];
  const at = "2026-01-01T00:05:00.000Z";
  // This project has no page, so the list of the projects shows it.
  await projects({ ...waiting, project: "missing" });
  await listed.getByText("Waits for you").waitFor();
  await listed.getByText("Git gave no address for this project").waitFor();
  assert.equal(await map.getByRole("button", { name: /^Dismiss/ }).count(), 0);
  await shot("project-missing-dark");
  await narrow();
  assert(await fits(map));
  await shot("project-missing-phone");
  await wide();
  await listed.getByRole("button").first().click();
  await dialog.getByText("Waits for you").first().waitFor();
  await projects({ ...waiting, project: "checking" });
  assert.equal(await listed.count(), 0);
  // So does the one of a project that the owner removed, also the last project.
  server.unavailable = [];
  for (const sources of [undefined, []]) {
    server.sources = sources;
    server.workflows = { saved: [], runs: [stopped] };
    await page.goto("about:blank");
    await page.goto(base + "/#projects");
    await listed.getByText("Workflow stopped").waitFor();
    await button("Resume Sample task").waitFor();
  }

  // The project is back, with its page.
  const known = {
    projects: undefined,
    tasks: undefined,
    sources: undefined,
    unavailable: undefined,
  };
  Object.assign(server, known);
  await page.goto("about:blank");
  await page.goto(base + "/#projects");
  await map.locator(".project-card").getByText("Backlog").first().waitFor();
  assert.equal(await listed.count(), 0);
  const attention = async (state) => {
    server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    await page.goto("about:blank");
    await page.goto(base);
    await tools.attention("Backlog");
  };

  // The page says which stop it resumes, and shows a refusal.
  const reason = "The agent failed.";
  await attention({ kind: "stopped", step: "code", reason, at });
  server.refused = "This workflow changed. Check it again.";
  await button("Resume Sample task").click();
  await noteIn(page).getByText(server.refused).first().waitFor();
  assert.deepEqual(server.posts.at(-1), [
    "/api/page/change-workflow",
    { type: "resume", id: run, at },
  ]);
  server.refused = undefined;
  await attention({ kind: "stopped", step: "code", reason, at, closed: true });
  await button("Dismiss Sample task").waitFor();
  assert.equal(await button("Resume Sample task").count(), 0);

  // After a restore, a step may run twice, so the page asks first.
  const views = viewsOf(tools);
  const pull = {
    number: 42,
    url: "https://github.com/example/app/pull/42",
  };
  const restored = (unsure, more) => ({
    ...stopped,
    steps: [
      { id: "code", by: coder.id, requestId: run },
      { id: "open", by: "author", requestId: coder.id },
      { ...{ id: "review", by: checker.id }, review: "waiting" },
      { id: "fix", by: "author", requestId: second.id },
    ],
    state: {
      kind: "stopped",
      step: unsure[0],
      reason: restoredReason(unsure),
      at,
    },
    unsure,
    ...more,
  });
  const visit = async (hash, state, from = base) => {
    Object.assign(server, { posts: [], accept: undefined }, state);
    await page.goto("about:blank");
    await page.goto(from + "/#" + hash);
  };
  const runs = (...list) => ({ workflows: { saved: [], runs: list } });
  const asking = dialog.getByRole("heading", { name: "Resume this workflow?" });
  const twice = dialog.getByRole("list", { name: "May run twice" });
  const confirm = dialog.getByRole("button", { name: "Resume", exact: true });
  const back = () => asking.waitFor({ state: "detached" });
  const request = [
    "/api/page/change-workflow",
    { type: "resume", id: run, at },
  ];

  // From its card, without the launch and the pull request, on this Mac and on a paired
  // device.
  const device = await pairedDevice(page, base);
  for (const from of [base, device]) {
    await visit("projects/" + id, runs(restored(["open"])), from);
    await map.getByRole("button", { name: /^Board/ }).click();
    const needs = map.locator(".board > div").first();
    await needs.getByText("Ducky was restored from a copy").waitFor();
    await needs.getByText("“Open the pull request”").waitFor();
    if (from === base) await views("restored-board", map, needs);
    await button("Resume Sample task").click();
    await asking.waitFor();
    assert.deepEqual(await twice.locator("li").allInnerTexts(), [
      "Open the pull request",
    ]);
    await dialog.getByText("this step. It may run twice").waitFor();
    await dialog
      .getByText("wrote the code. First check its conversation.", {
        exact: false,
      })
      .waitFor();
    await button("Cancel").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(server.posts, []);
    await button("Resume Sample task").click();
    server.accept = () => {
      const state = { kind: "waiting", step: "open" };
      server.workflows = { saved: [], runs: [{ ...stopped, state }] };
    };
    await confirm.click();
    await page.locator(".toast").getByText("Workflow resumed").waitFor();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(server.posts, [request]);
    await button("Resume Sample task").waitFor({ state: "detached" });
  }

  // From its task, it says where to look, and returns there.
  const both = restored(["fix", "conflicts"], {
    pull,
    conflicts: { by: "author", requestIds: [] },
  });
  const launched = {
    ...{ requestId: run, projectId: id, taskId: "42", profile: "auto" },
    ...{ orchestrator: "orca", provider: "codex", status: "started" },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const task42 = "projects/" + id + "/tasks/42";
  await visit(task42, { ...runs(both), assignments: [launched] });
  await now.getByText("“Fix the findings”, “Fix the conflicts”").waitFor();
  await now.getByText("Ducky first names what may run twice").waitFor();
  assert.equal(await now.getByText("does not start again").count(), 0);
  await views("restored-task", dialog, now);
  await confirm.click();
  await asking.waitFor();
  assert.deepEqual(await twice.locator("li").allInnerTexts(), [
    "Fix the findings",
    "Fix the conflicts",
  ]);
  await dialog
    .getByText("check its conversation in Orca, and pull request #42.")
    .waitFor();
  await views("resume", dialog);
  await page.keyboard.press("Escape");
  await back();
  await now.getByText("Workflow stopped").waitFor();
  assert.deepEqual(server.posts, []);

  // A review starts agents, so it says to look for them, and not for a message.
  const looks = "that already review pull request #42, and for their comments";
  const resuming = async (unsure, more = { pull }) => {
    await visit(task42, runs(restored(unsure, more)));
    await confirm.click();
    await asking.waitFor();
    assert.deepEqual(
      await twice.locator("li").allInnerTexts(),
      unsure.map((step) => stepNames[step]),
    );
  };
  await resuming(["review"]);
  await dialog.getByText(looks).waitFor();
  assert.equal(await dialog.getByText("message to the agent").count(), 0);
  await views("resume-review", dialog);
  await resuming(["review"], {});
  await dialog.getByText("already review its pull request, and").waitFor();
  await resuming(["open", "review"]);
  await dialog.getByText(looks).waitFor();
  await dialog.getByText("The other step is a message to the agent").waitFor();
  await resuming(["open", "review", "fix"]);
  await dialog.getByText(looks).waitFor();
  await dialog
    .getByText("Each other step is a message to the agent that wrote the code.")
    .waitFor();
  await dialog
    .getByText("check its conversation in Orca, and pull request #42.")
    .waitFor();
  await views("resume-both", dialog);
  await visit(task42, runs(both));

  // The dialog closes at the click. After a refusal, Try again shows it once more.
  await confirm.click();
  await asking.waitFor();
  server.refused = "This workflow changed. Check it again.";
  await confirm.click();
  await noteIn(dialog).getByText(server.refused).waitFor();
  await tryAgain(page);
  await asking.waitFor();
  await noteIn(dialog).getByText(server.refused).waitFor();
  await views("resume-refused", dialog);
  server.refused = undefined;
  server.accept = () => {
    const state = { kind: "waiting", step: "fix" };
    const { unsure: _, ...rest } = both;
    server.workflows = { saved: [], runs: [{ ...rest, state }] };
  };
  await confirm.click();
  await back();
  await now.getByText("Fixing the findings").waitFor();
  assert.deepEqual(server.posts, [request, request]);

  // Another page came on screen meanwhile. The refusal is a notice there.
  await visit(task42, runs(both));
  await confirm.click();
  await asking.waitFor();
  let refuseNow;
  server.answer = new Promise((resolve) => (refuseNow = resolve));
  await confirm.click();
  await now.getByText("Resuming…").first().waitFor();
  await page.evaluate(() => {
    location.hash = "#agents";
  });
  await dialog.waitFor({ state: "detached" });
  refuseNow("Ducky did not resume it.");
  await missed(page).getByText("Ducky did not resume it.").waitFor();
  assert.equal(await dialog.count(), 0);
  server.answer = undefined;

  // The details of a workflow whose task is not listed ask too, and come back.
  await visit("open/Workflow%3A" + run, { ...runs(both), tasks: [] });
  await now.getByText("Workflow stopped").waitFor();
  await confirm.click();
  await asking.waitFor();
  await button("Cancel").click();
  await back();
  await now.getByText("Workflow stopped").waitFor();

  // While the starts are paused, a task says so before its next step, once.
  const cause =
    "It was restored from a copy, and cannot tell what it already started. Check your tasks first.";
  const plans = { paused: true, reason: cause, list: [] };
  const goes = (state) => {
    const { unsure: _, ...rest } = both;
    return runs({ ...rest, state: { kind: "waiting", ...state } });
  };
  const pausedLine = dialog.getByText(/planned starts are paused/i);
  await visit(task42, { ...known, plans, ...goes({ step: "code" }) });
  await pausedLine.waitFor();
  await now.getByText("Writing the code").waitFor();
  await views("paused-next", dialog, now);
  await visit(task42, goes({ step: "open", note: pausedNote }));
  await now.getByRole("link", { name: "Agents" }).waitFor();
  assert.equal(await pausedLine.count(), 1);
  await views("paused-held", dialog, now);
  // The next step is for the owner, or nothing is paused.
  for (const state of [
    goes({ step: "open", you: true, note: "Choose Open PR." }),
    { ...goes({ step: "code" }), plans: { paused: false, list: [] } },
  ]) {
    await visit(task42, state);
    await (await openLine("Steps")).locator("ol > li").first().waitFor();
    assert.equal(await pausedLine.count(), 0);
  }

  // The link leads to the switch, which says why Ducky paused the starts itself.
  await visit(task42, { plans, ...goes({ step: "code" }) });
  await now.getByRole("link", { name: "Agents" }).click();
  await dialog.waitFor({ state: "detached" });
  const why = map.getByText("Ducky paused the planned starts itself.");
  await why.getByText(cause).waitFor();
  const toggleStarts = map.getByRole("switch", {
    name: /^Start planned agents/,
  });
  await views("paused-by-ducky", map, toggleStarts);
  server.accept = () => {
    server.plans = { paused: false, list: [] };
  };
  await sends(page, "/api/page/change-plan", () => toggleStarts.click());
  await why.waitFor({ state: "detached" });
  assert(await toggleStarts.isChecked());
  assert.deepEqual(server.posts, [
    ["/api/page/change-plan", { type: "pause", paused: false }],
  ]);
});
