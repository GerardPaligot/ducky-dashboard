import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// What the panel of a task shows, and every agent that it can start.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, taskChoice, profile, provider, model, reasoning, preview } =
    demo;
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
  assert.match(await preview.innerText(), /\$dstack:auto/);
  await profile.selectOption("challenger");
  await provider.selectOption("claude");
  assert.match(await preview.innerText(), /\/dstack:interrogate/);
  await profile.selectOption("reviewer");
  assert(await button("Launch agent").isDisabled());
  await dialog.getByLabel("Pull request").selectOption("8431");
  await dialog.getByLabel("Instructions").fill("Check keyboard focus");
  assert.match(
    await preview.innerText(),
    /pull\/8431[\s\S]*Check keyboard focus/,
  );
  // Posting is a choice of each form, for this profile only.
  const posting = dialog.getByLabel("Post comments on the PR");
  assert(!(await posting.isChecked()));
  assert.doesNotMatch(await preview.innerText(), /You may publish/);
  await posting.check();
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
  await profile.selectOption("challenger");
  assert.equal(await posting.count(), 0);
  await profile.selectOption("reviewer");
  assert(!(await posting.isChecked()));
  await posting.check();
  await button("Cancel").click();
  await dialog.getByText("New agent").click();
  await dialog.getByText(/Prompt preview/).click();
  await profile.selectOption("reviewer");
  assert(!(await posting.isChecked()));
  await dialog.getByLabel("Pull request").selectOption("8431");
  assert.doesNotMatch(await preview.innerText(), /You may publish/);
  await shot("launch-light");
  await button("Launch agent").click();
  await dialog.getByText("PR reviewer", { exact: true }).first().waitFor();
  await dialog.getByText("New agent").click();
  await profile.selectOption("custom");
  assert(await button("Launch agent").isDisabled());
  await dialog.getByLabel("Instructions").fill("Summarize test coverage");
  await button("Launch agent").click();
  await dialog.getByText("Custom", { exact: true }).first().waitFor();
  await dialog.getByText("PR reviewer", { exact: true }).first().waitFor();
  // Returns once the form shows the review of this PR and what it costs.
  async function interrogate(number) {
    await button("Interrogate").first().click();
    assert.equal(await profile.inputValue(), "challenger");
    assert.equal(
      await profile.locator("option:checked").innerText(),
      "dstack:interrogate",
    );
    await dialog.getByText(/at least two more reviewers/).waitFor();
    await dialog.getByText(/Prompt preview/).click();
    const text = await preview.innerText();
    assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
    assert.match(text, /dstack:interrogate Review[\s\S]*origin\/develop/);
    assert(await button("Launch agent").isEnabled());
  }
  const names = await dialog
    .locator(".task-pr")
    .first()
    .getByRole("button")
    .allInnerTexts();
  assert.deepEqual(names.slice(1, 3), ["Review PR", "Interrogate"]);
  // Nobody requested changes, but two comments are open.
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
  await button("Address feedback").click();
  await dialog.getByText(/resolve robot comments with your GitHub/).waitFor();
  assert.equal(await profile.inputValue(), "review-fixer");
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
    .getByText("dstack:interrogate", { exact: true })
    .first()
    .waitFor();
  // The panel of the PR starts both reviews without a task.
  await dialog.locator(".task-pr .row").first().click();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await dialog.getByText("2 unresolved comments", { exact: true }).waitFor();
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
  await profile.selectOption("reviewer");
  assert.equal(await dialog.getByText(/at least two more/).count(), 0);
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
  assert.equal(await profile.inputValue(), "ci-fixer");
  await model.selectOption("demo-codex");
  await reasoning.selectOption("high");
  await button("Save for CI fixer").click();
  await dialog.getByText("Saved for CI fixer in this project.").waitFor();
  await shot("launch-dark");
  await narrow();
  assert(await fits(dialog));
  await page.keyboard.press("Escape");
  assert(await fits(dialog));
  await wide();
  await page.keyboard.press("Escape");
  await button("New agent").click();
  assert(await button("Launch agent").isDisabled());
  await taskChoice.selectOption("2000");
  await dialog.locator("summary").click();
  assert.match(await preview.innerText(), /2000/);
  await button("Cancel").click();
  await narrow();
  assert(await fits(map));
  await wide();
});
