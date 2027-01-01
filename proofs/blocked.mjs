import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A blocked task keeps the same buttons and says what it waits for.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { board, card, working, inspectCard, now, newAgent, openLine } = demo;
  const { taskChoice, pickBot, readPrompt } = demo;
  const start = button("Start Implementer");
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await map.getByRole("button", { name: "Show all", exact: true }).click();
  await card("Let people edit shortcuts")
    .getByText("Blocked by 1 task")
    .waitFor();
  await card("Add a shortcut for new tabs").getByText("Ready").waitFor();
  await inspectCard("Let people edit shortcuts");
  await now.getByText("Blocked by 1 task", { exact: true }).waitFor();
  await shot("blocked-panel-dark");
  await newAgent.click();
  await dialog
    .locator(".blocked-by")
    .getByText("Add a shortcut for new tabs")
    .waitFor();
  await pickBot("Implementer");
  await start.click({ trial: true });
  assert.doesNotMatch(await readPrompt(), /block/i);
  await shot("blocked-launch-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("blocked-launch-mobile");
  await wide();
  await button("Cancel").click();
  const linked = await openLine("Linked tasks");
  await linked
    .locator(".relation")
    .filter({ hasText: "Add a shortcut for new tabs" })
    .click();
  assert.match(page.url(), /tasks\/2000$/);
  const others = await openLine("Linked tasks");
  await others.getByText("Waiting for this task").waitFor();
  await page.keyboard.press("Escape");
  await inspectCard("Add a shortcut for new tabs");
  // This task already has a planned agent.
  await dialog.getByText("Start another agent").click();
  // The form is about this task, so it has no field to choose one.
  await dialog.getByText("Browser · Asana 2000", { exact: true }).waitFor();
  await dialog
    .getByRole("heading", { name: "Add a shortcut for new tabs" })
    .waitFor();
  assert.equal(await taskChoice.count(), 0);
  await pickBot("Implementer");
  await start.click();
  await start.waitFor({ state: "detached" });
  const agents = await openLine("Agents");
  await agents.getByText("Add a shortcut for new… · Implementer").waitFor();
  assert.match(page.url(), /tasks\/2000$/);
  await page.keyboard.press("Escape");
  await working.getByText("Add a shortcut for new… · Implementer").waitFor();
  // It has left the open tasks, and still blocks the other one.
  assert.equal(
    await card("Add a shortcut for new tabs").getByText("Ready").count(),
    0,
  );
  await board.getByText("Blocked by 1 task", { exact: true }).waitFor();
});
