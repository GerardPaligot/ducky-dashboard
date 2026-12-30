import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { answerOverview, answerProject } from "./lib/server.mjs";

// The page says how old its data is, why a source was not read, and never shows that
// source as empty.
await prove(async ({ page, base, button, shot }) => {
  const synthetic = await answerOverview(page);
  synthetic.errors = {
    github:
      "The limit of GitHub is reached until 14:30. This data was read 5 minutes ago.",
  };
  synthetic.refresh = { age: 5 * 60_000 + 1000, running: true };
  await page.goto(base + "/#pull-requests");
  const age = page.getByText("This data is 5 minutes old.");
  await age.waitFor();
  await page.getByText("Source notices").click();
  await page.getByText("reached until 14:30").first().waitFor();
  await page
    .getByRole("button", { name: /^Pull requests/ })
    .first()
    .click();
  await page
    .getByText("Ducky could not read everything from GitHub.")
    .waitFor();
  await shot("old");
  // The button waits for a new refresh.
  synthetic.errors = {};
  synthetic.refresh = { age: 0, running: false };
  const asked = page.waitForRequest("**/api/snapshot?now");
  await button("Refresh").click();
  await asked;
  await page.getByText("No pull requests here.").waitFor();
  assert.equal(await age.count(), 0);
  assert.equal(await page.getByText("Source notices").count(), 0);
  await shot("new");
});

// What the details of a task read is newer than the list, which shows it too.
await prove(async ({ page, base, map, dialog, shot }) => {
  const { scoped, projectId } = await answerProject(page);
  const [, task] = scoped.tasks;
  task.readAt = 1000;
  const renamed = { ...task, title: "Renamed task", readAt: 2000 };
  await page.route("**/api/projects/*/tasks/123", (route) =>
    route.fulfill({ json: { task: renamed, prs: [] } }),
  );
  await page.goto(base + "/#projects/" + projectId + "/tasks");
  await map.getByText(task.title).first().click();
  await dialog.getByRole("heading", { name: renamed.title }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await map.getByText(renamed.title).first().waitFor();
  assert.equal(await map.getByText(task.title).count(), 0);
  await shot("closed");
});
