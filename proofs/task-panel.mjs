import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";

// What the panel of a task shows, and every agent that it can start.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, taskChoice, bot, pickBot, adjust, addBot } = demo;
  const { model, reasoning, preview } = demo;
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
    .getByText("Review tab restoration", { exact: true })
    .first()
    .waitFor();
  await shot("task-light");
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(await preview.innerText(), /Choose a bot/);
  await pickBot("Implementer");
  assert.match(
    await preview.innerText(),
    /\$dstack:auto[\s\S]*Keep each change small\./,
  );
  await pickBot("Second opinion");
  assert.match(await preview.innerText(), /\/dstack:auto/);
  await pickBot("Reviewer");
  assert(await button("Launch agent").isDisabled());
  await dialog.getByLabel(/^Pull request/).selectOption("8431");
  await dialog.getByLabel("Instructions").fill("Check keyboard focus");
  assert.match(
    await preview.innerText(),
    /pull\/8431[\s\S]*Check keyboard focus/,
  );
  // The bot decides who posts, and this start can differ.
  const posting = dialog.getByLabel("Post comments on GitHub");
  await adjust();
  assert(await posting.isChecked());
  await dialog
    .getByText("sample-owner will post the comments on GitHub.")
    .waitFor();
  await dialog.getByText(/^.*Everyone can read them/).waitFor();
  assert.match(
    await preview.innerText(),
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
  await dialog.getByText("Changed for this launch only.").waitFor();
  assert.doesNotMatch(await preview.innerText(), /You may publish/);
  await pickBot("Implementer");
  assert.equal(await posting.count(), 0);
  await pickBot("Reviewer");
  assert(await posting.isChecked());
  await posting.uncheck();
  await button("Cancel").click();
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  await pickBot("Reviewer");
  assert(await posting.isChecked());
  await dialog.getByLabel(/^Pull request/).selectOption("8431");
  await preview.getByText(/You may publish/).waitFor();
  await shot("launch-light");
  await button("Launch agent").click();
  await dialog.getByText("Review a pull request", { exact: true }).waitFor();
  // Returns once the form shows the review of this PR and what it costs.
  async function interrogate(number) {
    await button("Interrogate").first().click();
    if (await button("Create a bot").count()) await addBot();
    assert.equal(
      await bot.locator("option:checked").innerText(),
      "Challenger · Challenge a design or a change",
    );
    await dialog.getByText(/at least two more reviewers/).waitFor();
    await dialog.getByText(/Prompt preview/).click();
    const text = await preview.innerText();
    assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
    assert.match(text, /dstack:interrogate Review[\s\S]*origin\/develop/);
    assert(await button("Launch agent").isEnabled());
  }
  // The pictures show the method, which is below the lines about the pull request.
  async function showMethod(name) {
    const setTheme = (theme) =>
      page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
    assert(await button("Launch agent").isEnabled());
    await later(page.locator(".toast"), { state: "hidden" });
    await preview.evaluate((el) => (el.scrollTop = 150));
    await preview.scrollIntoViewIfNeeded();
    await shot(name + "-light");
    await narrow();
    await preview.scrollIntoViewIfNeeded();
    assert(await fits(dialog));
    await shot(name + "-phone");
    await wide();
    await setTheme("dark");
    await preview.scrollIntoViewIfNeeded();
    await shot(name + "-dark");
    await setTheme("light");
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
  // Its only bot is chosen, and the preview has the whole method.
  await button("Review performance").first().click();
  assert.equal(
    await bot.locator("option:checked").innerText(),
    "Performance reviewer · Review performance",
  );
  await dialog.getByText("sample-owner will post the comments").waitFor();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(
    await preview.innerText(),
    /pull\/8431 at a{40}[\s\S]*Read the base branch[\s\S]*Compare their merge base[\s\S]*Give the number in each finding[\s\S]*at least 5 runs[\s\S]*Keep a suspicion[\s\S]*Without a proven slowdown[\s\S]*You may publish one thing/,
  );
  await showMethod("review-performance");
  await button("Simplify PR").first().click();
  assert.equal(
    await bot.locator("option:checked").innerText(),
    "Simplifier · Simplify a pull request",
  );
  await dialog.getByText("sample-owner will post the comments").waitFor();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(
    await preview.innerText(),
    /pull\/8431 at a{40}[\s\S]*Read the description of the pull request[\s\S]*Try each idea there[\s\S]*Never post more than five[\s\S]*You may publish one thing/,
  );
  await showMethod("simplify");
  // The test has its method before the instructions of its bot, which say how to start.
  await button("Test PR").first().click();
  assert.equal(
    await bot.locator("option:checked").innerText(),
    "Tester · Test a pull request",
  );
  await dialog.getByText("sample-owner will post the comments").waitFor();
  await dialog.getByText(/Prompt preview/).click();
  assert.match(
    await preview.innerText(),
    /pull\/8431 at a{40}[\s\S]*Take the success criteria from the task[\s\S]*Use only test data[\s\S]*You may publish one thing[\s\S]*If criteria were not tested[\s\S]*Start a new emulator with `scripts\/emulator --test-data`/,
  );
  await showMethod("test-pr");
  // Nobody requested changes, but two comments are open.
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Address feedback").click();
  await dialog.getByText(/resolve robot comments with your GitHub/).waitFor();
  await dialog.getByText(/has the job “Address feedback”/).waitFor();
  assert.equal(await posting.count(), 0);
  await shot("task-feedback-light");
  await button("Cancel").click();
  await narrow();
  await button("Interrogate").first().scrollIntoViewIfNeeded();
  await shot("task-reviews-mobile");
  await interrogate(8431);
  assert(await fits(dialog));
  await shot("interrogate-mobile");
  await wide();
  await button("Launch agent").click();
  await dialog
    .getByText("Challenge a design or a change", { exact: true })
    .first()
    .waitFor();
  // The panel of the PR starts the reviews without a task.
  await dialog.locator(".task-pr .row").first().click();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Review performance").waitFor();
  await button("Simplify PR").waitFor();
  // The heading names what this job does.
  await button("Test PR").click();
  await dialog.getByText(/^Test #8431 · /).waitFor();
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
  await button("Launch agent").click();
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
  await dialog.getByText(/Codex · Codex demo · high/).waitFor();
  await shot("launch-dark");
  await narrow();
  assert(await fits(dialog));
  await page.keyboard.press("Escape");
  assert(await fits(dialog));
  await wide();
  await button("New agent").click();
  assert(await button("Launch agent").isDisabled());
  await taskChoice.selectOption("2000");
  await pickBot("Implementer");
  await dialog.getByText(/Prompt preview/).click();
  assert.match(await preview.innerText(), /2000/);
  await button("Cancel").click();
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
});
