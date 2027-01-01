import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { addressOf, computer, stageTools } from "./lib/stages.mjs";

// The keyboard, the dialogs, the links and the other ways to a task.
await proveDemo(async (demo) => {
  const { page, base, dialog, now, button, rows, openTask, map } = demo;
  const { focused, isInView, opened, reach, screen } = stageTools(demo);
  const { summary } = stageTools(demo);
  const { keyboard } = page;
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
  };
  const press = async (target) => {
    await reach(target);
    await keyboard.press("Enter");
  };
  const cancel = async () => {
    await press(button("Cancel"));
    await now.waitFor();
  };
  const areOpen = async (...names) =>
    assert.deepEqual(await opened().allTextContents(), names);
  await page.setViewportSize(computer);

  // The focus comes back to the button that opened a dialog, and what was open still is.
  await visit(addressOf(["plants", 89]));
  await now.waitFor();
  await press(summary("Steps"));
  await dialog.getByRole("region", { name: "Steps", exact: true }).waitFor();
  await focused(summary("Steps"));
  await press(now.getByText("More", { exact: true }));
  await press(button("New agent"));
  await button("Cancel").waitFor();
  await cancel();
  await focused(button("New agent"));
  await areOpen("Steps");
  const merge = button("Merge plants #99");
  await press(merge);
  await dialog.getByRole("heading", { name: "Merge plants #99" }).waitFor();
  await cancel();
  await focused(merge);
  await areOpen("Steps");
  assert(await button("New agent").isVisible());

  // The main button. The line stays, and the focus goes to the card.
  await visit(addressOf(["plants", 87]));
  await now.waitFor();
  await press(summary("Steps"));
  await press(button("Send to the author"));
  await now.getByText("Finishing the work", { exact: true }).waitFor();
  await focused(now);
  await areOpen("Steps");

  // A link opens its line, and only this one.
  for (const [at, line, name] of [
    [["plants", 104], "/decisions", "Decisions"],
    [["plants", 88], "/costs", "Cost and results"],
  ]) {
    await visit(addressOf(at, line).replace("/tasks/tasks/", "/tasks/"));
    await focused(summary(name));
    await areOpen(name);
    assert(await isInView(summary(name)), name);
  }
  await visit(addressOf(["plants", 88], "/unknown"));
  await now.waitFor();
  await areOpen();

  // Tab goes on after an open line, and after the last one.
  await visit(addressOf(["plants", 104]));
  await now.waitFor();
  for (const [name, next] of [
    ["Agents", summary("Cost and results")],
    ["History", button("Close")],
  ]) {
    await press(summary(name));
    const inside = dialog
      .getByRole("region", { name, exact: true })
      .locator("button:visible, a:visible, summary:visible");
    await inside.first().waitFor();
    await reach(inside.last());
    await keyboard.press("Tab");
    await focused(next);
  }

  // The same screen from the project, from the search and from what needs the owner.
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  const needs = page.getByRole("complementary", { name: "Needs you" });
  for (const [project, title, isListed] of [
    ["plants", "Compare the services for the weather", true],
    ["notes", "Search in every note"],
  ]) {
    await visit(`projects/${project}/tasks`);
    await rows.getByText(title, { exact: true }).click();
    const expected = await screen();
    await close();
    await openTask(title);
    assert.deepEqual(await screen(), expected, title + " from the search");
    await close();
    if (!isListed) continue;
    await needs.getByRole("button").filter({ hasText: title }).click();
    assert.deepEqual(await screen(), expected, title + " from Needs you");
    await close();
  }
  await map.waitFor();
});
