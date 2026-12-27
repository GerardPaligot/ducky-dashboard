import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";

// A planned agent, from its form to its start. Nothing leaves the browser.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { attention, field, mate, nav, pickBot, adjust, addBot, tabs } = demo;
  const waiting = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Planned agents/ }) });
  // Those of this proof. The recipes have others.
  const plans = waiting.locator(".plan").filter({ hasText: /shortcut/i });
  const urgent = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Needs attention/ }) })
    .locator(".row")
    .filter({ hasText: "Add a shortcut for new tabs" });
  const agentRow = (title) =>
    map.locator(".row.agent").filter({ hasText: title });
  const overview = () =>
    nav.getByRole("button", { name: "Overview", exact: true }).click();
  const summary = dialog.locator(".launch-details > summary");
  const toast = page.locator(".toast");
  async function openPlan(title) {
    await waiting.locator(".row").filter({ hasText: title }).click();
    await dialog.getByText("Approved prompt").waitFor();
  }
  await waiting
    .getByText("When the agent “Downloads shortcuts” finishes")
    .waitFor();
  await plans.getByText("Waiting", { exact: true }).waitFor();
  await waiting.scrollIntoViewIfNeeded();
  await shot("overview-dark");
  await button("Light mode").click();
  await shot("overview-light");
  await button("Dark mode").click();
  await narrow();
  await waiting.scrollIntoViewIfNeeded();
  assert(await fits(map));
  await shot("overview-mobile");
  await wide();

  // Its panel shows what was approved.
  await openPlan("Add a shortcut for new tabs");
  await dialog.getByText("Reuse the shortcut dialog").waitFor();
  for (const text of ["Codex", "demo-codex", "high", "Implementer"])
    await dialog.getByText(text, { exact: true }).waitFor();
  await shot("panel-dark");

  // The form starts from the plan and saves another one in its place.
  await button("Change").click();
  const notes = dialog.getByRole("textbox", {
    name: "Something Implementer should know? Optional",
  });
  // The form reads the project, so its tasks arrive after it.
  await dialog
    .getByText("Browser · Asana 2000 · Planned agent", { exact: true })
    .waitFor();
  await dialog
    .getByRole("heading", { name: "Add a shortcut for new tabs" })
    .waitFor();
  assert.equal(await field("Task").count(), 0);
  assert(await mate("Implementer").isChecked());
  await dialog
    .getByRole("radio", { name: /As planned$/, checked: true })
    .waitFor();
  await summary.getByText("Starts later").waitFor();
  await shot("change-dark");
  await adjust();
  assert.equal(await field("Model").inputValue(), "demo-codex");
  assert.equal(await field("Reasoning").inputValue(), "high");
  assert.equal(await field("Start when").inputValue(), "agent");
  assert.equal(await field("Agent to wait for").inputValue(), "demo-4");
  await notes.fill("Use the new dialog.");
  await button("Plan Implementer").click();
  await dialog.waitFor({ state: "detached" });
  await toast
    .getByText(
      "Plan changed. It starts when the agent “Downloads shortcuts” finishes.",
    )
    .waitFor();
  assert.equal(await plans.count(), 1);
  await openPlan("Add a shortcut for new tabs");
  await dialog.getByText("Use the new dialog.").waitFor();
  await button("Close").click();

  // A new plan needs a condition, and offers what blocks the task first.
  await page.goto(base + "/?demo#projects/browser/tasks/2001");
  await dialog.getByRole("button", { name: "New agent", exact: true }).click();
  await pickBot("Implementer");
  await adjust();
  await dialog.getByLabel("Start later").check();
  assert.equal(await field("Start when").inputValue(), "task");
  assert.equal(await field("Task to wait for").inputValue(), "2000");
  await field("Start when").selectOption("agent");
  assert(await button("Plan Implementer").isDisabled());
  await dialog.getByText("Choose what the start waits for.").waitFor();
  const offered = await field("Agent to wait for").innerText();
  assert.match(offered, /Profile cold starts/);
  // It is at rest, so there is nothing to wait for.
  assert.doesNotMatch(offered, /Check password handoff/);
  await field("Start when").selectOption("pr");
  assert(await button("Plan Implementer").isDisabled());
  await field("Pull request to wait for").selectOption("8431");
  await button("Plan Implementer").click({ trial: true });
  await dialog.getByLabel("Start later").scrollIntoViewIfNeeded();
  await shot("form-dark");
  await narrow();
  assert(await fits(dialog));
  await dialog.getByLabel("Start later").scrollIntoViewIfNeeded();
  await shot("form-mobile");
  await wide();
  await button("Plan Implementer").click();
  await toast
    .getByText("Agent planned. It starts when #8431 is merged.")
    .waitFor();
  // The details of the task come back, and only Ducky's overview has the plans.
  await dialog.getByText("Browser · Task 2001").waitFor();
  await button("Close").click();
  await overview();
  await waiting.getByText("When #8431").waitFor();
  assert.equal(await plans.count(), 2);

  // A pause holds a plan whose condition is met. It starts after the pause.
  const toggle = page.getByRole("switch", { name: /Start planned agents/ });
  await button("Agents").click();
  await toggle.click();
  await page.getByText("Paused", { exact: true }).waitFor();
  await toggle.scrollIntoViewIfNeeded();
  await shot("agents-dark");
  await overview();
  await waiting.getByText("Planned starts are paused. Nothing").waitFor();
  // The notice says it too, because the owner can plan from another page.
  await openPlan("Let people edit shortcuts");
  await button("Change").click();
  await button("Plan Implementer").click();
  await toast
    .getByText(
      "Plan changed. It starts when #8431 is merged. Planned starts are paused now.",
    )
    .waitFor();
  await dialog.waitFor({ state: "detached" });
  await openPlan("Let people edit shortcuts");
  await button("Simulate: condition met").click();
  await plans
    .getByText("Planned starts are paused on the Agents page.")
    .waitFor();
  assert.equal(await agentRow("Implement a task").count(), 0);
  await shot("paused-dark");
  await button("Open Agents").click();
  await toggle.click();
  await overview();
  await agentRow("Implement a task").getByText("Working").waitFor();
  assert.equal(await plans.count(), 1);

  // An agent that was stopped did not finish, so its plan needs the owner.
  await agentRow("Downloads shortcuts").click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await plans.getByText("Not started", { exact: true }).waitFor();
  await plans.getByText("The agent it waited for was stopped.").waitFor();
  // Its project says it too, and another one does not.
  await attention("notes");
  await page.locator(".board").getByText("Keep the index up to date").waitFor();
  assert.equal(await map.getByText("The agent it waited for").count(), 0);
  await attention("Browser");
  await tabs.getByText("Overview").click();
  await urgent.getByText("Plan · Not started").waitFor();
  await urgent.getByText("The agent it waited for was stopped.").waitFor();
  await shot("attention-dark");
  await narrow();
  assert(await fits(map));
  await shot("attention-mobile");
  await wide();
  await tabs.getByText("Attention").click();
  await page
    .locator(".board button")
    .filter({ hasText: "The agent it waited for was stopped." })
    .click();
  assert.equal(await button("Simulate: condition met").count(), 0);
  await shot("stopped-panel-dark");
  await button("Start now").click();
  await overview();
  assert.equal(await plans.count(), 0);
  assert.equal(await agentRow("Implement a task").count(), 2);

  // Cancel removes a plan and starts nothing.
  await page.reload();
  await overview();
  await plans.getByRole("button", { name: "Cancel plan", exact: true }).click();
  await plans.waitFor({ state: "detached" });
  assert.equal(await agentRow("Implement a task").count(), 0);

  // A bot that can push starts only when the owner starts it.
  await page.goto(base + "/?demo#projects/browser/tasks/1000");
  await button("Address feedback").first().click();
  await addBot();
  await adjust();
  await dialog.getByText("it cannot be planned").waitFor();
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /^Plan / }).count(), 0);
  await button("Start Feedback fixer").click({ trial: true });

  // A plan never moves the owner. The page stays as it was, and so does its address.
  // An open form hides that page from the roles, so this finds it by its tag.
  const behind = page.locator("main");
  const place = async () => ({
    hash: new URL(page.url()).hash,
    title: await page.locator("h1").innerText(),
    tab: await behind
      .locator(".project-tabs [aria-pressed=true]")
      .allInnerTexts(),
    scrolled: await behind.evaluate((main) => main.scrollTop),
  });
  const planned = (text) => toast.getByText(text).waitFor();
  async function plan(submit = "Plan Implementer") {
    await pickBot("Implementer");
    await adjust();
    await dialog.getByLabel("Start later").check();
    await field("Start when").selectOption("pr");
    await field("Pull request to wait for").selectOption("8431");
    await button(submit).click();
  }
  // They are low, so that each page scrolls.
  for (const [size, width] of [
    ["wide", 1500],
    ["narrow", 390],
  ]) {
    await page.setViewportSize({ width, height: 500 });

    // From a tab of a project, with another task than the one of the agent.
    await page.goto(base + "/?demo#projects/browser");
    await page.reload();
    await demo.tabs.getByRole("button", { name: /^Activity/ }).click();
    const latest = map.getByRole("button", { name: /Restore focus on reopen/ });
    await latest.last().scrollIntoViewIfNeeded();
    await map.evaluate((main) => main.scrollBy(0, 40));
    const tab = await place();
    assert.match(tab.tab[0], /^Activity/);
    assert(tab.scrolled > 0);
    await latest.last().click();
    await dialog
      .getByRole("button", { name: "New agent", exact: true })
      .click();
    await field("Task").selectOption("2001");
    await plan();
    await dialog.waitFor({ state: "detached" });
    await planned("Agent planned. It starts when #8431 is merged.");
    assert.deepEqual(await place(), tab);
    await shot("stays-project-" + size);
    // The next step expects the same words.
    await later(toast, { state: "hidden", within: 8000 });

    // From the details of a task.
    await page.goto(base + "/?demo#projects/browser/tasks/2001");
    // The step before already planned one for it.
    await button("Start another agent").click();
    await plan();
    await planned("Agent planned. It starts when #8431 is merged.");
    await dialog.getByText("Browser · Task 2001").waitFor();
    assert.equal(new URL(page.url()).hash, "#projects/browser/tasks/2001");
    await shot("stays-task-" + size);
    await page.reload();
    await dialog.getByText("Browser · Task 2001").waitFor();
    await button("Close").click();

    // A change comes back to the overview of Ducky, and so does its cancel.
    await overview();
    const changed = waiting
      .locator(".row")
      .filter({ hasText: "Add a shortcut for new tabs" });
    await changed.scrollIntoViewIfNeeded();
    const home = await place();
    assert.equal(home.title, "Overview");
    await changed.click();
    await button("Change").click();
    await button("Plan Implementer").click({ trial: true });
    assert.deepEqual(await place(), home);
    await button("Cancel").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await place(), home);
    await changed.click();
    await button("Change").click();
    await adjust();
    await field("Start when").selectOption("task");
    await field("Task to wait for").selectOption("2001");
    await button("Plan Implementer").click();
    await dialog.waitFor({ state: "detached" });
    await planned(
      "Plan changed. It starts when the task “Let people edit shortcuts” is completed.",
    );
    assert.deepEqual(await place(), home);
    await waiting
      .getByText("When the task “Let people edit shortcuts” is completed")
      .waitFor();
    await shot("stays-overview-" + size);
  }
});
