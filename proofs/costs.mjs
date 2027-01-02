import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

const taskAt = (project, number) =>
  `projects/${project}/tasks/${encodeURIComponent(`example/${project}#${number}`)}`;

// The same with its costs open.
const costsAt = (project, number) => taskAt(project, number) + "/costs";

const parts = ({ page, map, dialog }) => ({
  cost: dialog.getByRole("region", { name: "Cost", exact: true }),
  costs: map.getByRole("region", { name: "Costs", exact: true }),
  // One of the numbers at the top of the tab Results.
  figure: (name) =>
    map
      .getByRole("region", { name: "How the work goes" })
      .locator("dl > div")
      .filter({ hasText: name }),
  waiting: map.getByLabel("Wait once an account has used"),
  hash: () => new URL(page.url()).hash,
  goTo: (address) =>
    page.evaluate((value) => {
      location.hash = value;
    }, address),
});

// The task, the project and the row of a merged task.
await proveDemo(async (demo) => {
  const { page, map, dialog, rows, narrow, wide, fits } = demo;
  const { cost, costs, figure, hash, goTo } = parts(demo);
  const views = areaViewsOf(demo);

  // Five agents. One has no known price, and one could not be read.
  await goTo(costsAt("plants", 87));
  const lines = cost.getByRole("list", { name: "Cost of each agent" });
  const line = (name) => lines.getByRole("listitem").filter({ hasText: name });
  await lines.waitFor();
  assert.equal(await lines.getByRole("listitem").count(), 5);
  const author = await line("Gardener").innerText();
  assert.match(author, /Write the code · Open the pull request/);
  assert.match(author, /Finish the work on a pull request/);
  assert.match(author, /claude-sonnet-5-6 · Started 2 other agents/);
  assert.match(author, /\$\d+\.\d\d\s+[\d.]+M tokens/);
  assert.match(author, /Largest context 372K · Compacted 2 times/);
  const unpriced = await line("Beetle").innerText();
  assert.match(unpriced, /[\d.]+M tokens\s+No known price/);
  assert.doesNotMatch(unpriced, /\$/);
  // It says which model, and how much of it, also under the total.
  const missing = "No price for demo-fast: 6,140,000 tokens";
  assert.ok(unpriced.includes(missing));
  assert.equal(await cost.getByText(missing, { exact: true }).count(), 2);
  // An old record that is gone, so nobody counted its compactions.
  assert.match(unpriced, /Largest context 140K · Compactions: Unknown/);
  const unread = await line("No bot").innerText();
  assert.match(unread, /Unknown/);
  assert.doesNotMatch(unread, /\$|tokens/);
  assert.match(unread, /Largest context: Unknown · Compactions: Unknown/);
  assert.equal(await line("Check finished work").count(), 2);
  assert.match(
    await line("Check finished work").first().innerText(),
    /Largest context 96K · Never compacted/,
  );
  await cost.getByText("This total is not complete").waitFor();
  await cost.getByText("A subscription does not bill it.").waitFor();
  await views("task", dialog, cost);

  // Antigravity has its cost as the others, and its compactions are unknown.
  await goTo(costsAt("plants", 92));
  await cost.getByText("No agent to count yet.").waitFor();
  await goTo("projects/browser/tasks/1004/costs");
  const other = line("gemini-4-neon");
  await other.waitFor();
  assert.match(await other.innerText(), /\$\d+\.\d\d\s+[\d.]+M tokens/);
  assert.match(
    await other.innerText(),
    /Largest context 118K · Compactions: Unknown/,
  );
  await views("task-antigravity", dialog, other);
  await goTo(costsAt("plants", 87));
  await line("Beetle").waitFor();

  // The four kinds of tokens open with the keyboard.
  const kinds = cost.getByText("See the four kinds of tokens");
  const table = cost.getByRole("table");
  assert.equal(await table.isVisible(), false);
  await kinds.focus();
  await page.keyboard.press("Enter");
  await table.waitFor();
  assert.deepEqual(await table.getByRole("columnheader").allInnerTexts(), [
    "Agent",
    "Input",
    "Output",
    "Cache read",
    "Cache written",
  ]);
  assert.equal(await table.getByRole("row").count(), 7);
  await views("task-tokens", dialog, table);

  // Nobody worked on these, and the second one has only a pull request.
  for (const [project, number] of [
    ["plants", 92],
    ["notes", 14],
  ]) {
    await goTo(costsAt(project, number));
    await dialog.getByText(`Task example/${project}#${number}`).waitFor();
    await cost.getByText("No agent to count yet.").waitFor();
    assert.doesNotMatch(await cost.innerText(), /\$/);
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // The project, for 7 and 30 days, with the keyboard.
  await goTo("projects/plants/results");
  const days = (count) =>
    map.getByRole("button", { name: `Last ${count} days`, exact: true });
  const average = figure("Cost for a merged task");
  const total = costs.locator("dl > div").filter({ hasText: "Total" });
  const top = costs.getByRole("list", { name: "Most expensive tasks" });
  const contexts = costs.getByRole("table", { name: "Context of each bot" });
  const contextOf = async (name) =>
    (
      await contexts.getByRole("row").filter({ hasText: name }).innerText()
    ).split(/\s*\t\s*/);
  const shares = (name) => costs.getByRole("list", { name, exact: true });
  await days(30).waitFor();
  assert.equal(await days(30).getAttribute("aria-pressed"), "true");
  await days(7).focus();
  await page.keyboard.press("Enter");
  assert.equal(await days(7).getAttribute("aria-pressed"), "true");
  await total.waitFor();
  assert.match(await average.innerText(), /task\s+\$[\d.]+$/);
  const week = await total.innerText();
  assert.match(week, /\$\d+\.\d\d/);
  await costs.getByText(missing, { exact: true }).waitFor();
  await costs.getByText("Conversations of the project").waitFor();
  assert.equal(await top.getByRole("listitem").count(), 5);
  await shares("By bot").getByText("Gardener").waitFor();
  assert.deepEqual(await contexts.getByRole("columnheader").allInnerTexts(), [
    "Bot",
    "Usual largest context",
    "Compactions for each agent",
  ]);
  const usual = await contextOf("Gardener");
  assert.match(usual[1], /^\d+K$/);
  assert.match(usual[2], /^\d+\.\d$/);
  await costs.getByText("The usual one is the median.").waitFor();
  await views("project", map, costs);
  await views("project-contexts", map, contexts);
  await days(30).focus();
  await page.keyboard.press("Enter");
  assert.equal(await days(30).getAttribute("aria-pressed"), "true");
  assert.notEqual(await total.innerText(), week);
  // Nobody could read what one of its merged tasks cost.
  assert.match(
    await average.innerText(),
    /task\s+\$[\d.]+\s+No comparison, because a cost is not complete\.$/,
  );
  // More agents without a compaction worked in these days.
  const month = await contextOf("Gardener");
  assert.equal(month[1], "140K");
  assert.equal(month[2], "<0.1");
  assert.deepEqual((await contextOf("No bot")).slice(1), [
    "Unknown",
    "Unknown",
  ]);
  // A bot that nobody could read has no amount, and never 0.
  const nobody = shares("By bot").getByRole("listitem").filter({
    hasText: "No bot",
  });
  assert.match(await nobody.innerText(), /^No bot\s+Unknown$/);
  // One that the page does not know has its ID, and each one opens its task.
  await top.getByText("example/plants#71", { exact: true }).waitFor();
  await views("project-30-days", map, costs);
  const known = top
    .getByRole("link")
    .filter({ hasText: "Keep the plants after a new install" });
  await known.focus();
  await page.keyboard.press("Enter");
  await dialog
    .getByRole("heading", { name: "Keep the plants after a new install" })
    .waitFor();
  assert.equal(
    hash(),
    "#" + costsAt("plants", 73).replace("/tasks/", "/results/tasks/"),
  );
  await cost.getByText("$", { exact: false }).first().waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // Only the row of a merged task has a cost, and the list of all the tasks has none.
  await goTo("projects/plants/tasks");
  const priced = rows.filter({ hasText: /Cost: / });
  const row = priced.filter({ hasText: "Show the next watering on the icon" });
  assert.match(await row.innerText(), /Cost: \$\d+\.\d\d · [\d.]+M tokens/);
  assert.equal(await priced.count(), await priced.locator("svg.done").count());
  assert.equal(
    await priced.filter({ hasText: "Remove a plant with its photos" }).count(),
    0,
  );
  await views("merged-row", map, row);
  // The agents of an old task are all unknown, so it has no amount, and its row no cost.
  const old = "Write a note about a plant";
  await rows.filter({ hasText: old }).waitFor();
  assert.equal(await priced.filter({ hasText: old }).count(), 0);
  await goTo(costsAt("plants", 75));
  await cost.locator(".cost-total").getByText("Unknown").waitFor();
  assert.equal(await lines.getByText("Unknown", { exact: true }).count(), 2);
  await cost
    .getByText("Ducky could not read what these agents used.")
    .waitFor();
  assert.doesNotMatch(await cost.innerText(), /\$|tokens/);
  await views("task-unknown", dialog, cost);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // The numbers of a bot say it too.
  await goTo("projects/plants/team");
  await map.locator(".row.bot").filter({ hasText: "Beetle" }).click();
  await dialog
    .getByRole("region", { name: "Last 30 days" })
    .getByText(missing, { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // A project without a merged task, and one without any agent.
  await goTo("projects/tablets/results");
  await costs.getByText("No agent worked in these days.").waitFor();
  await narrow();
  assert(await fits(map));
  await wide();
});

// The accounts, and what waits for one.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, pickBot, adjust, field, fits } = demo;
  const { withoutDesign } = demo;
  const { narrow, nav, wide, now, newAgent, openLine } = demo;
  const { waiting, hash, goTo } = parts(demo);
  const views = areaViewsOf(demo);

  await button("Settings").click();
  const account = (name) =>
    map.locator(".quota-account").filter({ hasText: name });
  const personal = account("Claude (Personal)");
  await personal.waitFor();
  assert.equal(await waiting.inputValue(), "90");
  assert.deepEqual(await waiting.locator("option").allInnerTexts(), [
    ...Array.from({ length: 11 }, (_, i) => 50 + i * 5 + "%"),
    "Never",
  ]);
  assert.match(
    await personal.innerText(),
    /Session\s+94%\s+Starts again (at|on) [\s\S]*Week\s+71%\s+Starts again on /,
  );
  const old = account("System default (work@example.com)");
  assert.match(await old.innerText(), /These numbers are from 3h ago\./);
  assert.match(await old.innerText(), /Session\s+No number\s+Started again /);
  // Two more have a bot and no number, and the others are not here.
  assert.equal(await map.locator(".quota-account").count(), 6);
  assert.equal(
    await map
      .locator(".quota-account")
      .filter({ hasText: /Unknown/ })
      .count(),
    2,
  );
  assert.equal(await account("personal@example.com").count(), 0);
  await views("settings", map, waiting);

  // The form shows the same for its account, and only warns.
  await goTo(taskAt("plants", 92));
  await newAgent.click();
  await pickBot("Gardener");
  await adjust();
  const use = dialog.locator(".account-use");
  await use.getByText("38%").waitFor();
  const warning = dialog
    .getByRole("status")
    .filter({ hasText: "planned work waits" });
  assert.equal(await warning.count(), 0);
  await field("Account").selectOption({ label: "Claude (Personal)" });
  await use.getByText("94%").waitFor();
  assert.match(
    await warning.innerText(),
    /^Claude \(Personal\) used 94% of its limit for the session, and planned work waits from 90%\. The agent can stop before its work is done\. The reset is (at|on) /,
  );
  await button("Start Gardener").and(page.locator("button:enabled")).waitFor();
  await views("form", dialog, use);
  await views("form-warning", dialog, warning);
  await dialog.getByLabel("Start later").check();
  await warning.getByText("it waits for the reset").waitFor();
  await button("Cancel").click();

  // With only one account, there is no field, and the numbers are there too.
  await goTo("projects/recipes/tasks/example%2Frecipes%2331");
  await newAgent.click();
  await pickBot("Cook");
  await withoutDesign();
  await adjust();
  assert.equal(await field("Account").count(), 0);
  await use.getByText("23%").waitFor();
  await views("form-one-account", dialog, use);
  await button("Cancel").click();

  // A step and a planned agent wait for the account, and link to the setting.
  const reason =
    "The Claude account in Paseo used 94% of its limit for the session.";
  const goesOn = /It goes on by itself after the reset, (at|on) \S/;
  const change = { name: "Change this limit" };
  await goTo(taskAt("plants", 93));
  await now.getByText(reason).waitFor();
  assert.match(await now.innerText(), goesOn);
  await now.getByRole("link", change).waitFor();
  const steps = await openLine("Steps");
  await steps.getByText("Waiting for the account", { exact: true }).waitFor();
  await views("step-waits", dialog, now);
  await goTo(taskAt("plants", 94));
  const card = dialog.getByRole("region", { name: "Planned agent" });
  await card.getByText(reason).waitFor();
  assert.match(await card.innerText(), goesOn);
  await views("plan-waits", dialog, card);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await nav.getByRole("button", { name: "Overview" }).click();
  const plan = map
    .locator(".session.plan")
    .filter({ hasText: "Keep a list of seeds" });
  await plan.getByText(reason).waitFor();
  assert.match(await plan.innerText(), goesOn);
  await views("overview-waits", map, plan);
  await narrow();
  assert(await fits(map));
  await wide();
  // The activity opens the start that has waited the longest.
  await map
    .locator(".row.away")
    .filter({ hasText: "Work waits for a subscription" })
    .click();
  await now.getByText(reason).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await plan.getByRole("link", change).focus();
  await page.keyboard.press("Enter");
  await waiting.waitFor();
  assert.equal(hash(), "#settings");

  // A higher limit lets both go on.
  await map.getByLabel("Agents at the same time").first().selectOption("none");
  await waiting.selectOption("95");
  await page.locator(".toast").getByText("Limit saved").first().waitFor();
  assert.equal(await waiting.inputValue(), "95");
  await goTo(taskAt("plants", 93));
  await openLine("Steps");
  await steps.getByText("Working", { exact: true }).waitFor();
  assert.equal(await dialog.getByText(reason).count(), 0);
  await goTo(taskAt("plants", 94));
  await dialog.getByRole("heading", { name: "Keep a list of seeds" }).waitFor();
  const agents = await openLine("Agents");
  await agents.getByText("#94 · Gardener", { exact: true }).waitFor();
  assert.equal(await card.count(), 0);
  await views("goes-on", dialog, dialog);
});

const of = (output, amount) => ({
  tokens: { input: 1000, output, cacheRead: 0, cacheWrite: 0 },
  amount,
});

// Outside the demo: what loads, what fails, and what the page sends.
await prove(async (demo) => {
  const { page, map, dialog, button, base, shot } = demo;
  const { pickBot, adjust, fits, narrow, wide, newAgent } = demo;
  const { openLine, openMore } = demo;
  const { cost, costs, figure, waiting, goTo } = parts(demo);
  const { projectId, synthetic } = await answerProject(page);
  const agentId = "sample1";
  // Each one is an answer, or a promise of one. Undefined fails.
  const answers = {};
  const posts = [];
  const answer = (path) =>
    page.route("**" + path + "*", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        posts.push(request.postDataJSON());
        return route.fulfill(
          answers.refusal
            ? { status: 409, json: { error: answers.refusal } }
            : { json: {} },
        );
      }
      const json = await answers[path];
      return route.fulfill(
        json ? { json } : { status: 500, json: { error: "It did not work." } },
      );
    });
  for (const path of [
    ...["/api/page/task-costs", "/api/page/project-costs"],
    ...[
      "/api/page/quotas",
      "/api/page/change-limit",
      "/api/page/results",
      "/api/page/computers",
    ],
  ])
    await answer(path);
  const wait = (path) => {
    const { promise, resolve } = Promise.withResolvers();
    answers[path] = promise;
    return resolve;
  };
  const refresh = () => button("Refresh").click();

  // The task: it loads, then fails, then answers.
  const fail = wait("/api/page/task-costs");
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await openLine("Cost and results");
  await cost.getByText("Reading the costs…").waitFor();
  fail();
  const alert = cost.getByRole("alert");
  await alert.getByRole("button", { name: "Retry" }).waitFor();
  assert.doesNotMatch(await cost.innerText(), /\$|Unknown/);
  await shot("live-failed");
  const known = {
    ...{ agentId, steps: ["auto"], models: ["claude-sonnet-5-6"], started: 0 },
    cost: of(2000, 1.5),
  };
  answers["/api/page/task-costs"] = { total: known.cost, agents: [known] };
  await alert.getByRole("button", { name: "Retry" }).click();
  await cost.getByText("$1.50").first().waitFor();
  assert.equal(await alert.count(), 0);

  // The old numbers stay during the next read, and when it fails.
  const again = wait("/api/page/task-costs");
  const asked = page.waitForRequest("**/api/page/task-costs*");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await refresh();
  await goTo(`projects/${projectId}/tasks/123`);
  await openLine("Cost and results");
  await asked;
  await cost.getByText("$1.50").first().waitFor();
  assert.equal(await cost.getByText("Reading the costs…").count(), 0);
  again();
  await alert.waitFor();
  await cost.getByText("$1.50").first().waitFor();

  // Nothing could be read: the page never says 0.
  const nothing = { tokens: of(0).tokens, partial: true };
  nothing.tokens.input = 0;
  answers["/api/page/task-costs"] = {
    total: nothing,
    agents: [{ ...known, models: [], cost: undefined }],
  };
  await alert.getByRole("button", { name: "Retry" }).click();
  await cost.locator(".cost-total").getByText("Unknown").waitFor();
  await cost.getByText("Ducky could not read its record.").waitFor();
  assert.doesNotMatch(await cost.innerText(), /\$|tokens/);
  await shot("live-unknown");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // The project, in the same way.
  answers["/api/page/results"] = {
    ...{ since: new Date().toISOString(), repository: "example/android" },
    ...{ steps: [], findings: [], pulls: [], works: [], checks: [] },
    ...{ causes: [], workCauses: [] },
  };
  await goTo(`projects/${projectId}/results`);
  await costs.getByRole("alert").waitFor();
  const average = figure("Cost for a merged task");
  const count = figure("Merged tasks");
  assert.match(await average.innerText(), /task\s+Unknown$/);
  assert.match(await count.innerText(), /tasks\s+Unknown$/);
  const period = (days, merged) => ({
    ...{ days, total: nothing, merged: { ...merged, partial: true } },
    ...{ tasks: [], bots: [] },
    designs: { with: { count: 0 }, without: merged },
  });
  answers["/api/page/project-costs"] = {
    // Nobody could read the only merged task of the last 30 days. For the last 7 days, one
    // of two has an amount.
    periods: [period(7, { count: 2, average: 3 }), period(30, { count: 1 })],
    merged: [],
  };
  await costs.getByRole("button", { name: "Retry" }).click();
  await costs
    .getByText("Ducky could not read what these agents used.")
    .waitFor();
  const total = costs.locator("dl > div").filter({ hasText: "Total" });
  assert.match(await total.innerText(), /Unknown/);
  assert.doesNotMatch(await costs.innerText(), /\$/);
  assert.match(await count.innerText(), /tasks\s+1\s/);
  assert.match(await average.innerText(), /task\s+Unknown\s+Not complete$/);
  await shot("live-project-unknown");
  await map.getByRole("button", { name: "Last 7 days" }).click();
  assert.match(await average.innerText(), /task\s+\$3\.00\s+Not complete$/);

  // The setting: a refusal keeps the old limit and says why.
  answers["/api/page/computers"] = { computers: [], joined: [], pairings: [] };
  await goTo("settings");
  await map.getByRole("button", { name: "Retry" }).waitFor();
  const unread = { accounts: [], errors: { paseo: "Paseo did not answer." } };
  answers["/api/page/quotas"] = unread;
  await map.getByRole("button", { name: "Retry" }).click();
  await waiting.waitFor();
  await map.getByText(unread.errors.paseo).waitFor();
  await shot("live-quotas-failed");
  // No account gave a number, so only the one of the bots is there.
  assert.match(await map.locator(".quota-account").innerText(), /Unknown$/);
  answers.refusal = "Check the limit, then save again.";
  await waiting.selectOption("80");
  await map.locator(".click-note").getByText(answers.refusal).waitFor();
  assert.equal(await waiting.inputValue(), "90");
  answers.refusal = undefined;
  synthetic.limits = { running: 3, account: "none", projects: [] };
  await waiting.selectOption("none");
  await page.locator(".toast").getByText("Limit saved").waitFor();
  assert.equal(await waiting.inputValue(), "none");
  assert.deepEqual(posts, [
    { type: "account", account: 80 },
    { type: "account", account: "none" },
  ]);
  synthetic.limits = undefined;

  // Only the limit of a month, which is over 100% and has no known reset.
  const ref = { orchestrator: "paseo", provider: "codex", account: "one" };
  const silent = "Paseo does not say when it starts again";
  const month = (days) => ({
    accounts: [
      {
        ...{ ...ref, at: new Date(Date.now() - days * 86_400_000) },
        windows: [{ kind: "month", used: 104.6 }],
      },
    ],
  });
  answers["/api/page/quotas"] = month(0);
  const id = crypto.randomUUID();
  const reason =
    "The Codex account in Paseo used 104% of its limit for the month.";
  synthetic.plans = {
    paused: false,
    list: [
      {
        ...{ id, title: "Sample plan", awaited: "Test session" },
        condition: { type: "agent", id: agentId },
        request: {
          ...{ requestId: id, projectId, taskId: "456", profile: "auto" },
          ...{ includeRelated: false, instructions: "", prompt: "Sample" },
          ...ref,
        },
        createdAt: new Date(),
        state: {
          ...{ kind: "waiting", note: reason },
          queue: { since: new Date(), account: ref },
        },
      },
    ],
  };
  await page.goto("about:blank");
  await page.goto(base + "/#settings");
  const account = map.locator(".quota-account");
  await account.getByText(silent).waitFor();
  assert.match(
    await account.innerText(),
    /^One\s+Codex · Paseo\s+Month\s+104%/,
  );
  await shot("live-month");
  await narrow();
  assert(await fits(map));
  await shot("live-month-phone");
  await wide();
  await goTo("overview");
  const plan = map.locator(".session.plan");
  await plan.getByText(reason).waitFor();
  assert.match(
    await plan.innerText(),
    new RegExp(silent + "\\. It goes on by itself once"),
  );
  await shot("live-month-plan");
  await goTo(`projects/${projectId}/tasks/123`);
  await openMore();
  await newAgent.click();
  await pickBot("Builder");
  await adjust();
  const warning = dialog.getByRole("status").filter({ hasText: "One used" });
  assert.match(
    await warning.innerText(),
    /104% of its limit for the month.*Paseo does not say when it starts again\.$/,
  );
  await dialog.locator(".account-use").getByText("104%").waitFor();
  await narrow();
  assert(await fits(dialog));
  await warning.scrollIntoViewIfNeeded();
  await shot("live-month-form-phone");
  await wide();
  assert.doesNotMatch(await page.locator("body").innerText(), /Invalid|NaN/);

  // After the longest time of a month, the number says nothing any more.
  answers["/api/page/quotas"] = month(32);
  await page.goto("about:blank");
  await page.goto(base + "/#settings");
  await account.getByText("No number").waitFor();
  assert.equal(await account.getByText(silent).count(), 0);

  // The form says that its tool did not answer, and nothing when only another one failed.
  const unknown = dialog.getByText("could not read what this account used");
  for (const [tool, count] of [
    ["paseo", 1],
    ["orca", 0],
  ]) {
    const [text] = Object.values(unread.errors);
    answers["/api/page/quotas"] = { accounts: [], errors: { [tool]: text } };
    await page.goto("about:blank");
    await page.goto(base + "/#settings");
    await map.getByText(text).waitFor();
    await goTo(`projects/${projectId}/tasks/123`);
    await openMore();
    await newAgent.click();
    await pickBot("Builder");
    await adjust();
    if (count) await unknown.waitFor();
    assert.equal(await unknown.count(), count);
    if (count) await shot("live-quotas-failed-form");
  }
});
