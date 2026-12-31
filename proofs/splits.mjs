import assert from "node:assert/strict";
import { said, toast } from "./lib/clicks.mjs";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// A big task becomes a few sub tasks, on a computer and on a phone: the owner changes them,
// approves them once, and sees how many are done.
const taskAt = (number) =>
  `projects/letters/tasks/${encodeURIComponent("example/letters#" + number)}`;

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, nav, narrow, wide, fits, shot } =
    demo;
  const { keyboard } = page;
  const area = areaViewsOf(demo);
  const card = dialog.getByRole("region", { name: "Sub tasks of this task" });
  const visit = async (address, ready = card) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
    await ready.waitFor();
  };
  const proposed = card.locator(".split-parts > li");
  const rows = card.locator(".split-rows > ol > li");
  const titles = () => proposed.locator("h3").allInnerTexts();
  const isFirst = (title) =>
    proposed.first().getByRole("heading", { name: title }).waitFor();
  const inCard = (name) => card.getByRole("button", { name, exact: true });
  const focusIsOn = (name) =>
    page.waitForFunction((name) => {
      const { ariaLabel, textContent } = document.activeElement ?? {};
      return (ariaLabel ?? textContent?.trim()) === name;
    }, name);
  const press = async (target) => {
    await target.focus();
    await keyboard.press("Enter");
  };

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();

    // The task waits for the owner, who sees each sub task before anything starts.
    await visit(taskAt(42));
    await card.getByText("Split to approve").waitFor();
    assert.equal(await proposed.count(), 4);
    for (const text of [
      "The Architect proposes 4 sub tasks.",
      "Goal of the whole task",
      "Runs beside sub task 2",
      "11 criteria of the whole task",
      "What the Assistant found",
    ])
      await card.getByText(text).first().waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: /^Start( |$)/ }).count(),
      0,
    );
    assert(await fits(dialog), "to approve");
    await shot("to-approve-" + size);

    // The keyboard changes the order. The focus stays, and a screen reader hears the place.
    const [first, second] = await titles();
    await press(inCard(`Move down: Ask for the address of a letter`));
    await said(
      page,
      "“Ask for the address of a letter” is now sub task 2 of 4",
    );
    await page.waitForFunction(() =>
      document.activeElement?.ariaLabel?.startsWith("Move down: Ask for"),
    );
    await isFirst("Show the printed pages");
    const moved = await titles();
    assert.notDeepEqual(moved.slice(0, 2), [first, second]);
    // What ran beside the old neighbour does not run beside the new one.
    assert.equal(await card.getByText(/^Runs beside/).count(), 0);
    await press(inCard("Move up: Ask for the address of a letter"));
    await said(
      page,
      "“Ask for the address of a letter” is now sub task 1 of 4",
    );
    await isFirst("Ask for the address of a letter");
    assert.deepEqual((await titles()).slice(0, 2), [first, second]);

    // A form that closes gives the focus back to its button.
    for (const name of ["Change: Show the printed pages", "Change the goal"]) {
      await press(inCard(name));
      await inCard("Cancel").click();
      await focusIsOn(name);
    }

    // Another title and another criterion.
    await press(inCard("Change: Show the printed pages"));
    const form = card.getByRole("form", { name: /^Change Show the/ });
    await form.getByLabel("Title").fill("Show the pages on paper");
    await form.getByLabel("Numbers of the task for criterion 1").fill("99");
    await form.getByText("The task has no criterion 99.").waitFor();
    assert(await form.getByRole("button", { name: "Save" }).isDisabled());
    await form.getByLabel("Numbers of the task for criterion 1").fill("4");
    assert(await fits(dialog), "form");
    await form.scrollIntoViewIfNeeded();
    await shot("form-" + size);
    await form.getByRole("button", { name: "Save" }).click();
    await form.waitFor({ state: "hidden" });
    await toast(page, "Split changed");
    await proposed.getByText("Show the pages on paper").waitFor();
    await focusIsOn("Change: Show the pages on paper");

    // Two become one, and a criterion that nobody has any more is named.
    await inCard(
      "Join “Show the pages on paper” with “Say the price of a letter”",
    ).click();
    await toast(page, "are one sub task now");
    assert.equal(await proposed.count(), 3);
    await inCard("Remove: Pay for a letter and follow it").click();
    await toast(page, "Sub task removed");
    assert.equal(await proposed.count(), 2);
    const nobody = card.getByText("No sub task has these criteria");
    await nobody.waitFor();
    assert.equal(await nobody.getByRole("listitem").count(), 4);
    assert(await fits(dialog), "changed");
    await shot("changed-" + size);

    // One approval starts the first one. The others wait for its merge.
    await inCard("Approve").click();
    await toast(page, "Split approved. Ducky starts the first sub task.");
    await card.getByText("0 of 2 done").first().waitFor();
    assert.equal(await rows.count(), 2);
    await rows
      .nth(1)
      .getByText(/sub task 1/)
      .first()
      .waitFor();
    assert(await fits(dialog), "at work");
    await shot("approved-" + size);
    const goOn = inCard("Simulate: work goes on");
    await goOn.click();
    await rows
      .first()
      .getByRole("button", { name: /^Merge/ })
      .waitFor();
    await goOn.click();
    await card.getByText("1 of 2 done").first().waitFor();

    // The task with 2 of its 4 sub tasks done.
    await visit(taskAt(43));
    await card.getByText("2 of 4 done").first().waitFor();
    assert.equal(await rows.count(), 4);
    await rows
      .nth(3)
      .getByText(/sub task 3/)
      .first()
      .waitFor();
    assert(await fits(dialog), "2 of 4");
    await area("two-of-four-" + size, card);
    await resize();

    // To a sub task, and back to its whole task.
    await rows.nth(2).locator(".task-title").click();
    await dialog.getByText("Sub task 3 of").waitFor();
    assert(await fits(dialog), "sub task");
    await shot("sub-task-" + size);
    await dialog
      .getByRole("button", { name: "Keep the old letters in folders" })
      .first()
      .click();
    await card.getByText("2 of 4 done").first().waitFor();

    // Leaving one out asks first.
    await rows.nth(3).getByText("What it does").click();
    await press(inCard("Leave out: Share a folder"));
    await button("Cancel").waitFor();
    assert(await fits(dialog), "leave out");
    await shot("leave-out-" + size);
    await button("Leave it out").click();
    await card.getByText("2 of 3 done").first().waitFor();
    await toast(page, "Sub task left out");
    // The end of the last one ends the split, and the card of the task comes back.
    await goOn.click();
    await goOn.click();
    await dialog.getByText(/^Split done · 3 of 3 done/).waitFor();
    assert.equal(await card.count(), 0);
  }

  // The list says it too, without a line for each sub task.
  await wide();
  await visit("projects/letters/tasks", map.getByText("Send a letter by post"));
  await map.getByText("Split to approve").first().waitFor();
  await map.getByText("2 of 4 done").first().waitFor();
  assert.equal(await map.getByText("Share a folder").count(), 0);
  assert.equal(await map.getByText("Delete a folder without").count(), 0);
  await shot("list");
  await nav.getByRole("button", { name: "Overview", exact: true }).click();

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // A task with 24 criteria suggests it, and says why.
    const start = async () => {
      await visit(taskAt(41), demo.newAgent.first());
      await demo.newAgent.first().click();
      await demo.pickBot("Writer");
    };
    const refine = dialog.getByRole("switch", { name: "Refine first" });
    await start();
    await dialog.getByText("This task has 24 success criteria.").waitFor();
    assert(await refine.isChecked());
    await button("Start Assistant").waitFor();
    assert(await fits(dialog), "refine first");
    await refine.scrollIntoViewIfNeeded();
    await shot("refine-first-" + size);
    // The owner's choice wins, and a later start has none.
    await refine.uncheck();
    await button("Start Writer").waitFor();
    await refine.check();
    await button("Start Assistant").click();
    await toast(page, "The Assistant reads the task first");
    await card.getByText("Reading the task").waitFor();
    await page.clock.runFor(4100);
    await card.getByText("Questions about the task").waitFor();
    assert(await card.getByLabel(/^Everybody/).isChecked());
    assert(await fits(dialog), "questions");
    await shot("questions-" + size);
    await card.getByLabel("Another answer").check();
    assert(await inCard("Send").isDisabled());
    await card.getByLabel(/^Your answer/).fill("Only the owner");
    await inCard("Send").click();
    await toast(page, "Answers saved. The Architect splits the task now.");
    await page.clock.runFor(4100);
    await card.getByText("Split to approve").waitFor();
    // The whole task can still start as it is.
    await inCard("Do not split").click();
    await toast(page, "The whole task starts soon");
    await card.waitFor({ state: "hidden" });
    // What nobody used stays to read, and does not count as work.
    const past = dialog.locator(".split-past");
    await past.locator("summary").first().click();
    await past.getByText("Goal of the whole task").waitFor();
    assert.equal(await past.getByText(/\d of \d done/).count(), 0);
    assert(await fits(dialog), "not used");
    await shot("not-used-" + size);
  }

  // A project can stop to suggest it. The switch stays.
  await wide();
  await visit(
    "projects/letters/workflow",
    map.getByRole("heading", { name: "letters" }),
  );
  const code = workflowIn(page).line("Code");
  await code.open();
  const suggests = code.choice(
    "Refine a task with 20 success criteria or more first?",
  );
  await suggests.is("Suggest it");
  await suggests.value("Only when you turn it on").click();
  await suggests.is("Only when you turn it on");
  await toast(page, "Choice saved");
  await shot("setting");
});
