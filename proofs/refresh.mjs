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
  const asked = page.waitForRequest("**/api/page/overview?now=1");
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
  await page.route("**/api/page/task?*task=123", (route) =>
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

// A click that got no answer in time says so, on Overview and on a project.
await prove(async ({ page, base, button, shot }) => {
  const { synthetic, scoped, projectId } = await answerProject(page);
  const late = (name) => ({ age: 0, running: false, unanswered: [name] });
  synthetic.refresh = late("GitHub");
  await page.goto(base);
  const said = (name) =>
    page.getByText(`No answer in time from ${name}. Ducky shows what it had.`);
  await said("GitHub").waitFor();
  synthetic.refresh = { age: 0, running: false };
  const asked = page.waitForRequest("**/api/page/overview?now=1");
  await button("Refresh").click();
  await asked;
  await said("GitHub").waitFor({ state: "detached" });
  // The project that is open is read too.
  scoped.refresh = late("Asana");
  await page.goto(base + "/#projects/" + projectId + "/tasks");
  const project = page.waitForRequest(
    `**/api/page/project?id=${projectId}&now=1`,
  );
  await button("Refresh").click();
  await project;
  await said("Asana").waitFor();
  await shot("unanswered");
});

// A list of pull requests says that it is read, then which project failed, and Refresh
// asks Ducky to read again.
await prove(async ({ page, base, button, shot }) => {
  await answerProject(page);
  const held = Promise.withResolvers();
  await page.route("**/api/page/pulls?*", async (route) => {
    await held.promise;
    await route.fulfill({ status: 500, json: { error: "No answer." } });
  });
  await page.goto(base + "/#pull-requests");
  await page.getByText("Reading pull requests…").waitFor();
  assert.equal(await page.getByText("No pull requests here.").count(), 0);
  held.resolve();
  const failed = page.getByRole("alert").filter({ hasText: "Example project" });
  await failed.waitFor();
  await failed.getByRole("button", { name: "Retry" }).waitFor();
  assert.equal(await page.getByText("No pull requests here.").count(), 0);
  await shot("failed-list");
  const asked = page.waitForRequest("**/api/page/pulls?*now=1");
  await button("Refresh").click();
  await asked;
});

// An old list is asked again without a click. Once the owner left the lists, what only
// they had is not counted any more.
await prove(async ({ page, base, button }) => {
  await answerProject(page);
  const pr = {
    ...{ number: 41, title: "Sample review", branch: "sample" },
    url: "https://github.com/example/android/pull/41",
    ...{ updatedAt: new Date().toISOString(), draft: false },
    ...{ review: "requested", reviewRequestedFromMe: true, mine: false },
  };
  let asked = 0;
  await page.route("**/api/page/pulls?*", (route) => {
    const old = !asked++;
    const readAt = new Date(Date.now() - (old ? 3_600_000 : 0)).toISOString();
    return route.fulfill({ json: { prs: old ? [] : [pr], readAt } });
  });
  await page.goto(base + "/#pull-requests");
  await page.getByText("Sample review").waitFor({ timeout: 10_000 });
  assert.equal(asked, 2);
  const reviews = page.getByRole("button", { name: /^Reviews/ }).first();
  assert.match(await reviews.innerText(), /1/);
  await button("Overview").click();
  await page.getByText("Sample review").waitFor({ state: "detached" });
  assert.doesNotMatch(await reviews.innerText(), /1/);
});
