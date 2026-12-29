import assert from "node:assert/strict";
import { defaultFormat, withSteps } from "../shared/designs.ts";
import { proveDemo } from "./lib/demo.mjs";
import { teamOf } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The design as the first step of a workflow, in My team, a plan, the bot and the results.
// `designs.mjs` follows the design of one task.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, field } = demo;
  const areas = areaViewsOf(demo);
  const views = viewsOf(demo);
  const { answer, effect, openTab, question } = teamOf(demo);
  const { choice, line, toggle } = workflowIn(page);
  const design = line("Design");
  const approver = choice("Who approves the design?");

  // My team gives its Architect to the projects, and each one keeps who approves.
  await button("My team").click();
  await design.stateIs("Nobody");
  await design.open();
  await design.says("This needs an Architect, and My team has none.");
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Architect" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Planner");
  await button("Create bot").click();
  await answer("Update 2 projects").click();
  await dialog.waitFor({ state: "hidden" });
  await design.bot("Planner").click();
  await effect("Poems").getByText("Design: Nobody → Planner").waitFor();
  await answer("Update 1 project").click();
  await question.waitFor({ state: "hidden" });
  await design.says("In each project");
  assert.equal(await approver.group.count(), 0);
  await areas("my-team", map, design.at);
  await openTab("poems", "workflow");
  await design.stateIs("Planner");
  await design.open();
  await approver.group.waitFor();

  // Two tools cannot share a worktree, and the page says it before any task starts.
  await openTab("browser", "workflow");
  await design.open();
  await design.bot("Architect").click();
  await design.stateIs("Architect");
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
  await design.open();
  await design.says("Architect uses Orca and");
  await design.says("both need the same tool");
  // Nobody can give the approval to the Chief of Staff while the workflow is off.
  assert(await approver.value("Chief of Staff").isDisabled());
  await areas("two-tools", map, design.at);
  console.log("a workflow has an Architect, and says when it cannot work");

  // With one tool again, the plans of this project have a design too.
  await toggle.click();
  await design.stateIs("Cannot work");
  await approver.is("Chief of Staff");
  assert(await approver.value("Chief of Staff").isEnabled());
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
  // The Architect is the first of the two bots of a step.
  const drawn = plan.locator("li").filter({ has: page.getByText("Architect") });
  assert.equal(
    await drawn.first().locator(".teammate").getByText("Planned").count(),
    2,
  );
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
