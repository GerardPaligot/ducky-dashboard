import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A planned agent, from its form to its start. Nothing leaves the browser.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { field, pickBot, adjust, addBot } = demo;
  const waiting = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Planned agents/ }) });
  const urgent = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Needs attention/ }) });
  const agentRow = (title) =>
    map.locator(".row.agent").filter({ hasText: title });
  const overview = () => button("Overview").click();
  async function openPlan(title) {
    await waiting.locator(".row").filter({ hasText: title }).click();
    await dialog.getByText("Approved prompt").waitFor();
  }
  await waiting
    .getByText("When the agent “Downloads shortcuts” finishes")
    .waitFor();
  await waiting.getByText("Waiting", { exact: true }).waitFor();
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
  const notes = dialog.getByLabel(/^Instructions/);
  // The project page has just opened, so its tasks arrive after the form.
  await field("Task")
    .locator("option:checked", { hasText: "Add a shortcut for new tabs" })
    .waitFor({ state: "attached" });
  assert.equal(await field("Task").inputValue(), "2000");
  await dialog.getByText("As planned").waitFor({ state: "attached" });
  await adjust();
  assert.equal(await field("Model").inputValue(), "demo-codex");
  assert.equal(await field("Reasoning").inputValue(), "high");
  assert.equal(await field("Start when").inputValue(), "agent");
  assert.equal(await field("Agent to wait for").inputValue(), "demo-4");
  await notes.fill("Use the new dialog.");
  await button("Save plan").click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await waiting.locator(".plan").count(), 1);
  await openPlan("Add a shortcut for new tabs");
  await dialog.getByText("Use the new dialog.").waitFor();
  await button("Close").click();

  // A new plan needs a condition, and offers what blocks the task first.
  await page.goto(base + "/?demo#projects/browser/tasks/2001");
  await dialog.getByRole("button", { name: "New agent", exact: true }).click();
  await pickBot("Implementer");
  await dialog.getByLabel("Start later").check();
  assert.equal(await field("Start when").inputValue(), "task");
  assert.equal(await field("Task to wait for").inputValue(), "2000");
  await field("Start when").selectOption("agent");
  assert(await button("Plan agent").isDisabled());
  const offered = await field("Agent to wait for").innerText();
  assert.match(offered, /Profile cold starts/);
  // It is at rest, so there is nothing to wait for.
  assert.doesNotMatch(offered, /Check password handoff/);
  await field("Start when").selectOption("pr");
  assert(await button("Plan agent").isDisabled());
  await field("Pull request to wait for").selectOption("8431");
  await button("Plan agent").click({ trial: true });
  await dialog.getByLabel("Start later").scrollIntoViewIfNeeded();
  await shot("form-dark");
  await narrow();
  assert(await fits(dialog));
  await dialog.getByLabel("Start later").scrollIntoViewIfNeeded();
  await shot("form-mobile");
  await wide();
  await button("Plan agent").click();
  await waiting.getByText("When #8431").waitFor();
  assert.equal(await waiting.locator(".plan").count(), 2);

  // A pause holds a plan whose condition is met. It starts after the pause.
  const toggle = page.getByRole("switch", { name: /Start planned agents/ });
  await button("Settings").click();
  await toggle.click();
  await page.getByText("Paused", { exact: true }).waitFor();
  await toggle.scrollIntoViewIfNeeded();
  await shot("settings-dark");
  await overview();
  await waiting.getByText("Planned starts are paused. Nothing").waitFor();
  await openPlan("Let people edit shortcuts");
  await button("Simulate: condition met").click();
  await waiting
    .getByText("Planned starts are paused.", { exact: true })
    .waitFor();
  assert.equal(await agentRow("Implement a task").count(), 0);
  await shot("paused-dark");
  await button("Settings").click();
  await toggle.click();
  await overview();
  await agentRow("Implement a task").getByText("Working").waitFor();
  assert.equal(await waiting.locator(".plan").count(), 1);

  // An agent that was stopped did not finish, so its plan needs the owner.
  await agentRow("Downloads shortcuts").click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await urgent.getByText("Plan · Not started").waitFor();
  await urgent.getByText("The agent it waited for was stopped.").waitFor();
  await shot("attention-dark");
  await narrow();
  assert(await fits(map));
  await shot("attention-mobile");
  await wide();
  await button("Attention").click();
  await page
    .locator(".board button")
    .filter({ hasText: "The agent it waited for was stopped." })
    .click();
  assert.equal(await button("Simulate: condition met").count(), 0);
  await shot("stopped-panel-dark");
  await button("Start now").click();
  await overview();
  assert.equal(await waiting.count(), 0);
  assert.equal(await agentRow("Implement a task").count(), 2);

  // Cancel removes a plan and starts nothing.
  await page.reload();
  await overview();
  await waiting
    .getByRole("button", { name: "Cancel plan", exact: true })
    .click();
  await waiting.waitFor({ state: "detached" });
  assert.equal(await agentRow("Implement a task").count(), 0);

  // A bot that can push starts only when the owner starts it.
  await page.goto(base + "/?demo#projects/browser/tasks/1000");
  await button("Address feedback").first().click();
  await addBot();
  await dialog.getByText("it cannot be planned").waitFor();
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
  assert.equal(await button("Plan agent").count(), 0);
});
