import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf as viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";
import { workflowTools } from "./lib/workflow-start.mjs";

// The project of the demo with a workflow, and one without.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, field, tabs, shot, adjust, narrow } = demo;
  const { another, wide, now, openLine } = demo;
  const views = viewsOf(demo);
  const { choice, line, onOff, toggle } = workflowIn(page);
  const { follow, pick, planCook, planned } = workflowTools(demo);
  const { review, reviewers, saved, start, steps } = workflowTools(demo);
  const { stopwatch, tab, taster, team, wanted, writes } = workflowTools(demo);
  const [design, pull] = ["Design", "Pull request"].map(line);
  const [findings, conflicts] = ["Findings", "Conflicts"].map(line);
  const approver = choice("Who approves the design?");

  // A new project starts nothing by itself.
  await tab("browser");
  await onOff("Off");
  assert.equal(await toggle.isChecked(), false);
  await pull.stateIs("You");
  await review.stateIs("Nobody");
  await review.open();
  await reviewers();
  await findings.stateIs("Nobody reviews");
  await conflicts.stateIs("Nobody");
  // Before the code, one Architect can write a design.
  await design.open();
  await design.chosen().getByText("Nobody").waitFor();
  assert.equal(await approver.group.count(), 0);
  // What starts nothing says why, and leads to what solves it.
  await findings.open();
  await findings.chosen().getByText("The bot that wrote the code").waitFor();
  await findings.says("No bot reviews, so this starts nothing.");
  await button("Choose a reviewer").focus();
  await page.keyboard.press("Enter");
  await review.summary.and(page.locator(":focus")).waitFor();
  await shot("off-dark");
  // Every kind that can post its findings can start there.
  assert.deepEqual((await review.offered()).sort(), [
    "Architect",
    "Designer",
    "Documenter",
    "Guardian",
    "Optimizer",
    "Reviewer",
    "Simplifier",
    "Tester",
  ]);
  // Reviews of different kinds start together. Six fit at first.
  for (const name of ["Optimizer", "Reviewer", "Tester", "Simplifier"])
    await pick(name);
  await reviewers("Reviewer", "Optimizer", "Simplifier", "Tester");
  assert.equal(await review.area.getByRole("alert").count(), 0);
  await views("review-kinds", map, review.at);

  // One without bots says how to make them.
  await tab("notes");
  await map.getByText("This project has no bots yet. A workflow").waitFor();
  await shot("no-bots-dark");
  await button("Create bots").click();
  await button("Create all three").waitFor();

  await tab("recipes");
  assert(await toggle.isChecked());
  await design.stateIs("Sage");
  await design.open();
  await approver.is("You, then the Chief of Staff");
  await approver.value("You").click();
  await approver.is("You");
  await views("design-by-you", map, design.at);
  await approver.value("Chief of Staff").click();
  await approver.is("Chief of Staff");
  await views("design", map, design.at);
  await review.stateIs("Taster");
  await review.open();
  await reviewers("Taster", "Stopwatch");
  await views("tab", map);

  // Only the bots that fit are there, and one takes the place of the other one.
  await findings.open();
  await findings.bot("Mender").click();
  await saved();
  await findings.stateIs("Mender");
  assert.equal(await findings.chosen().count(), 1);
  assert.equal(await review.bot("Cook").count(), 0);
  await conflicts.open();
  assert.deepEqual(await conflicts.offered(), [
    ...["The bot that wrote the code", "Cook", "Mender", "Untangler"],
    "Nobody",
  ]);
  await conflicts.chosen().getByText("Untangler").waitFor();
  await views("conflicts", map, conflicts.at);
  await pick("Quiet taster");
  await reviewers("Taster", "Stopwatch", "Quiet taster");
  await review.stateIs("3 bots");
  await findings.says("Quiet taster does not post comments on GitHub");
  await views("three-reviewers", map, review.at);

  // Each one is removed alone. With the keyboard, the focus stays on its button.
  await review.bot("Taster").focus();
  await page.keyboard.press("Enter");
  await saved();
  await reviewers("Stopwatch", "Quiet taster");
  await review.bot("Taster").and(page.locator(":focus")).waitFor();
  await review.bot("Stopwatch").focus();
  await page.keyboard.press("Space");
  await saved();
  await reviewers("Quiet taster");
  await findings.stateIs("Cannot work");
  await findings.says("so nothing arrives here");
  await views("no-comments", map, findings.at);
  await narrow();
  await pick("Taster");
  await pick("Stopwatch");
  await pick("Quiet taster");
  await reviewers("Taster", "Stopwatch");
  await wide();
  // It is still there when the owner returns.
  await tabs.getByText("Team").click();
  await tabs.getByText("Workflow").click();
  await findings.stateIs("Mender");

  // Opens one of the prompts, and checks what Ducky fills in later.
  const showPrompt = async (name, ...more) => {
    await button("See the full prompts").click();
    await dialog.getByRole("tab", { name, exact: true }).click();
    const prompt = dialog.getByRole("tabpanel", { name }).locator("pre");
    assert.deepEqual(
      [...new Set(await prompt.locator("mark").allTextContents())].sort(),
      [
        ...["<branch on the code service>", "<commit of the pull request>"],
        ...[...more, "<number of the pull request>"],
      ],
    );
    await dialog
      .getByText("Ducky adds only what is marked in the prompts")
      .waitFor();
    return prompt;
  };
  await toggle.click();
  await onOff("Off");
  await start();
  await button("Start Cook").click({ trial: true });
  assert.equal(await follow.count(), 0);
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  await toggle.click();
  await onOff("On");

  // It is on for a new task, with each step and its prompt.
  await start();
  assert(await follow.isChecked());
  assert.deepEqual(await team(), [
    "Cook opens the pull request",
    "Reviewers for this task Taster · Reviewer Stopwatch · Reviewer review",
    "Mender fixes the findings",
    "You merge",
  ]);
  await dialog.getByText("Untangler helps if there are conflicts.").waitFor();
  await dialog
    .getByText(
      "Reviews are posted as sample-owner, and everyone can read them.",
    )
    .waitFor();
  await views("form", dialog, steps);
  await button("See the full prompts").click();
  assert.deepEqual(await dialog.getByRole("tab").allTextContents(), [
    "Start",
    "Open PR",
    "Review · Taster",
    "Review · Stopwatch",
    "Fix findings",
    "Fix conflicts",
  ]);
  await button("Back").click();
  const conflictPrompt = await showPrompt("Fix conflicts");
  await dialog.getByText("at most 3 times").waitFor();
  await views("form-conflicts", dialog, conflictPrompt);
  await button("Back").click();
  // Nobody knows yet where a reviewer works, so its prompt says what to do in both cases.
  const kind = "<new or shared>";
  const reviewing = await showPrompt("Review · Taster", kind);
  const text = await reviewing.innerText();
  assert(text.includes(`This worktree is ${kind}.`));
  assert.match(text, /If it is shared, .* Do not change its branch/);
  assert.match(text, /If it is new, .* Check out the PR head detached/);
  await dialog
    .getByText("whether the worktree of a reviewer is new or shared.")
    .waitFor();
  await views("form-review", dialog, reviewing.getByText(kind));
  await button("Back").click();
  const second = await showPrompt("Review · Stopwatch", kind);
  await second.getByText("Look only at what makes a page slow.").waitFor();
  await button("Back").click();
  // Each reviewer can be left out for this task, also with the keyboard.
  assert(await taster.isChecked());
  assert(await stopwatch.isChecked());
  await taster.focus();
  await page.keyboard.press("Space");
  // It stays there, so that a click brings it back, but it has no prompt.
  assert.equal(await taster.isChecked(), false);
  assert(await stopwatch.isChecked());
  await button("See the full prompts").click();
  await dialog
    .getByRole("tab", { name: "Review · Stopwatch", exact: true })
    .waitFor();
  assert.equal(await dialog.getByRole("tab", { name: /^Review/ }).count(), 1);
  await button("Back").click();
  await views("form-one-reviewer", dialog, wanted);
  await stopwatch.uncheck();
  await dialog.getByText("Nobody reviews.").waitFor();
  // Without a review, there is nothing to fix.
  assert.deepEqual(await team(), [
    "Cook opens the pull request",
    "Reviewers for this task Taster · Reviewer Stopwatch · Reviewer review",
    "You merge",
  ]);
  assert.equal(await dialog.getByText("Reviews are posted as").count(), 0);
  await views("form-no-reviewer", dialog, wanted);
  await taster.check();
  await stopwatch.check();
  // The owner can turn it off for this task.
  await follow.uncheck();
  await dialog.getByText("Nobody continues.").waitFor();
  assert.equal(await steps.count(), 0);
  await shot("form-off-dark");
  await button("Start Cook").click();
  await openLine("Agents");
  await dialog.locator(".session", { hasText: "Cook" }).waitFor();
  const noSteps = dialog.getByRole("heading", { name: "Steps", exact: true });
  assert.equal(await noSteps.count(), 0);

  // With it, the task shows where its workflow is.
  await another();
  await writes();
  await steps.waitFor();
  await button("Start Cook").click();
  await now.getByText("Writing the code").waitFor();
  assert.match(
    await (await openLine("Steps")).innerText(),
    /Cook[\s\S]*Taster[\s\S]*Stopwatch[\s\S]*Mender/,
  );
  await page.keyboard.press("Escape");
  await map
    .locator(".project-task")
    .filter({ hasText: "Scale a recipe" })
    .getByText("Writing the code")
    .waitFor();

  // A planned one keeps its steps, and starts with them.
  await map.getByText("Scale a recipe for more people").click();
  await another();
  await writes();
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await steps.waitFor();
  await taster.uncheck();
  await planCook();
  await planned.click();
  // Changing it keeps out the reviewer that was cleared.
  await button("Change").click();
  await stopwatch.waitFor();
  assert.equal(await taster.isChecked(), false);
  assert(await stopwatch.isChecked());
  await button("See the full prompts").click();
  await dialog
    .getByRole("tab", { name: "Review · Stopwatch", exact: true })
    .waitFor();
  assert.equal(await dialog.getByRole("tab", { name: /^Review/ }).count(), 1);
  await button("Back").click();
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await planned.click();
  await dialog.getByRole("heading", { name: "Next steps" }).waitFor();
  await steps.getByText("Mender").waitFor();
  await shot("plan-dark");
  await button("Start now").click();
  await dialog.waitFor({ state: "detached" });
});
