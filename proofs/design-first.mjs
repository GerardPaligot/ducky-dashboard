import assert from "node:assert/strict";
import { defaultFormat, withSteps } from "../shared/designs.ts";
import { proveDemo } from "./lib/demo.mjs";
import { teamOf } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

const begins = "A task starts";

// The design as the first step of a workflow, in My team, a plan, the bot and the results.
// `designs.mjs` follows the design of one task.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, field } = demo;
  const areas = areaViewsOf(demo);
  const views = viewsOf(demo);
  const { answer, effect, openTab, question } = teamOf(demo);
  const trigger = map.getByRole("listitem", { name: begins, exact: true });
  const menu = map.getByRole("combobox", {
    name: `Bot for “${begins}”`,
    exact: true,
  });
  const approver = map.getByRole("combobox", {
    name: "Who approves the design?",
  });

  // My team gives its Architect to the projects, and each one keeps who approves.
  await button("My team").click();
  await trigger.getByText("Empty. Each task starts with the code.").waitFor();
  assert.equal(await menu.locator("option").count(), 1);
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Architect" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Planner");
  await button("Create bot").click();
  await answer("Update 2 projects").click();
  await dialog.waitFor({ state: "hidden" });
  await menu.selectOption({ label: "Planner" });
  await effect("Poems").getByText(`${begins}: Nobody → Planner`).waitFor();
  await answer("Update 1 project").click();
  await question.waitFor({ state: "hidden" });
  await trigger.getByText("You choose who approves it in each").waitFor();
  assert.equal(await approver.count(), 0);
  await areas("my-team", map, trigger);
  await openTab("poems", "workflow");
  await trigger.locator(".slot").getByText("Planner").waitFor();
  await approver.waitFor();

  // Two tools cannot share a worktree, and the page says it before any task starts.
  await openTab("browser", "workflow");
  await menu.selectOption({ label: "Architect" });
  await trigger.locator(".slot").getByText("Architect").waitFor();
  await openTab("browser");
  await map.getByRole("button", { name: /^Architect/ }).click();
  await button("Change").click();
  await field("Orchestrator").selectOption("orca");

  // A format of the owner stays, and can get the steps for the builder.
  const format = dialog.getByRole("textbox", { name: "Format of the design" });
  const missing = dialog.getByText("This format has no steps for the bot");
  assert.equal(await format.inputValue(), defaultFormat);
  assert.equal(await missing.count(), 0);
  await format.fill("Write one page.");
  await missing.waitFor();
  await missing.scrollIntoViewIfNeeded();
  await views("format-without-steps");
  await button("Add the steps for the builder").click();
  assert.equal(await format.inputValue(), withSteps("Write one page."));
  assert.equal(await missing.count(), 0);
  await button("Save bot").click();
  await dialog.waitFor({ state: "hidden" });
  await openTab("browser", "workflow");
  await trigger.getByText("Architect uses Orca and").waitFor();
  await trigger.getByText("both need the same tool").waitFor();
  // Nobody can give the approval to the Chief of Staff while the workflow is off.
  assert(await approver.isDisabled());
  await areas("two-tools", map, trigger);
  console.log("a workflow has an Architect, and says when it cannot work");

  // With one tool again, the plans of this project have a design too.
  await map.getByRole("switch", { name: /^Use this workflow/ }).click();
  await trigger.getByText("Chief of Staff approves each design.").waitFor();
  assert(await approver.isEnabled());
  await openTab("browser");
  await map.getByRole("button", { name: /^Architect/ }).click();
  await button("Change").click();
  await field("Orchestrator").selectOption("paseo");
  await button("Save bot").click();
  await dialog.waitFor({ state: "hidden" });

  // A plan says who designs each step. The owner can change it before the approval.
  await openTab("browser", "tasks");
  await button("Change").click();
  const first = dialog.getByRole("group", { name: /^Step 1 ·/ });
  const designs = first.getByLabel("Architect designs it first");
  assert(await designs.isChecked());
  await designs.uncheck();
  const why = first.getByLabel("Why does it need no design?");
  assert(await button("Save changes").isDisabled());
  await why.fill("It changes one line.");
  await why.scrollIntoViewIfNeeded();
  await views("change-plan");
  await button("Save changes").click();
  await dialog.waitFor({ state: "hidden" });
  const plan = map.getByRole("region", { name: "Plan to approve" });
  await plan.getByText("Without a design").waitFor();
  await plan.getByText("It changes one line.").waitFor();
  await plan.getByText("first, then").first().waitFor();
  await areas("plan", map, plan.getByText("Without a design"));

  // Two averages, that say when it is too early to compare them.
  await openTab("recipes", "results");
  const costs = map.getByRole("region", { name: "With and without a design" });
  await costs.getByText("It is too early to compare").waitFor();
  await costs.getByText("Small tasks often have no design").waitFor();
  assert.match(
    (await costs.innerText()).replace(/\s+/g, " "),
    /With a design \$[\d.]+ 1 merged task .*Without a design \$[\d.]+ \d+ merged task/,
  );
  await areas("costs", map, costs);
  assert.equal(await page.getByRole("alert").count(), 0);
  console.log("a plan and the costs know which tasks have a design");
});
