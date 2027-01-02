import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { later } from "./lib/page.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

const at = new Date().toISOString();

// What the demo does not have: the sizes, and what the page asks the server.
await prove(async (proof) => {
  const { page, base, map, narrow, fits, shot, rows, dialog } = proof;
  const { area, named, board, enter, height, focused, hash } = partsOf(proof);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const asked = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/api/")) asked.push(pathname);
  });
  await page.route("**/api/results?*", (route) =>
    route.fulfill({
      json: {
        ...{ since: new Date().toISOString(), repository: "example/android" },
        ...{ steps: [], findings: [], pulls: [], works: [], checks: [] },
        ...{ causes: [], workCauses: [] },
      },
    }),
  );
  const reads = (what) => asked.filter((path) => what.test(path)).length;
  const [project] = synthetic.projects;
  project.uses = [
    { id: "paseo", role: "agents", readAt: at },
    { id: "asana", role: "tasks", readAt: at },
    { id: "github", role: "code", readAt: at },
  ];
  synthetic.errors = {};
  synthetic.agents = scoped.agents = [];
  const [pr] = scoped.prs;
  const broken = (count) =>
    Array.from({ length: count }, (_, i) => ({
      ...pr,
      ...{ number: 50 + i, taskIds: [], branch: "topic-" + i },
      ...{ baseRefName: "main", title: "Example change " + (i + 1) },
      url: "https://github.com/example/android/pull/" + (50 + i),
    }));
  const none = { tasks: [], unchecked: 0 };
  scoped.tasks = Array.from({ length: 100 }, (_, i) => ({
    ...{ id: String(1000 + i), title: "Example task " + (i + 1), url: "" },
    ...{ openSubtasks: 0, relations: { blockedBy: none, blocking: none } },
  }));
  const builder = bot("p1", "Builder");
  synthetic.bots = [builder];
  const step = (number, state, more) => ({
    ...{ key: "s" + number, taskId: String(999 + number), url: "" },
    ...{ title: "Example task " + number, botId: builder.id, after: [] },
    ...{ direction: "Keep it small.", reason: "It comes first.", changes: [] },
    ...{ state, launchId: crypto.randomUUID() },
    ...more,
  });
  const after = [{ step: "s4", until: "merged" }];
  const plan = {
    ...{ id: crypto.randomUUID(), projectId, version: "one", createdAt: at },
    state: { kind: "running", at },
    steps: [
      step(1, { kind: "done" }),
      step(2, { kind: "done" }),
      step(3, { kind: "left" }),
      step(4, { kind: "working" }),
      step(5, { kind: "review" }),
      step(6, { kind: "stopped", reason: "Choose an account." }),
      step(7, { kind: "waiting" }, { after }),
      step(8, { kind: "waiting" }, { after }),
    ],
  };
  const visit = async (tab = "") => {
    asked.length = 0;
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId + tab);
    await map.locator(".project-tabs").waitFor();
  };
  // Long enough for the page to ask again.
  const refreshed = { within: 60000 };
  const needs = area("Needs you");
  const card = area("Plan at work");

  // Three items, a plan of 8 steps and 100 tasks. The plan itself is one of the items.
  synthetic.roadmaps = [plan];
  scoped.prs = broken(2);
  for (const [size, width, most] of [
    ["computer", 1440, 1000],
    ["phone", 390, 1700],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await visit();
    await needs.getByText("Example change 2").waitFor();
    assert.equal(await needs.locator(".attention").count(), 3);
    assert.equal(await board.locator("code").innerText(), "3");
    // The steps say the same with colors and in words.
    const words = [
      "2 done",
      "2 at work",
      "1 needs you",
      "2 wait",
      "1 left out",
    ];
    for (const text of words)
      await card.getByText(text, { exact: true }).waitFor();
    const bar = card.getByRole("img");
    const said = await bar.getAttribute("aria-label");
    for (const text of words) assert(said.includes(text), said);
    assert.equal(await bar.locator(":scope > *").count(), 8);
    // What needs the owner is first, then the plan, then the tasks.
    const tops = [];
    for (const part of [needs, card, area("Ready to start")])
      tops.push((await part.boundingBox()).y);
    assert.deepEqual(
      tops,
      tops.toSorted((a, b) => a - b),
    );
    // The first ones that are not in the plan. Only a step that was left out can be there.
    const ready = await area("Ready to start").locator(".row").allInnerTexts();
    assert.deepEqual(
      ready.map((text) => Number(text.match(/^Example task (\d+)/)[1])),
      [3, 9, 10, 11, 12],
    );
    const pixels = await height();
    assert(pixels <= most, `${pixels} pixels on a ${size}`);
    console.log(`Overview on a ${size}: ${pixels} of ${most} pixels`);
    assert(await fits(map));
    await shot("overview-size-" + size);
    await page.waitForTimeout(300);
    assert.equal(reads(/costs|results|worktrees$/), 0, asked.join(" "));
  }

  // The colors of the parts are visible in both themes.
  for (const value of ["dark", "light"]) {
    await useTheme(page, value);
    for (const part of await card
      .getByRole("img")
      .locator(":scope > *")
      .all()) {
      const ratio = await contrast(part, { fill: true });
      assert(ratio >= 3, `${ratio.toFixed(2)} in ${value}`);
    }
    for (const text of await card.locator(".status").all())
      assert((await contrast(text)) >= 4.5, await text.innerText());
  }
  await useTheme(page, "dark");

  // Each tab reads its own data, and only when it opens.
  await visit();
  await needs.waitFor();
  await enter(named("Results"));
  for (const name of ["Costs", "How the work goes", "What the reviewers bring"])
    await area(name).waitFor();
  assert(reads(/costs\/project/) > 0);
  assert(reads(/results/) > 0);
  assert.equal(reads(/worktrees$/), 0);
  await enter(named("Code"));
  await map.getByRole("heading", { name: /^Worktrees/ }).waitFor();
  await page.waitForRequest(/worktrees$/).catch(() => {});
  assert(reads(/projects\/[^/]+\/worktrees$/) > 0);

  // The full plan, from its card. What needs the owner is open, the rest is one line.
  await narrow();
  await visit();
  await enter(card.getByRole("button", { name: "Open the plan" }));
  await focused(card);
  assert.equal(hash(), `#projects/${projectId}/tasks`);
  const lines = card.locator(".panel > ol > li");
  // Only the row that needs the owner has buttons.
  assert.deepEqual(
    await lines.evaluateAll((all) =>
      all.map((li) => li.querySelectorAll(".task-actions button").length),
    ),
    [0, 0, 2, 0, 0],
  );
  await card
    .getByRole("button", { name: "Try again: Example task 6" })
    .waitFor();
  const seventh = lines.nth(3);
  assert.equal(await seventh.getByText("Keep it small.").count(), 0);
  await seventh.getByText("After step 4 is merged", { exact: true }).waitFor();
  assert(await fits(map));
  await shot("plan-steps-phone");
  // A step that starts to need the owner gets its buttons, and loses them after.
  const fourth = lines.nth(0);
  const again = card.getByRole("button", { name: "Try again: Example task 4" });
  plan.steps[3].state = { kind: "stopped", reason: "The agent stopped." };
  await later(again, refreshed);
  await fourth.getByText("The agent stopped.", { exact: true }).waitFor();
  plan.steps[3].state = { kind: "working" };
  await later(fourth.getByText("At work", { exact: true }), refreshed);
  assert.equal(await again.count(), 0);
  // A waiting step says what holds it back now, which is not always a step.
  const note = "No account is under the limit.";
  const account = { orchestrator: "paseo", provider: "claude", account: "one" };
  const until = new Date(Date.now() + 3600000).toISOString();
  const queue = { since: at, account: { ...account, until } };
  plan.steps[6].state = { kind: "waiting", note, queue };
  await later(seventh.getByText(note), refreshed);
  assert.equal(await seventh.getByText(note).count(), 1);
  // Its task says when it goes on.
  await enter(seventh.locator(".task-title"));
  await dialog.getByText(/It goes on by itself after the reset/).waitFor();
  await dialog.getByRole("link", { name: "Change this limit" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // Without its task in the lists, the row says it itself.
  const [taken] = scoped.tasks.splice(
    scoped.tasks.findIndex((t) => t.id === plan.steps[6].taskId),
    1,
  );
  await later(
    seventh.getByText(/^It goes on by itself after the reset/),
    refreshed,
  );
  await seventh.getByText("Keep it small.").waitFor();
  await seventh.getByRole("link", { name: "Change this limit" }).waitFor();
  assert(await fits(map));
  await shot("plan-without-task-phone");
  scoped.tasks.push(taken);
  await later(seventh.locator("button.task-title"), refreshed);
  // The page under a dialog does not take the focus when it gets an answer.
  await enter(card.getByRole("button", { name: "Stop the plan" }));
  await dialog.waitFor();
  await dialog.locator(":focus").waitFor();
  await page.evaluate(() => document.activeElement.blur());
  plan.steps[6].state = { kind: "waiting", note: "It waits." };
  const under = page.locator("main .task-state").getByText("It waits.");
  await later(under, refreshed);
  assert.equal(await page.locator("main :focus").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // No task that is still in the plan is listed twice.
  const listed = map.getByRole("heading", { name: /^Not in a plan/ });
  assert.equal(await listed.locator("code").innerText(), "95");
  assert.equal(
    await rows.getByText("Example task 7", { exact: true }).count(),
    0,
  );
  await rows.getByText("Example task 9", { exact: true }).waitFor();

  // A plan that the owner stopped asks nothing, so no row has a button.
  plan.state = { kind: "stopped", at };
  await visit("/tasks");
  const ended = area("Stopped plan");
  await ended.getByText("Not started", { exact: true }).first().waitFor();
  assert.equal(await ended.locator(".panel > ol > li").count(), 5);
  assert.equal(await ended.locator(".task-actions").count(), 0);

  // More than five items, then all of them on the board.
  scoped.prs = broken(7);
  synthetic.roadmaps = [];
  await visit();
  await needs.getByText("Example change 5").waitFor();
  // A button low on the page goes with its tab. The line of tabs takes the focus.
  await page.setViewportSize({ width: 1440, height: 400 });
  await enter(
    area("Ready to start").getByRole("button", { name: "All tasks" }),
  );
  await focused(named("Tasks"));
  const barTop = async () =>
    (await map.locator(".project-tabs").boundingBox()).y;
  const mainTop = (await map.boundingBox()).y;
  assert((await barTop()) >= mainTop - 1, "The tabs are above the page.");
  await narrow();
  await visit();
  await needs.getByText("Example change 5").waitFor();
  assert.equal(await needs.locator(".attention").count(), 5);
  assert.equal(
    await needs.getByRole("heading").locator("code").innerText(),
    "7",
  );
  assert.equal(await board.locator("code").innerText(), "7");
  // Without a plan, there is no card and no other list.
  assert.equal(
    await map.getByRole("button", { name: "Open the plan" }).count(),
    0,
  );
  await enter(needs.getByRole("button", { name: "Show all" }));
  await map.locator(".board").getByText("Example change 7").waitFor();
  // The board is not in the line, so the line itself has it.
  await focused(map.locator(".project-tabs"));
  await enter(named("Tasks"));
  await map.getByRole("heading", { name: /^Tasks and subtasks/ }).waitFor();
  assert.equal(await listed.count(), 0);

  // Nothing needs the owner, so it is one short line.
  scoped.prs = [];
  const others = { prs: [], tasks: [] };
  const held = { projectId, agents: [], prs: [], tasks: [], others };
  synthetic.held = [held];
  await visit();
  await map.getByText("Nothing needs you.", { exact: true }).waitFor();
  assert.equal(await board.locator("code").innerText(), "0");
  assert((await needs.boundingBox()).height <= 40);
  await shot("nothing-phone");
  scoped.errors = { github: "GitHub did not answer." };
  await visit();
  await map
    .getByText("Nothing needs you in the sources that answer.")
    .waitFor();
  scoped.errors = {};
  // The overview knows of lists that Ducky could not read. The panel says the same.
  synthetic.held = [{ ...held, unread: true }];
  await visit();
  await map
    .getByText("Nothing needs you in the sources that answer.")
    .waitFor();
  synthetic.held = undefined;
  // A task that Ducky could not read can be ready too.
  const [first] = scoped.tasks;
  scoped.tasks[0] = { ...first, relations: undefined };
  await visit();
  await area("Ready to start").getByText("may be incomplete").waitFor();
  scoped.tasks[0] = first;
  // The button of the board has no count before the project answers, or without it.
  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  const path = "**/api/page/project?id=" + projectId;
  await page.route(path, async (route) => {
    await answered;
    return route.abort();
  });
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + projectId);
  await board.waitFor();
  assert.equal(await board.locator("code").count(), 0);
  answer();
  await later(map.getByText("Cannot load this project."), refreshed);
  assert.equal(await board.locator("code").count(), 0);
  await page.unroute(path);

  // A plan to approve is an item, and shows all of it at once.
  synthetic.roadmaps = [
    {
      ...plan,
      state: { kind: "proposed" },
      steps: plan.steps.map((s) => ({ ...s, state: { kind: "waiting" } })),
    },
  ];
  await visit();
  await enter(needs.getByRole("button", { name: /Plan to approve/ }));
  const asks = area("Plan to approve");
  await focused(asks);
  assert.equal(await asks.getByText("Keep it small.").count(), 8);
  await asks.getByText("Keep it small.").last().waitFor();
  for (const name of ["Approve", "Change", "Read the prompts", "Refuse"])
    await asks.getByRole("button", { name, exact: true }).waitFor();
  assert.equal(await dialog.count(), 0);
  assert(await fits(map));
  await shot("proposed-phone");
});
