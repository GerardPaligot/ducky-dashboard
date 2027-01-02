import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { planTools } from "./lib/plans.mjs";

// Reads, changes, approves, refuses and stops a plan, once on a computer and once on a
// phone. The demo starts no agent.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, narrow, wide, fits } = demo;
  const { shot, preview } = demo;
  const { card, toApprove, atWork, stepsOf, foldOf } = planTools(demo);
  const { numbersIn, focused, says, toast, enter, views } = planTools(demo);
  const { overview, openPlan } = planTools(demo);
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id + "/tasks");
    await map.locator(".roadmap").first().waitFor();
  };
  const inPlan = (plan, name) =>
    plan.getByRole("button", { name, exact: true });

  // The card says who, when and why, and what only the owner can do.
  await project("browser");
  for (const text of [
    "Chief of Staff proposes this plan. Nothing starts before you approve it.",
    "Step 2 waits until you merge the work of step 1. Only you can merge.",
    "Starts at once",
    "After step 1 is merged",
    "After step 1 finishes",
    "It reads the rules that the first step changes.",
    "The text of the task is different.",
    "Ducky sends it when you approve, and never later.",
    // No step of it has a guess.
    "Not compared, because their files are not known: all steps",
  ])
    await toApprove.getByText(text).waitFor();
  await views("proposed", map, toApprove);

  // It is also in what needs the owner, which leads back to it.
  await map.getByRole("button", { name: /^Board/ }).click();
  const asked = map.locator(".board button").filter({ hasText: "Plan to app" });
  await asked.getByText("Plan with 3 steps").waitFor();
  await shot("board-dark");
  await asked.click();
  await focused(toApprove);
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await page.keyboard.press("Control+k");
  await dialog.getByLabel("Search").fill("Plan with 3 steps");
  await page.keyboard.press("Enter");
  await toApprove.waitFor();

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await project("browser");
    await resize();

    // The whole prompt of each step.
    await enter(inPlan(toApprove, "Read the prompts"));
    await says("Step 1 · Update tracker blocking rules");
    assert.equal(await preview.count(), 4);
    assert.match(await preview.first().innerText(), /Keep the format of the/);
    assert(await fits(dialog));
    await shot("prompts-" + size);
    await page.keyboard.press("Escape");
    await focused(inPlan(toApprove, "Read the prompts"));

    // Another teammate, direction and wait, and a step less.
    await enter(inPlan(toApprove, "Change"));
    const third = dialog.getByRole("group", { name: /^Step 3 ·/ });
    assert(await button("Save changes").isDisabled());
    await third.getByLabel("Teammate").selectOption({
      label: "Second opinion · Implementer",
    });
    await third.getByLabel("Direction (optional)").fill("Reuse the dialog.");
    await third.getByLabel("Until").selectOption("merged");
    assert(await fits(dialog));
    await third.scrollIntoViewIfNeeded();
    await shot("change-" + size);
    // It would be a circle, so the first step can wait for nothing.
    const first = dialog.getByRole("group", { name: /^Step 1 ·/ });
    assert.equal(
      await first.getByRole("button", { name: /^Wait for a step/ }).count(),
      0,
    );
    await enter(button("Remove step 2"));
    await says("“Audit background sync retries” is removed.");
    await dialog.getByLabel(/^Send the message to/).uncheck();
    await enter(button("Save changes"));
    await dialog.waitFor({ state: "hidden" });
    await toast("Plan changed. It waits for your approval.");
    assert.equal(await stepsOf(toApprove).count(), 2);
    await stepsOf(toApprove).last().getByText("Second opinion").waitFor();
    await stepsOf(toApprove).last().getByText("Reuse the dialog.").waitFor();
    assert.equal(await toApprove.getByText("Message to").count(), 0);

    // One approval starts what can start.
    await enter(inPlan(toApprove, "Approve"));
    await toast("Plan approved. Ducky starts its steps.");
    await focused(atWork);
    await stepsOf(atWork).first().getByText("At work").waitFor();
    await stepsOf(atWork).last().getByText("After step 1 is merged").waitFor();
    assert(await fits(map));
    await shot("approved-" + size);

    // The owner merges, then the next step starts.
    await inPlan(atWork, "Simulate: work goes on").click();
    await stepsOf(atWork).first().getByText("Ready to merge").waitFor();
    await stepsOf(atWork).last().getByText("After step 1 is merged").waitFor();
    // It is the turn of the owner, so only its row has a button.
    await stepsOf(atWork).first().getByRole("button", { name: /^#/ }).waitFor();
    await stepsOf(atWork)
      .first()
      .getByRole("button", { name: /^Merge/ })
      .waitFor();
    assert.equal(await atWork.locator(".task-actions").count(), 1);
    await inPlan(atWork, "Simulate: work goes on").click();
    await atWork.getByText("1 step done", { exact: true }).waitFor();
    assert.equal(await stepsOf(atWork).count(), 1);
    await stepsOf(atWork).last().getByText("At work").waitFor();

    // A stop leaves the agent at work, with a link to it.
    await enter(inPlan(atWork, "Stop the plan"));
    await says("1 agent works now. It goes on");
    await shot("stop-" + size);
    await enter(button("Stop the plan").last());
    await toast("Plan stopped. Nothing new starts.");
    const ended = card("Stopped plan");
    await ended.getByText("1 agent still works").waitFor();
    assert(await fits(map));
    await shot("stopped-" + size);
    await stepsOf(ended).last().locator(".teammate").click();
    await button("Stop").waitFor();
    await page.keyboard.press("Escape");
    await enter(inPlan(ended, "Dismiss"));
    await toast("Plan removed from this page");
    assert.equal(await map.locator(".roadmap").count(), 0);

    // A refusal starts nothing, and keeps the reason.
    await project("browser");
    await enter(inPlan(toApprove, "Refuse"));
    await dialog.getByLabel("Reason (optional)").fill("The release is first.");
    assert(await fits(dialog));
    await shot("refuse-" + size);
    await enter(button("Refuse plan"));
    await toast("Plan refused. Nothing started.");
    await card("Refused plan").getByText("“The release is first.”").waitFor();
    // None of its bots starts, and it has no progress.
    const refused = stepsOf(card("Refused plan"));
    assert.equal(
      await refused.getByText("Not started", { exact: true }).count(),
      2 * (await refused.count()),
    );
    assert.equal(
      await card("Refused plan").locator(".plan-progress").count(),
      0,
    );
    await shot("refused-" + size);
    // It has no progress, so the first tab has no card of it.
    await overview();
    assert.equal(await card("Refused plan").count(), 0);
    assert.equal(await openPlan.count(), 0);
    await shot("refused-overview-" + size);

    // A plan that runs, until its last merge.
    await project("plants");
    await overview();
    await atWork.getByText("1 ready to merge", { exact: true }).waitFor();
    await atWork.getByText("5 wait", { exact: true }).waitFor();
    await enter(openPlan);
    await atWork.getByText("5 of 20 done").waitFor();
    // The bar has the numbers, so no sentence says them again.
    await atWork.getByText("2 need you", { exact: true }).waitFor();
    assert.equal(
      await atWork.getByText(/wait (until|for the merge)/).count(),
      0,
    );
    // One step in review, with the Chief of Staff and three of its agents.
    const reviewed = stepsOf(atWork).filter({ hasText: "on a map" });
    await reviewed.getByText("Final check", { exact: true }).waitFor();
    assert.deepEqual(await reviewed.locator(".teammate b").allInnerTexts(), [
      "Chief of Staff",
      "Gardener",
      "Botanist",
    ]);
    await reviewed.getByText("+1 more").waitFor();
    // Only the rows that need the owner have buttons.
    assert.deepEqual(
      await atWork
        .locator(".task-actions button")
        .evaluateAll((all) =>
          all.map((b) => b.getAttribute("aria-label") ?? b.innerText),
        ),
      [
        "Merge plants #66",
        "Answer: Save space for the photos",
        "Try again: Read the label of a packet of seeds",
        "Leave out: Read the label of a packet of seeds",
      ],
    );
    if (size === "wide") await views("at-work", map, atWork);
    await resize();
    assert(await fits(map));
    await shot("running-" + size);

    // What is over is one line. The keyboard opens it, and no number changes.
    const fold = foldOf(atWork);
    const line = fold.locator(":scope > summary");
    assert.equal(await line.innerText(), "5 steps done, 1 left out");
    assert.equal(await fold.getByRole("listitem").count(), 0);
    assert((await line.boundingBox()).height >= 40);
    const open = [6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    assert.deepEqual(await numbersIn(stepsOf(atWork)), open);
    await atWork.focus();
    for (const name of ["Rename the plan", "Stop the plan"]) {
      await page.keyboard.press("Tab");
      await focused(atWork.getByRole("button", { name }));
    }
    // The icon that explains the time comes before the line.
    for (let i = 0; i < 2; i++) await page.keyboard.press("Tab");
    await focused(line);
    await shot("folded-focus-" + size);
    await page.keyboard.press("Enter");
    await fold.getByText("Left out", { exact: true }).waitFor();
    assert.deepEqual(await numbersIn(fold), [1, 2, 3, 4, 5, 8]);
    assert(await fits(map));
    await line.scrollIntoViewIfNeeded();
    await shot("unfolded-" + size);

    // It stays open when a step joins it.
    await stepsOf(atWork)
      .first()
      .getByRole("button", { name: /^Merge/ })
      .click();
    await enter(dialog.getByRole("button", { name: "Merge", exact: true }));
    await dialog.waitFor({ state: "hidden" });
    await line.getByText("6 steps done, 1 left out").waitFor();
    assert.deepEqual(await numbersIn(fold), [1, 2, 3, 4, 5, 6, 8]);
    const finished = card("Finished plan");
    for (let left = 40; left && !(await finished.isVisible()); left--)
      await inPlan(atWork, "Simulate: work goes on")
        .click({ timeout: 500 })
        .catch(() => {});
    await finished.getByText("19 steps done, 1 left out").waitFor();
    assert.equal(await stepsOf(finished).count(), 0);
    assert.equal(await finished.locator("ol").count(), 1);
    assert(await fits(map));
    await shot("finished-" + size);
    // The first tab has its card, which leads to all of its steps.
    await overview();
    await finished.getByText("19 of 20 done", { exact: true }).waitFor();
    for (const text of ["19 done", "1 left out"])
      await finished.getByText(text, { exact: true }).waitFor();
    assert(await fits(map));
    await shot("finished-overview-" + size);
    await enter(openPlan);
    await focused(finished);
    await enter(foldOf(finished).locator(":scope > summary"));
    assert.deepEqual(
      await numbersIn(foldOf(finished)),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    await wide();
  }
});

// The teammate that leads the work. Only a conversation that Ducky starts can be its own.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, button, field, shot, narrow } = demo;
  const { wide, fits } = demo;
  const { says, toast } = planTools(demo);
  await page.goto(base + "/?demo#projects/notes");
  await tabs.getByText("Team").click();
  await button("New bot").click();
  await field("Kind").selectOption("chief");
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Chief of Staff");
  assert.match(
    await dialog.getByLabel(/^Instructions of this bot/).inputValue(),
    /^You help the owner to decide what to do next/,
  );
  assert.equal(await dialog.getByLabel("Can create issues").count(), 0);
  await shot("lead-form");
  await button("Create bot").click();
  await dialog.waitFor({ state: "hidden" });
  const talks = map.getByRole("group", { name: "Conversations" });
  await talks.getByRole("button", { name: /^Chief of Staff/ }).click();
  await says("so you cannot link an existing one to this teammate.");
  assert.equal(await button("Link an existing one").count(), 0);
  await narrow();
  assert(await fits(dialog));
  await shot("lead-choice-phone");
  await wide();
  await button("Start a conversation").click();
  await says("only to read the state of this project and to propose a plan");
  assert.match(
    await dialog
      .locator("pre")
      .filter({ hasNotText: "Preparing the prompt…" })
      .last()
      .textContent(),
    /<key of this conversation>/,
  );
  await shot("lead-start");
  await button("Start conversation").click();
  await toast("Conversation started");
  await button("Change the conversation with Chief of Staff").click();
  assert.deepEqual(await talks.locator(".menu button").allInnerTexts(), [
    "Start a new one",
    "Unlink",
  ]);
});
