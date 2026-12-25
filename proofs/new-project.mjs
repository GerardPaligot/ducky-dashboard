import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A new project follows a project of Asana or the issues of a repository.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, board, feedback, newProject } = demo;
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByText("Autofill", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog.getByLabel("Workspace", { exact: true }).selectOption("ws-1");
  await shot("project-import");
  await button("Import project").click();
  await map.getByText("Smooth tab gestures").first().waitFor();
  await tabs.getByText("Attention").click();
  await board.getByText("Smooth tab gestures").waitFor();
  await board.getByText("#8430").waitFor();
  await feedback("Improve autofill on multi-step forms", "8430");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  assert.doesNotMatch(await board.innerText(), /Review tab restoration|#8431/);
  await button("Projects").click();
  await newProject("Asana");
  await dialog.getByText("Performance", { exact: true }).click();
  await dialog.getByLabel("Workspace name").fill("Startup research");
  await button("Create project").click();
  await map.getByText("Startup research", { exact: true }).waitFor();
  await map.getByText("Investigate slow startup on Android 14").waitFor();
  assert.equal(await map.getByText("Profile cold starts").count(), 0);

  await page.reload();
  await button("Projects").click();
  await newProject("GitHub Issues");
  await dialog.getByText(/Issues of example\/android/).waitFor();
  assert.equal(await dialog.getByRole("searchbox").count(), 0);
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "android",
  );
  await shot("new-project-github-dark");
  await dialog.getByLabel("Asana", { exact: true }).check();
  assert.equal(await dialog.getByLabel("Workspace name").count(), 0);
  await dialog.getByLabel("Project", { exact: true }).selectOption("notes");
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await dialog.getByText(/already linked/).waitFor();
  assert(await button("Create project").isDisabled());
  await narrow();
  assert(await fits(dialog));
  await shot("new-project-github-mobile");
  await wide();
  await dialog.getByLabel("Project", { exact: true }).selectOption("mobile");
  await button("Create project").click();
  await map.getByText("No tasks to display.").waitFor();
});
