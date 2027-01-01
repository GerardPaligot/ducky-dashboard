import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { plannedTools } from "./lib/planned.mjs";

// A planned agent, from its form to its start. Nothing leaves the browser.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { attention, field, mate, pickBot, adjust, tabs } = demo;
  const { agentRow, overview, toast, waiting } = plannedTools(demo);
  // Those of this proof. The recipes have others.
  const plans = waiting.locator(".plan").filter({ hasText: /shortcut/i });
  const urgent = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Needs you/ }) })
    .locator(".row")
    .filter({ hasText: "Add a shortcut for new tabs" });
  // What the two plans of this proof start.
  const ofPlans = /(Let people edit|Add a shortcut for new)… · Implementer/;
  const summary = dialog.locator(".launch-details > summary");
  async function openPlan(title) {
    await waiting.locator(".row").filter({ hasText: title }).click();
    await dialog.getByText("Approved prompt").waitFor();
  }
  await waiting
    .getByText("When the agent “Add shortcuts to the… · Implementer” finishes")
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
    .getByText(
      "Browser · Asana 2000 · Implementer · Write the code · Planned agent",
      { exact: true },
    )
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
      "Plan changed. It starts when the agent “Add shortcuts to the… · Implementer” finishes.",
    )
    .waitFor();
  assert.equal(await plans.count(), 1);
  await openPlan("Add a shortcut for new tabs");
  await dialog.getByText("Use the new dialog.").waitFor();
  await button("Close").click();

  // A new plan needs a condition, and offers what blocks the task first.
  await page.goto(base + "/?demo#projects/browser/tasks/2001");
  await button("Start").click();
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
  assert.equal(await agentRow(ofPlans).count(), 0);
  await shot("paused-dark");
  await button("Open Agents").click();
  await toggle.click();
  await overview();
  await agentRow("Let people edit… · Implementer")
    .getByText("Working")
    .waitFor();
  assert.equal(await plans.count(), 1);

  // An agent that was stopped did not finish, so its plan needs the owner.
  await agentRow("Add shortcuts to the… · Implementer").click();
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
  await map.getByRole("button", { name: /^Board/ }).click();
  await page
    .locator(".board button")
    .filter({ hasText: "The agent it waited for was stopped." })
    .click();
  assert.equal(await button("Simulate: condition met").count(), 0);
  await shot("stopped-panel-dark");
  // A plan that needs the owner opens its task, with the plan in the card.
  await dialog.getByRole("list", { name: "Path of the task" }).waitFor();
  await demo.now.getByText("The agent it waited for was stopped.").waitFor();
  await demo.now.getByRole("button", { name: "Start now" }).click();
  await demo.now.getByText("1 agent is working").waitFor();
  await button("Close").click();
  await overview();
  assert.equal(await plans.count(), 0);
  assert.equal(await agentRow(ofPlans).count(), 2);

  // Cancel removes a plan and starts nothing.
  await page.reload();
  await overview();
  await plans.getByRole("button", { name: "Cancel plan", exact: true }).click();
  await plans.waitFor({ state: "detached" });
  assert.equal(await agentRow(ofPlans).count(), 0);

  // A bot that can push starts only when the owner starts it.
  await page.goto(base + "/?demo#projects/browser/tasks/1000");
  await demo.openLine("Pull requests");
  await button("Address feedback").first().click();
  await mate("Implementer").check();
  await adjust();
  await dialog.getByText("it cannot be planned").waitFor();
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /^Plan / }).count(), 0);
  await button("Start Implementer").click({ trial: true });
});
