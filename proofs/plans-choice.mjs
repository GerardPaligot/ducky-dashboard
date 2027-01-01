import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf, useTheme, viewsOf } from "./lib/views.mjs";
import { plannedTools } from "./lib/planned.mjs";

// A planned agent asks the owner when somebody works on its task.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, attention, field, pickBot } = demo;
  const { adjust } = demo;
  const { overview, toast } = plannedTools(demo);

  // Somebody works on the task when its planned agent can start, so it asks. Nothing
  // starts before the choice.
  const rated = "Rate a recipe with stars";
  const there = "An agent already works on this task: “#57 · Swift”.";
  const choices = [
    "Wait until it is finished",
    "Start it anyway",
    "Cancel the plan",
  ];
  const shared = page.locator(".plan").filter({ hasText: rated });
  const planCard = dialog.locator(".plan-card");
  const cooks = dialog.locator(".session").filter({ hasText: "Cook" });
  const offers = async (area) =>
    assert.deepEqual(
      (await area.locator("button:not(.row)").allInnerTexts()).map((t) =>
        t.trim(),
      ),
      choices,
    );
  const views = viewsOf(demo);
  // Each choice begins with the demo as it was.
  async function openAsking() {
    await page.goto(
      base + "/?demo#projects/recipes/tasks/example%2Frecipes%2357",
    );
    await page.reload();
    await demo.now.getByText("Cook needs your choice").waitFor();
    await planCard.getByText(there).waitFor();
    await demo.openLine("Agents");
  }
  await openAsking();
  // The bots and the workflow of the plan are not a choice.
  await offers(planCard);
  await views("asks-task");
  await useTheme(page, "dark");
  await button("Close").click();

  // The overview of Ducky has the same three, and opens the task.
  await overview();
  await shared.getByText("Your choice", { exact: true }).waitFor();
  await shared.getByText(there).waitFor();
  await offers(shared);
  await areaViewsOf(demo)("asks-overview", shared);
  await shared.locator(".row").click();
  await dialog.getByRole("heading", { name: rated }).waitFor();
  await demo.now.getByText("Cook needs your choice").waitFor();
  await planCard.getByText(there).waitFor();
  await offers(planCard);
  for (const name of ["Change", "Start now", "Cancel plan"])
    assert.equal(
      await dialog.getByRole("button", { name, exact: true }).count(),
      0,
    );
  await useTheme(page, "dark");
  await button("Close").click();
  await attention("recipes");
  await page.locator(".board").getByText("Plan · Your choice").waitFor();

  // A second agent works beside the first one. The task stays open.
  await openAsking();
  await button("Start it anyway").click();
  await planCard.waitFor({ state: "detached" });
  await cooks.getByText("Working").waitFor();

  // Without the plan, nothing starts.
  await openAsking();
  await button("Cancel the plan").click();
  await toast.getByText("Plan removed").waitFor();
  await planCard.waitFor({ state: "detached" });
  assert.equal(await cooks.count(), 0);

  // It can also start by itself, once the other one is finished. The recipes have two
  // agents at work, so the limits would hold it back.
  await openAsking();
  const running = page.getByLabel("Agents at the same time");
  await page.goto(base + "/?demo#settings");
  await running.selectOption("none");
  await page.goto(base + "/?demo#projects/recipes/workflow");
  await running.selectOption("same");
  await toast.getByText("Limit saved").waitFor();
  await page.goto(
    base + "/?demo#projects/recipes/tasks/example%2Frecipes%2357",
  );
  await demo.openLine("Agents");
  await button("Wait until it is finished").click();
  await toast
    .getByText("It starts when nobody works on this task any more.")
    .waitFor();
  await planCard.getByText("Cook starts by itself").waitFor();
  await planCard.getByText("when nobody works on this task any more").waitFor();
  await planCard.getByText(there).waitFor();
  await planCard.getByRole("button", { name: "Change", exact: true }).waitFor();
  await later(toast, { state: "hidden", within: 8000 });
  await views("waits-task");
  await useTheme(page, "dark");
  assert.equal(await cooks.count(), 0);
  await dialog.locator(".session").filter({ hasText: "#57 · Swift" }).click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await page.goto(base + "/?demo#overview");
  await page.goto(
    base + "/?demo#projects/recipes/tasks/example%2Frecipes%2357",
  );
  await demo.openLine("Agents");
  await cooks.getByText("Working").waitFor();
  assert.equal(await planCard.count(), 0);

  // The form says who is there, unless the planned agent waits for that one.
  await openAsking();
  await demo.openMore();
  await button("Start another agent").click();
  const note = dialog.getByText(
    there +
      " Ducky asks you again when it is time to start, if this is still true.",
  );
  await pickBot("Cook");
  await adjust();
  assert.equal(await note.count(), 0);
  await dialog.getByLabel("Start later").check();
  await field("Start when").selectOption("task");
  await field("Task to wait for").selectOption("example/recipes#51");
  await note.waitFor();
  await views("asks-form");
  await useTheme(page, "dark");
  await field("Start when").selectOption("agent");
  await field("Agent to wait for").selectOption("demo-recipes-rate");
  await note.waitFor({ state: "detached" });
  await dialog.getByLabel("Start now").check();
  assert.equal(await note.count(), 0);
  // It still says that another one is planned.
  await dialog.getByText("Cook needs your choice.").waitFor();
});
