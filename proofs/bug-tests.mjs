import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, shot, model } = demo;
  const { narrow, wide, fits } = demo;
  const views = viewsOf(demo);
  const tab = async (project, name) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + project);
    await tabs.getByText(name).click();
  };
  const row = (name) =>
    map.locator(".row.bot").filter({
      has: page.locator("b").getByText(name, { exact: true }),
    });
  const test = () => dialog.getByRole("tab", { name: "Test", exact: true });
  const notice = async (text) => {
    await page.locator(".toast").getByText(text).waitFor();
    await later(page.locator(".toast"), { state: "hidden" });
  };

  // Only a bot that reviews code without the product has the tab.
  await tab("browser", "Team");
  await row("Implementer").click();
  await dialog.getByRole("tab", { name: "Results" }).waitFor();
  assert.equal(await test().count(), 0);
  await page.keyboard.press("Escape");

  // What only a test does is no choice of the owner.
  await row("Release planner").click();
  const uses = dialog.locator(".uses");
  await uses.getByRole("listitem").first().waitFor();
  assert.equal(await uses.getByText("Review an old commit").count(), 0);
  await page.keyboard.press("Escape");

  // Known bugs come from pull requests, so a project without them has no test.
  await tab("clock", "Team");
  await row("Night watch").click();
  await dialog.getByRole("tab", { name: "Results" }).waitFor();
  assert.equal(await test().count(), 0);
  await page.keyboard.press("Escape");

  // The keyboard opens it.
  await tab("browser", "Team");
  await row("Reviewer").click();
  await dialog.getByRole("tab", { name: "Details" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const last = dialog.getByRole("region", { name: "Last test" });
  await last.waitFor();
  assert.deepEqual(
    await last
      .getByRole("row")
      .filter({ hasText: "Known bugs found" })
      .getByRole("cell")
      .allInnerTexts(),
    ["6 of 11", "9 of 11"],
  );
  assert.equal(await last.getByText("No clear difference").count(), 0);
  await last.getByText("Compare the versions, not this bot").waitFor();
  const only = last.getByRole("list", { name: "Found only with the change" });
  assert.equal(await only.getByRole("listitem").count(), 4);
  await only.getByText("Its text was removed.").waitFor();
  assert.equal(
    await only.getByRole("link").first().getAttribute("href"),
    "https://github.com/example/android/pull/8398#discussion_r83983",
  );
  await last.getByRole("heading", { name: "Left out 1" }).waitFor();
  // What an agent wrote is only text.
  await last
    .getByText("**Dark** is saved before the <b>choice</b> is confirmed.")
    .waitFor();
  await views("result");

  // The owner marks a finding, with the keyboard, and it is a known bug.
  const others = last.getByRole("list", { name: "Other findings" });
  const real = others.getByRole("button", { name: "It is a real bug" });
  const bugs = dialog.locator("details.known-bugs");
  assert.equal(await bugs.getAttribute("open"), null);
  await bugs.locator("summary").getByText("12 of 13 count").waitFor();
  await real.nth(1).focus();
  await page.keyboard.press("Enter");
  await notice("It is a known bug now");
  assert.equal(await real.nth(1).getAttribute("aria-pressed"), "true");
  assert(await real.nth(1).evaluate((el) => el === document.activeElement));
  await bugs.locator("summary").getByText("13 of 14 count").waitFor();

  // One can be taken out, and comes back.
  await bugs.locator("summary").click();
  await bugs.getByText("Ducky cannot read its commit now.").waitFor();
  await bugs
    .getByRole("button", { name: /^Take out/ })
    .first()
    .click();
  await notice("Bug taken out");
  await bugs.locator("summary").getByText("12 of 14 count").waitFor();
  await bugs.locator("summary").scrollIntoViewIfNeeded();
  await views("known-bugs");
  await bugs.getByRole("button", { name: /^Put back/ }).click();
  await notice("Bug put back");
  await bugs.locator("summary").click();

  // Before the click, the owner reads how many agents start and what they cost.
  const form = dialog.getByRole("region", { name: "New test" });
  const start = form.getByRole("button", { name: /^Start up to/ });
  await form.getByText("9 reviews and up to 9 comparisons start.").waitFor();
  assert.equal(await start.innerText(), "Start up to 18 agents");
  await form.getByRole("button", { name: "Compare with a change" }).click();
  await form
    .getByText(/^18 reviews and up to 9 comparisons.*about \$20\.16/)
    .waitFor();
  assert(await start.isDisabled());
  await form.getByText("Change the instructions or the model first.").waitFor();
  // The fields look like those of the form of a bot: as wide, and dim when they are off.
  const looks = (name) =>
    form.getByRole("combobox", { name, exact: true }).evaluate((el) => {
      const { color, width } = getComputedStyle(el);
      return { color, width, off: el.disabled };
    });
  const [account, provider, level] = await Promise.all(
    ["Account", "Provider", "Reasoning"].map(looks),
  );
  assert.equal(provider.width, account.width);
  assert.equal(level.off, true);
  assert.notEqual(level.color, account.color);
  await form.getByLabel("Pull requests").selectOption("3");
  await model.selectOption("demo-claude");
  await form.getByLabel("Instructions to test").fill("Read each line twice.");
  assert.equal(await start.innerText(), "Start up to 9 agents");
  await form.scrollIntoViewIfNeeded();
  await views("form");
  await start.click();
  const running = dialog.getByRole("region", { name: "Test that runs" });
  await running.getByText("0 of 3 pull requests compared").waitFor();
  assert.equal(await form.count(), 0);
  await running.scrollIntoViewIfNeeded();
  await shot("running-dark");
  // The page reads it again by itself.
  await later(running, { state: "hidden", within: 20000 });
  await last.getByText("No clear difference").waitFor();
  await views("no-difference");

  // Only this click changes the bot.
  await button("Save the change").click();
  await notice("Bot saved");
  await last.getByText("The bot has this change.").waitFor();
  await dialog.getByRole("tab", { name: "Details" }).click();
  await dialog
    .getByRole("tabpanel", { name: "Details" })
    .getByText("Read each line twice.")
    .waitFor();

  // After another change of the bot, the result is old and its change cannot be saved.
  await button("Change").click();
  await dialog.getByLabel("Instructions").fill("Read only the tests.");
  await button("Save bot").click();
  await dialog.waitFor({ state: "detached" });
  await row("Reviewer").click();
  await test().click();
  await last
    .getByText("The bot changed since, so this result is old.")
    .waitFor();
  await last.getByText("Test the change again before you save it.").waitFor();
  assert(await button("Save the change").isDisabled());
  await page.keyboard.press("Escape");

  // A project without enough known bugs says how many are missing.
  await tab("plants", "Team");
  await row("Beetle").click();
  await test().click();
  await dialog
    .getByText("A test needs 10 known bugs. 10 are missing.")
    .waitFor();
  assert.equal(await form.count(), 0);
  await page.keyboard.press("Escape");

  // A stop keeps what was compared, and a dropped change is not offered again.
  await tab("browser", "Team");
  await row("Reviewer").click();
  await test().click();
  await button("Drop it").click();
  await notice("Change dropped");
  await last.getByText("You dropped this change.").waitFor();
  assert.equal(await button("Save the change").count(), 0);
  await form.getByRole("button", { name: /^Start up to/ }).click();
  await running.getByRole("button", { name: "Stop" }).click();
  await last.getByText("You stopped it.").waitFor();
  await last.getByText("No pull request was compared.").waitFor();
  await page.keyboard.press("Escape");

  // A reviewer with the model of the Implementer says so, with an icon. This one has no
  // other model to choose.
  const review = workflowIn(page).line("Review");
  const same = review.area.locator(".same-model");
  const about = same.getByRole("button", { name: "About the same model" });
  const why = page.getByText(/^Two bots with the same model can miss/);
  await tab("songs", "Workflow");
  await review.open();
  await same.waitFor();
  assert.deepEqual(await same.allInnerTexts(), ["Same model as Drummer"]);
  await about.click();
  await why.waitFor();
  assert.equal(await button("Change the model").count(), 0);

  // Another one can be changed from there, and then says nothing any more.
  await tab("browser", "Workflow");
  await review.open();
  await review.bot("Optimizer").click();
  await same.getByText("Same model as Implementer").waitFor();
  assert.equal(await same.locator("> svg").count(), 1);
  await areaViewsOf(demo)("same-model", map, same);
  await about.focus();
  await page.keyboard.press("Enter");
  await why.waitFor();
  await button("Change the model").waitFor();
  await shot("same-model-why-dark");
  await narrow();
  assert(await fits(map));
  await shot("same-model-why-phone");
  await wide();
  if (!(await why.isVisible())) await about.click();
  await button("Change the model").focus();
  await page.keyboard.press("Enter");
  await model.selectOption("demo-fast");
  await button("Save bot").click();
  await dialog.waitFor({ state: "detached" });
  await same.waitFor({ state: "detached" });

  // Only the step where a bot judges the code says it.
  await tabs.getByText("Team").click();
  await row("Architect").click();
  await button("Change").click();
  await model.selectOption("demo-claude");
  await button("Save bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  await review.open();
  await review.bot("Architect").click();
  await same.getByText("Same model as Second opinion").waitFor();
  const design = workflowIn(page).line("Design");
  await design.open();
  await design.bot("Architect").click();
  await design.chosen().getByText("Architect").waitFor();
  assert.equal(await design.area.locator(".same-model").count(), 0);

  // The final check does.
  await tab("clock", "Workflow");
  const final = workflowIn(page).line("Final check");
  await final.open();
  await final.says("Same model as Clockmaker");
});
