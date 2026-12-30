import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A stack in merge order, and the way from one pull request to the next.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, addProject, pickBot, openLine } = demo;
  await button("Pull requests").click();
  // The songs have another one.
  const stack = map
    .getByRole("group")
    .filter({ hasText: "Stack ·" })
    .filter({ hasText: "#8422" });
  await stack
    .getByText("Stack · 4 pull requests · Merge from the top")
    .waitFor();
  assert.equal(await stack.count(), 1);
  const order = (await stack.locator(".pull").allInnerTexts()).map((text) =>
    text.match(/#\d+/g),
  );
  assert.deepEqual(order, [
    ["#8422"],
    ["#8423", "#8422"],
    ["#8424", "#8423"],
    ["#8425", "#8424"],
  ]);
  await stack.scrollIntoViewIfNeeded();
  await shot("stack-dark");
  await button("Light mode").click();
  await shot("stack-light");
  await button("Dark mode").click();
  await narrow();
  assert(await fits(map));
  await stack.scrollIntoViewIfNeeded();
  await shot("stack-mobile");
  await wide();
  await map.getByRole("searchbox").fill("#8424");
  await stack
    .getByText("Stack · 1 of 4 pull requests · Merge #8422 first")
    .waitFor();
  // A list with only a stack uses two lines too when the feed narrows it.
  await page.setViewportSize({ width: 1220, height: 1000 });
  const top = (part) =>
    stack.locator(part).evaluate((el) => el.getBoundingClientRect().top);
  assert((await top(".pull .status")) > (await top(".pull .checks")) + 10);
  await wide();
  await map.getByRole("searchbox").clear();

  await stack.locator(".pull").nth(1).click();
  const neighbour = (relation) =>
    dialog.locator(".neighbour").filter({ hasText: relation });
  await dialog.getByText("tabs/previews → tabs/model").waitFor();
  await neighbour("Next in the stack").getByText("#8424").waitFor();
  await neighbour("Builds on").click();
  await dialog
    .getByRole("heading", { name: "Move tabs to a shared model" })
    .waitFor();
  assert.equal(await neighbour("Builds on").count(), 0);
  await dialog.getByText("Has conflicts", { exact: true }).waitFor();
  await neighbour("Next in the stack").click();
  await dialog
    .getByRole("heading", { name: "Save a preview of each tab" })
    .waitFor();
  await shot("stack-panel-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("stack-panel-mobile");
  await page.keyboard.press("Escape");
  await wide();

  // From a project that has only one pull request of the stack.
  await button("Projects").click();
  await addProject("GitHub Issues");
  await button("Add").click();
  await tabs.getByText("Tasks").click();
  await map.getByText("No tasks to display.").waitFor();
  await button("Projects").click();
  await addProject("Asana");
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByText("Autofill", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog
    .getByLabel("Existing workspace", { exact: true })
    .selectOption("ws-1");
  await button("Add").click();
  await tabs.getByText("Code").click();
  assert.equal(await stack.count(), 0);
  await map.locator(".pull").filter({ hasText: "#8424" }).click();
  await neighbour("Builds on").click();
  await dialog
    .getByRole("heading", { name: "Save a preview of each tab" })
    .waitFor();
  // Its agent starts in the project it belongs to, not in the one on screen.
  await button("Review PR").click();
  await dialog
    .getByText("Browser · #8423 · Reviewer · Review the change", {
      exact: true,
    })
    .waitFor();
  await button("Start Reviewer").click({ trial: true });
  await button("Cancel").click();
  await neighbour("Next in the stack").click();
  await dialog.getByRole("heading", { name: "Show tabs in a grid" }).waitFor();
  // Its task is in another project too, so it opens here without a new address.
  const address = page.url();
  const linkedRow = (kind) =>
    dialog.locator(".row").filter({ hasText: new RegExp("^" + kind) });
  await neighbour("Builds on").click();
  await linkedRow("Task").click();
  await dialog
    .getByRole("heading", { name: "Add shortcuts to the downloads screen" })
    .waitFor();
  assert.equal(page.url(), address);
  const agents = await openLine("Agents");
  // The first one is the conversation with the Chief of Staff.
  await agents.locator(".session:not(.task-talk *) .row").first().click();
  await button("New agent").click();
  await pickBot("Implementer");
  await button("Start Implementer").click();
  await page.getByText("Demo · Agent launched").waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(page.url(), address);
});
