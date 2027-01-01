import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { plannedTools } from "./lib/planned.mjs";

// A plan leaves the owner where they were.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, wide, field, pickBot } = demo;
  const { adjust, tabs } = demo;
  const { agentRow, overview, toast, waiting } = plannedTools(demo);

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
    await tabs.getByRole("button", { name: /^Team/ }).click();
    const agent = agentRow("Restore focus on reopen");
    await agent.scrollIntoViewIfNeeded();
    await map.evaluate((main) => main.scrollBy(0, 40));
    const tab = await place();
    assert.match(tab.tab[0], /^Team/);
    assert(tab.scrolled > 0);
    await agent.click();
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
    await demo.openMore();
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
    // The line about the worktrees gets shorter once Ducky knows the last size, and the
    // page then scrolls with it.
    await map.getByText(/worktrees to remove · \d/).waitFor();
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
  await wide();
});
