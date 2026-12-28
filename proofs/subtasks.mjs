import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A project that follows one task shows its subtasks.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, rows, readPrompt, adjust, addProject, pickBot } = demo;
  await button("Projects").click();
  await addProject("Asana");
  await dialog
    .getByRole("searchbox")
    .fill("https://app.asana.com/1/99/project/200/task/9001");
  await dialog.getByText("Parent task", { exact: true }).waitFor();
  await shot("parent-search");
  await dialog.getByText("9001", { exact: true }).click();
  await button("Change workspace").click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog
    .getByLabel("Existing workspace", { exact: true })
    .selectOption("ws-3");
  await button("Add").click();
  await tabs.getByText("Subtasks").click();
  await map.getByText("Migrate privacy settings to Compose").waitFor();
  await rows
    .filter({ hasText: "Migrate privacy" })
    .getByText("Not pushed")
    .waitFor();
  // An agent without a bot has its title, on its own task only.
  assert.equal(await rows.getByText("Port privacy controls").count(), 1);
  await map.getByText("#8428", { exact: true }).waitFor();
  assert.equal(await map.getByText("Add a shortcut for new tabs").count(), 0);
  const child = "Review system theme colors";
  const grandchild = "Verify text contrast";
  const fold = map.getByRole("button", { name: /Subtasks of Migrate privacy/ });
  await map.getByText(grandchild, { exact: true }).waitFor();
  await fold.click();
  assert.equal(await map.getByText(grandchild).count(), 0);
  await map.getByRole("button", { name: /^Open 3/ }).click();
  await map.getByText(grandchild, { exact: true }).waitFor();
  assert.equal(await map.getByText(child, { exact: true }).count(), 0);
  await map.getByRole("button", { name: /^Completed 1/ }).click();
  await map.getByText(child, { exact: true }).click();
  // It is completed, so a new agent is under More.
  await demo.openMore();
  await demo.newAgent.click();
  await pickBot("Implementer");
  assert.doesNotMatch(await readPrompt(), /Parent task|Child tasks/);
  await adjust();
  const related = dialog.getByRole("checkbox", {
    name: "Include parent and subtask IDs when available",
  });
  await related.check();
  assert.match(await readPrompt(), /Parent task 1003[\s\S]*Child tasks 9011/);
  await related.uncheck();
  assert.doesNotMatch(await readPrompt(), /Parent task|Child tasks/);
  await button("Cancel").click();
  await (await demo.openLine("Linked tasks")).getByText(grandchild).click();
  await dialog.getByRole("heading", { name: grandchild }).waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("button", { name: /^All 4/ }).click();
  await fold.click();
  await map.getByText(grandchild, { exact: true }).waitFor();
  await narrow();
  assert(await fits(map));
  await wide();
  await shot("parent-dark");
  await button("Light mode").click();
  await shot("parent-light");
  await button("Projects").click();
  await addProject("Asana");
  await dialog.getByRole("searchbox").fill("9002");
  await dialog.getByText("9002", { exact: true }).click();
  await button("Add").click();
  await tabs.getByText("Subtasks").click();
  await map.getByText("No subtasks to display.").waitFor();
});
