import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later, openLine } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// A step of a plan that starts from the code of another one, before its merge. The demo
// starts no agent.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, shot } = demo;
  const { narrow, wide, fits } = demo;
  const { area: card, enter } = partsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + hash);
  };
  const inPlan = (name) =>
    card("Plan to approve").getByRole("button", { name, exact: true });
  const second = dialog.getByRole("group", { name: /^Step 2 ·/ });
  const until = second.getByLabel("Until");
  const wait = until.getByRole("option", { name: "Its code is ready" });
  const { line, toggle } = workflowIn(page);
  const note =
    "Its code is ready. It waits for the merge of “Add a photo to a plant”.";

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await wide();
    // This project reviews on GitHub, so nobody can choose the wait, and it says why.
    await visit("browser/tasks");
    await enter(inPlan("Change"));
    assert.deepEqual(await until.getByRole("option").allInnerTexts(), [
      "Its agent finishes",
      "Its code is ready",
      "Its pull request is merged",
    ]);
    assert(await wait.isDisabled());
    assert.match(
      await wait.getAttribute("title"),
      /^This project reviews on GitHub, so a step cannot wait for code/,
    );
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    // Once a bot reviews it in Ducky, a step can wait for code.
    await tabs.getByText("Workflow").click();
    const review = line("Review");
    if ((await toggle.getAttribute("aria-checked")) !== "true")
      await toggle.click();
    await review.open();
    await review.bot("Reviewer").click();
    assert.deepEqual(await review.chosen().allInnerTexts(), ["Reviewer"]);
    const where = review.choice("Where do the bots review?");
    await enter(where.value("In Ducky first"));
    await where.is("In Ducky first");
    await later(page.locator(".toast"), { state: "hidden" });
    await tabs.getByText("Tasks").click();
    await resize();
    await enter(inPlan("Change"));
    assert(await wait.isEnabled());
    assert.equal(await wait.getAttribute("title"), null);
    await until.selectOption("code");
    await second.scrollIntoViewIfNeeded();
    assert(await fits(dialog));
    await shot("change-" + size);
    await enter(button("Save changes"));
    await dialog.waitFor({ state: "hidden" });
    const row = card("Plan to approve").locator(".panel > ol > li").nth(1);
    await row.getByText("After step 1 is ready").waitFor();
    await row.scrollIntoViewIfNeeded();
    assert(await fits(map));
    await shot("proposed-" + size);

    // A task that started early, and whose pull request waits for a merge.
    await visit("plants/tasks");
    const early = card("Plan at work")
      .locator(".panel > ol > li")
      .filter({ hasText: "Show the photos of a plant in order" });
    await early.getByText("In review on this Mac").waitFor();
    await early.getByText(note).waitFor();
    await early.scrollIntoViewIfNeeded();
    assert(await fits(map));
    await shot("waits-" + size);
    await enter(early.locator(".task-title"));
    await dialog.getByText(note).first().waitFor();
    assert(await fits(dialog));
    await shot("task-" + size);
    const steps = await openLine(dialog, "Steps");
    await steps.getByText("Get the merged code").first().waitFor();
    assert(await fits(dialog));
    await shot("steps-" + size);
  }
});
