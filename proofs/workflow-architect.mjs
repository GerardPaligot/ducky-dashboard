import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf as viewsOf } from "./lib/views.mjs";
import { workflowTools } from "./lib/workflow-start.mjs";
import { seePrompts } from "./lib/bots.mjs";

// An Architect that reviews, a bot that leaves, and the switch that pauses all.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, tabs, shot, adjust } = demo;
  const { now, openLine } = demo;
  const views = viewsOf(demo);
  const { list, pick, planCook, planned, review } = workflowTools(demo);
  const { reviewers, start, tab, taster, wanted } = workflowTools(demo);

  // An Architect starts only with a design when other bots review the simplicity and the
  // documentation.
  await tab("recipes");
  await tabs.getByText("Team").click();
  for (const [kind, name] of [
    ["simplifier", "Trimmer"],
    ["documenter", "Scribe"],
  ]) {
    await button("New bot").click();
    await field("Kind").selectOption(kind);
    await dialog.getByLabel("Name").fill(name);
    await button("Create bot").click();
    await dialog.waitFor({ state: "detached" });
  }
  await tabs.getByText("Workflow").click();
  await review.open();
  const designOnly = review.area.getByText("Only for a task with a design.");
  await pick("Inspector");
  await pick("Trimmer");
  assert.equal(await designOnly.count(), 0);
  await pick("Scribe");
  await reviewers("Taster", "Stopwatch", "Inspector", "Trimmer", "Scribe");
  await designOnly.waitFor();
  await views("architecture", map, review.at);
  // Also as the first reviewer.
  await pick("Taster");
  await pick("Stopwatch");
  await review.area.getByText("With a design", { exact: true }).waitFor();
  await designOnly.waitFor();
  await views("architecture-first", map, review.at);
  await pick("Taster");
  await pick("Stopwatch");
  await start();
  const inspector = wanted.getByLabel("Inspector");
  const designing = dialog.getByRole("switch", { name: "Start with a design" });
  const leftOut = dialog.getByText(
    "Inspector is left out, because this task has no design.",
  );
  assert.equal(await inspector.isChecked(), false);
  assert(await taster.isChecked());
  await leftOut.waitFor();
  await views("architecture-left-out", dialog, wanted);
  await designing.check();
  assert(await inspector.isChecked());
  assert.equal(await leftOut.count(), 0);
  await dialog
    .getByText("Inspector reviews only if you approve the design.")
    .waitFor();
  await views("architecture-with-design", dialog, wanted);
  await seePrompts(dialog);
  await dialog
    .getByRole("tab", { name: "Review · Inspector", exact: true })
    .click();
  assert.deepEqual(
    [
      ...new Set(
        await dialog
          .getByRole("tabpanel", { name: "Review · Inspector" })
          .locator("mark")
          .allInnerTexts(),
      ),
    ].sort(),
    [
      "<branch on the code service>",
      "<commit of the pull request>",
      "<how to read the approved design>",
      "<new or shared>",
      "<number of the pull request>",
    ],
  );
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design, how to read the approved design, the number of the pull request, its commit, the findings, the command of Ducky, the key of this task, the key for the name of the branch, the name of the branch on the code service and whether the worktree of a reviewer is new or shared.",
    )
    .waitFor();
  await button("Back").click();
  // It follows the switch until the owner chooses for this task.
  await designing.uncheck();
  assert.equal(await inspector.isChecked(), false);
  await inspector.focus();
  await page.keyboard.press("Space");
  assert(await inspector.isChecked());
  assert.equal(await leftOut.count(), 0);
  await designing.check();
  assert(await inspector.isChecked());
  assert.equal(await dialog.getByText("only if you approve").count(), 0);
  await designing.uncheck();
  assert(await inspector.isChecked());
  // A plan keeps that choice.
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await planCook();
  await planned.click();
  await button("Change").click();
  await inspector.waitFor();
  assert(await inspector.isChecked());
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await page.goto(base + "/?demo#projects/recipes");
  await start();
  await inspector.click();
  await inspector.click();
  await designing.check();
  assert.equal(await inspector.isChecked(), false);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  // Without one of the two others for this task, it has more to review than the design.
  await start();
  await leftOut.waitFor();
  await wanted.getByLabel("Scribe").uncheck();
  await leftOut.waitFor({ state: "detached" });
  assert(await inspector.isChecked());
  await wanted.getByLabel("Scribe").check();
  await leftOut.waitFor();
  assert.equal(await inspector.isChecked(), false);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  // Alone, it reviews a task without a design too.
  await tabs.getByText("Workflow").click();
  await review.open();
  for (const name of ["Taster", "Stopwatch", "Trimmer", "Scribe"])
    await pick(name);
  await reviewers("Inspector");
  await start();
  assert(await inspector.isChecked());
  assert.equal(await leftOut.count(), 0);
  await dialog.getByText("fixes the findings").waitFor();
  await views("architecture-alone", dialog, wanted);
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // Deleting a bot says which trigger loses it. The tasks keep its name.
  await tab("recipes");
  await tabs.getByText("Team").click();
  await map
    .locator(".row.bot")
    .filter({ has: page.getByText("Taster", { exact: true }) })
    .click();
  await button("Delete").click();
  await dialog
    .getByText(/“Review” of the workflow keeps only its other/)
    .waitFor();
  await views("delete", dialog);
  await button("Delete bot").click();
  await tabs.getByText("Workflow").click();
  await review.open();
  await reviewers("Stopwatch");
  await tabs.getByText("Tasks").click();
  await map.getByText("Print a shopping list").first().click();
  await openLine("Steps");
  await list.getByText("Taster · Review the change", { exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // The switch of the planned agents pauses the workflows too.
  await button("Agents").click();
  await page
    .getByRole("switch", { name: /^Start planned agents/ })
    .scrollIntoViewIfNeeded();
  await map.getByText("It also pauses every workflow and every plan").waitFor();
  await shot("agents-dark");
  // A task says so before its next step, and links to the switch.
  const starts = page.getByRole("switch", { name: /^Start planned agents/ });
  await starts.click();
  await map.getByText("Paused", { exact: true }).waitFor();
  await page.evaluate(() => {
    location.hash = "#projects/recipes/tasks/example%2Frecipes%2332";
  });
  await now.getByText("so the next step does not start by itself").waitFor();
  await now.getByRole("link", { name: "Agents" }).click();
  await starts.waitFor();
  assert.equal(await starts.isChecked(), false);
});
