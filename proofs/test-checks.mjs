import assert from "node:assert/strict";
import { profileOf } from "../shared/schema/profiles.ts";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The Tester that checks the tests of a change, from its choice in the workflow to its number
// in a task.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, now, button, field } = demo;
  const { pickBot, readPrompt, openLine, openMore, narrow, wide, fits } = demo;
  const views = areaViewsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const saved = async () => {
    await page.locator(".toast").getByText("Workflow saved").waitFor();
    // The page takes no other change of the workflow until then.
    await later(page.locator(".toast"), { state: "hidden" });
  };

  // The form explains both uses, each in one sentence.
  await visit("projects/browser/team");
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Tester" });
  const uses = dialog.getByRole("list", { name: "What Tester means" });
  assert.deepEqual(
    (await uses.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    ),
    ["tester", "test-checker"].map(
      (use) =>
        `${profileOf(use).use} on a pull request ${profileOf(use).description}`,
    ),
  );
  await views("form", dialog, uses);
  await dialog.getByLabel("Name").fill("Weevil");
  await button("Create bot").click();
  await map.locator(".row.bot").getByText("Weevil", { exact: true }).waitFor();

  // In the workflow, a Tester tests the change until the owner says something else.
  await tabs.getByText("Workflow").click();
  const reviewing = workflowIn(page).line("Review");
  await reviewing.open();
  for (const name of ["Tester", "Weevil"]) {
    await reviewing.bot(name).click();
    await saved();
  }
  const does = (name) => {
    const area = map.getByRole("region", { name: `What ${name} does` });
    return {
      area,
      ...workflowIn(page).choice("What does it do?", area),
    };
  };
  // A bot with a single review has nothing to choose.
  assert.equal(await does("Reviewer").area.count(), 0);
  await does("Weevil").is("Test the change");
  await does("Weevil").value("Check the tests").focus();
  await page.keyboard.press("Enter");
  await saved();
  await does("Weevil").is("Check the tests");
  await does("Weevil")
    .area.getByText(profileOf("test-checker").description, { exact: true })
    .waitFor();
  // The other one keeps its use, and both have their rule.
  await does("Tester").is("Test the change");
  await reviewing.rule("Weevil").getByText("Always").waitFor();
  await views("workflow", map, does("Weevil").area);
  // On a phone too.
  await narrow();
  await does("Weevil").value("Test the change").focus();
  await page.keyboard.press("Enter");
  await saved();
  await does("Weevil").is("Test the change");
  await does("Weevil").value("Check the tests").click();
  await saved();
  await does("Weevil").is("Check the tests");
  assert(await fits(map));
  await wide();

  // Its button on a pull request. The method comes before the words of the bot.
  await visit("projects/browser/tasks/1000");
  await openMore();
  await button("Check tests").first().focus();
  await page.keyboard.press("Enter");
  await pickBot("Tester");
  await dialog
    .getByText("Browser · #8431 · Tester · Check the tests", { exact: true })
    .waitFor();
  assert.match(
    await readPrompt(),
    /pull\/8431 at a{40}[\s\S]*add small bugs to the changed lines[\s\S]*You may publish one review[\s\S]*If the tests could not be checked/,
  );

  // The step of a task shows the number, and the report has each bug.
  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();
    await visit(
      `projects/plants/tasks/${encodeURIComponent("example/plants#100")}`,
    );
    await now.waitFor();
    await openLine("Steps");
    const steps = dialog.getByRole("region", { name: "Steps", exact: true });
    const step = steps.locator("ol > li").filter({ hasText: "Weevil" });
    await step.getByText("Weevil · Check the tests").waitFor();
    const number = step.getByText("8 of 10 bugs caught", { exact: true });
    await number.waitFor();
    // Two bugs passed every test, so it does not look like a success.
    assert.match(await number.getAttribute("class"), /waiting/);
    assert(await fits(dialog), size);
    await views("step-" + size, dialog, step);
    await resize();
    await openLine("Reports");
    const reports = dialog.getByRole("region", {
      name: "Reports",
      exact: true,
    });
    const row = reports.getByRole("listitem").filter({ hasText: "Weevil" });
    await row.getByText("8 of 10 bugs caught", { exact: true }).waitFor();
    await row.locator("summary").first().focus();
    await page.keyboard.press("Enter");
    await row.getByText("An old link is refused").waitFor();
    assert.equal(
      await row.getByText("No test failed", { exact: true }).count(),
      2,
    );
    assert(await fits(dialog), size);
    await views("report-" + size, dialog, row);
    await resize();
  }
  console.log("a Tester can check the tests, and the task shows the number");
});
