import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { viewsOf } from "./lib/views.mjs";
import { seePrompts } from "./lib/bots.mjs";

const recipe = "projects/recipes/tasks/example%2Frecipes%2331";

// Who continues a task, and what each of them reads.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, mate, pickBot, map } = demo;
  const { newAgent, openLine, openMore } = demo;
  const views = viewsOf(demo);
  const open = async (task) => {
    await page.goto(base + "/?demo#" + task);
    await openMore();
    await newAgent.click();
  };
  const reviewers = dialog.getByRole("group", {
    name: "Reviewers for this task",
  });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const team = dialog.getByRole("switch", { name: "Then the team continues" });
  const known = dialog.getByRole("textbox", { name: /should know\?/ });

  await open(recipe);
  await pickBot("Cook");
  await demo.withoutDesign();
  // A reviewer that is left out stays there, and another click brings it back.
  const taster = reviewers.getByRole("checkbox", { name: "Taster" });
  const stopwatch = reviewers.getByRole("checkbox", { name: "Stopwatch" });
  await taster.click();
  assert.equal(await taster.isChecked(), false);
  await steps.getByText("fixes the findings").waitFor();
  await views("one-left-out");
  await stopwatch.click();
  await steps.getByText("fixes the findings").waitFor({ state: "detached" });
  await dialog.getByText("Nobody reviews.").waitFor();
  await views("all-left-out");
  await taster.click();
  await stopwatch.click();
  await steps.getByText("fixes the findings").waitFor();

  // Without the workflow, the dialog says what is left to do.
  await team.click();
  await dialog.getByText("Nobody continues.").waitFor();
  assert.equal(await steps.count(), 0);
  await views("alone");
  await team.click();

  // The prompts take the place of the form, which keeps everything.
  await known.fill("Use whole numbers.");
  await taster.click();
  await seePrompts(dialog);
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Start",
    "Open PR",
    "Review · Stopwatch",
    "Fix findings",
    "Fix conflicts",
  ]);
  const shown = dialog.getByRole("tabpanel").locator("pre");
  assert.match(await shown.innerText(), /Use whole numbers\./);
  const at = (name) =>
    dialog.locator('[role="tab"]:focus').getByText(name, { exact: true });
  await at("Start").waitFor();
  await page.keyboard.press("ArrowRight");
  await at("Open PR").waitFor();
  await page.keyboard.press("ArrowRight");
  await shown.getByText("Look only at what makes a page slow.").waitFor();
  assert((await shown.locator("mark").count()) > 0);
  await views("prompts");
  await button("Back").click();
  assert.equal(await known.inputValue(), "Use whole numbers.");
  assert.equal(await taster.isChecked(), false);
  assert(await mate("Cook").isChecked());

  // Two clicks start one agent.
  await button("Start Cook").dblclick();
  await openLine("Agents");
  // The row of the conversation with the Chief of Staff is no agent.
  const started = dialog.locator(".session:not(.task-talk *)");
  await started.first().waitFor();
  assert.equal(await started.count(), 1);
  // Its picture has the same color as its card had.
  const colors = (area) =>
    area
      .locator(".bot-picture")
      .evaluateAll((all) => all.map((el) => getComputedStyle(el).color));
  const [cook] = await colors(started.first());
  await page.keyboard.press("Escape");
  await open(recipe);
  assert.equal((await colors(dialog.locator(".cards")))[0], cook);
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // While planned starts are paused, the team waits.
  await button("Agents").click();
  await map.getByRole("switch", { name: /Start planned agents/ }).click();
  await open(recipe);
  await pickBot("Cook");
  await dialog.getByText("Planned starts are paused").waitFor();
  await views("paused");
  await button("Open Agents").click();
  await dialog.waitFor({ state: "detached" });
  await map.getByRole("switch", { name: /Start planned agents/ }).waitFor();
});
