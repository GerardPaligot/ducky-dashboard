import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";

// What the panel of a task shows, and every agent that it can start.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, taskChoice, mate, pickBot, adjust, addBot } = demo;
  const { model, reasoning, readPrompt } = demo;
  // What the owner writes for this start.
  const notes = dialog.locator(".notes textarea");
  const summary = dialog.locator(".launch-details > summary");
  // A card that is chosen, by its name and its job.
  const chosen = (name) =>
    dialog.getByRole("radio", { name, exact: true, checked: true });
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await button("Light mode").click();
  await tabs.getByText("Overview").click();
  await map
    .locator(".project-task")
    .getByText("Fix native input focus after restoring a tab")
    .last()
    .click();
  await dialog.getByText("#8431", { exact: true }).waitFor();
  assert.match(page.url(), /#projects\/browser\/tasks\/1000$/);
  await dialog
    .getByText("Fix native input focus… · Reviewer", { exact: true })
    .first()
    .waitFor();
  await shot("task-light");
  await dialog.getByText("New agent").click();
  // The form is about this task, so it asks for no task and no pull request.
  await dialog.getByText("Browser · Asana 1000", { exact: true }).waitFor();
  await dialog
    .getByRole("heading", {
      name: "Fix native input focus after restoring a tab",
    })
    .waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0);
  // The owner chooses between several bots.
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
  assert(await button("Start agent").isDisabled());
  await dialog.getByText("Choose a teammate.", { exact: true }).waitFor();
  assert.match(await readPrompt(), /Choose a teammate/);
  await pickBot("Implementer");
  assert.match(
    await readPrompt(),
    /\$dstack:auto[\s\S]*Keep each change small\./,
  );
  await pickBot("Second opinion");
  assert.match(await readPrompt(), /\/dstack:auto/);
  await shot("choose-light");
  // This bot reviews nothing, so it posts nothing.
  const posting = dialog.getByLabel("Post comments on GitHub");
  await adjust();
  await model.waitFor();
  assert.equal(await posting.count(), 0);
  // A bot that needs a pull request is offered from there.
  assert.equal(await mate("Reviewer").count(), 0);
  await button("Cancel").click();
  await button("Review PR").first().click();
  await chosen("Reviewer Review a pull request").waitFor();
  await notes.fill("Check keyboard focus");
  assert.match(await readPrompt(), /pull\/8431[\s\S]*Check keyboard focus/);
  // The bot decides who posts, and this start can differ.
  await adjust();
  assert(await posting.isChecked());
  await dialog
    .getByText(
      "Reviews are posted as sample-owner, and everyone can read them.",
    )
    .waitFor();
  assert.match(
    await readPrompt(),
    /prints sample-owner,[\s\S]*example\/android\/pulls\/8431\/reviews/,
  );
  await posting.scrollIntoViewIfNeeded();
  await shot("launch-comments-light");
  await narrow();
  assert(await fits(dialog));
  await posting.scrollIntoViewIfNeeded();
  await shot("launch-comments-mobile");
  await wide();
  await posting.uncheck();
  await summary.getByText("Does not post on GitHub (changed)").waitFor();
  assert.equal(await dialog.getByText("Reviews are posted as").count(), 0);
  assert.doesNotMatch(await readPrompt(), /You may publish/);
  await button("Cancel").click();
  await button("Review PR").first().click();
  await dialog.getByText("Reviews are posted as sample-owner").waitFor();
  assert.match(await readPrompt(), /You may publish/);
  await shot("launch-light");
  await adjust();
  assert(await posting.isChecked());
  assert.equal(await summary.getByText("(changed)").count(), 0);
  await button("Start Reviewer").click();
  // The card in the form names the same job.
  const actions = dialog.locator(".launch-actions");
  await actions.waitFor({ state: "detached" });
  await dialog
    .locator(".session", { hasText: "Fix native input focus… · Reviewer" })
    .filter({ hasText: "Working" })
    .waitFor();
  // Returns once the form shows the review of this PR and what it costs.
  async function interrogate(number) {
    await button("Interrogate").first().click();
    if (await button("Create a bot").count()) await addBot();
    await chosen("Challenger Challenge a design or a change").waitFor();
    await dialog.getByText(/at least two more reviewers/).waitFor();
    const text = await readPrompt();
    assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
    assert.match(text, /dstack:interrogate Review[\s\S]*origin\/develop/);
    assert(await button("Start Challenger").isEnabled());
  }
  // The pictures show the form of a bot, then its method, below the pull request.
  async function showMethod(name, bot) {
    const setTheme = (theme) =>
      page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
    assert(await button("Start " + bot).isEnabled());
    await later(page.locator(".toast"), { state: "hidden" });
    await shot(name + "-form-light");
    await button("See the full prompts").click();
    await shot(name + "-light");
    await narrow();
    assert(await fits(dialog));
    await shot(name + "-phone");
    await wide();
    await setTheme("dark");
    await shot(name + "-dark");
    await setTheme("light");
    await button("Back").click();
    await button("Cancel").click();
  }
  const names = await dialog
    .locator(".task-pr")
    .first()
    .getByRole("button")
    .allInnerTexts();
  assert.deepEqual(names.slice(1, 6), [
    "Review PR",
    "Interrogate",
    "Review performance",
    "Simplify PR",
    "Test PR",
  ]);
  // Its only bot is chosen, and the prompt has the whole method.
  await button("Review performance").first().click();
  await chosen("Performance reviewer Review performance").waitFor();
  await dialog.getByText("Reviews are posted as sample-owner").waitFor();
  assert.match(
    await readPrompt(),
    /pull\/8431 at a{40}[\s\S]*Read the base branch[\s\S]*Compare their merge base[\s\S]*Give the number in each finding[\s\S]*at least 5 runs[\s\S]*Keep a suspicion[\s\S]*Without a proven slowdown[\s\S]*You may publish one thing/,
  );
  await showMethod("review-performance", "Performance reviewer");
  await button("Simplify PR").first().click();
  await chosen("Simplifier Simplify a pull request").waitFor();
  await dialog.getByText("Reviews are posted as sample-owner").waitFor();
  assert.match(
    await readPrompt(),
    /pull\/8431 at a{40}[\s\S]*Read the description of the pull request[\s\S]*Try each idea there[\s\S]*Never post more than five[\s\S]*You may publish one thing/,
  );
  await showMethod("simplify", "Simplifier");
  // The test has its method before the instructions of its bot, which say how to start.
  await button("Test PR").first().click();
  await chosen("Tester Test a pull request").waitFor();
  await dialog.getByText("Reviews are posted as sample-owner").waitFor();
  assert.match(
    await readPrompt(),
    /pull\/8431 at a{40}[\s\S]*Take the success criteria from the task[\s\S]*Use only test data[\s\S]*You may publish one thing[\s\S]*If criteria were not tested[\s\S]*Start a new emulator with `scripts\/emulator --test-data`/,
  );
  await showMethod("test-pr", "Tester");
  // Nobody requested changes, but two comments are open.
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Address feedback").click();
  await dialog.getByText(/resolve robot comments with your GitHub/).waitFor();
  await dialog.getByText(/has the job “Address feedback”/).waitFor();
  await shot("task-feedback-light");
  await adjust();
  await dialog.getByRole("combobox", { name: "Worktree" }).waitFor();
  assert.equal(await posting.count(), 0);
  await button("Cancel").click();
  await narrow();
  await button("Interrogate").first().scrollIntoViewIfNeeded();
  await shot("task-reviews-mobile");
  await interrogate(8431);
  assert(await fits(dialog));
  await shot("interrogate-mobile");
  await wide();
  await button("Start Challenger").click();
  await actions.waitFor({ state: "detached" });
  await dialog
    .getByText("Fix native input focus… · Challenger", { exact: true })
    .first()
    .waitFor();
  // The panel of the PR starts the reviews without a task.
  await dialog.locator(".task-pr .row").first().click();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Review performance").waitFor();
  await button("Simplify PR").waitFor();
  // The line below the title names what this job does.
  await button("Test PR").click();
  await dialog
    .getByText("Browser · #8431 · Test a pull request", { exact: true })
    .waitFor();
  await button("Cancel").click();
  await button("Test PR").waitFor();
  await shot("pr-reviews-light");
  await narrow();
  await shot("pr-reviews-mobile");
  assert(await fits(dialog));
  await interrogate(8431);
  assert.equal(await taskChoice.count(), 0);
  await shot("pr-interrogate-mobile");
  assert(await fits(dialog));
  await wide();
  await shot("pr-interrogate-light");
  await button("Start Challenger").click();
  await page.getByText("Demo · Agent launched").waitFor();
  await dialog.getByText("New agent").waitFor();
  await page.goBack();
  await dialog.waitFor({ state: "hidden" });
  await button("Dark mode").click();
  await page.goForward();
  await dialog.getByText("New agent").waitFor();
  await shot("task-dark");
  await button("Fix CI").click();
  await button("Create a bot").click();
  assert.equal(await dialog.getByLabel("Name").inputValue(), "CI fixer");
  await model.selectOption("demo-codex");
  await reasoning.selectOption("high");
  await button("Create bot").click();
  await chosen("CI fixer Fix CI").waitFor();
  await summary.getByText(/Paseo · Codex · Codex demo/).waitFor();
  await shot("launch-dark");
  await adjust();
  assert.equal(await reasoning.inputValue(), "high");
  await narrow();
  assert(await fits(dialog));
  await page.keyboard.press("Escape");
  assert(await fits(dialog));
  await wide();
  // From an agent, the owner can choose another task.
  await dialog.locator(".session .row").first().click();
  await button("New agent").click();
  assert(await button("Start agent").isDisabled());
  await taskChoice.selectOption("2000");
  await dialog
    .getByRole("heading", { name: "Add a shortcut for new tabs" })
    .waitFor();
  await pickBot("Implementer");
  assert.match(await readPrompt(), /2000/);
  // Cancel returns to the agent, and Escape to the task that it was opened from.
  await button("Cancel").click();
  await button("New agent").waitFor();
  await page.keyboard.press("Escape");
  await button("Fix CI").waitFor();
  await page.keyboard.press("Escape");
  await narrow();
  assert(await fits(map));
  await wide();

  // A project without a bot for it has no button.
  await page.evaluate(() => {
    location.hash = "projects/recipes/tasks/example%2Frecipes%2333";
  });
  await button("Review PR").first().waitFor();
  assert.equal(await button("Review performance").count(), 0);
  assert.equal(await button("Simplify PR").count(), 0);
  assert.equal(await button("Test PR").count(), 0);
  // Each of its reviewers brings its own answer about who posts.
  await button("Review PR").first().click();
  await pickBot("Taster");
  await adjust();
  assert(await posting.isChecked());
  await posting.uncheck();
  await pickBot("Quiet taster");
  assert.equal(await posting.isChecked(), false);
  await pickBot("Taster");
  assert(await posting.isChecked());
});
