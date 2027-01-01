import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";
import { designTools } from "./lib/designs.mjs";

// The design of a task until its builder works.
await proveDemo(async (demo) => {
  const { page, dialog, button, map, shot, now, openLine, visit } = demo;
  const { approves, panel, recipe, sessions } = designTools(demo);
  const views = viewsOf(demo);

  // The Chief of Staff reads a design, and the owner need not wait.
  await recipe(38, "design-read");
  await openLine("Agents");
  const before = await sessions.count();
  await openLine("Design");
  await panel.getByText("Chief of Staff reads the design").waitFor();
  await panel.getByText("specs/plan-the-meals-of-a-week.md").waitFor();
  await panel.getByText("You need not wait for the Chief of").waitFor();
  await panel.getByText("Cook gets exactly this version.").waitFor();
  await button("Approve and start Cook").dblclick();
  await panel.getByText(/^Design approved/).waitFor();
  await now.getByText("Writing the code").waitFor();
  assert.equal(await sessions.count(), before + 1);
  console.log("one designer starts, then one builder, after one decision");

  // The task that waits is there once, and leads to its design.
  await visit("projects/recipes/board");
  const needs = demo.board.locator(":scope > div").filter({
    has: page.getByRole("heading", { name: /^Needs you/ }),
  });
  const waiting = needs
    .getByRole("button")
    .filter({ hasText: "Plan the meals of a week" });
  await waiting.getByText("Design to review").waitFor();
  assert.equal(await waiting.count(), 1);
  assert.equal(
    await needs
      .getByRole("button")
      .filter({ hasText: /what is left|from a photo/ })
      .count(),
    0,
  );
  await waiting.click();
  await button("Read the design").click();
  await panel.getByRole("heading", { name: "To decide" }).waitFor();
  assert.equal(await panel.getByText(/words\./).count(), 0);
  assert.equal(await panel.getByRole("textbox").count(), 0);
  await panel.getByRole("button", { name: "Copy the path" }).waitFor();
  // Nothing opens in a tool that the demo does not have.
  assert.equal(await panel.getByText(/^Open/).count(), 0);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.getByRole("button", { name: "Copy the text" }).click();
  await page.getByText("Design copied").waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /^Show one week at a time[\s\S]*\| Before \| After \|/,
  );
  await later(page.locator(".toast"), { state: "hidden" });
  await views("review");
  await useTheme(page, "dark");
  await button("Stop here").scrollIntoViewIfNeeded();
  await shot("review-end-dark");
  // The owner can also stop there.
  await button("Stop here").focus();
  await page.keyboard.press("Enter");
  await panel.getByText(/^Design stopped/).waitFor();
  assert.equal(await button("Approve and start Cook").count(), 0);
  await page.keyboard.press("Escape");
  await waiting.waitFor({ state: "detached" });
  await recipe(39);
  await openLine("Design");
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  await views("working");
  await recipe(40);
  await openLine("Design");
  await panel.getByText(/^Design approved/).waitFor();
  await panel.getByText("Read the approved design").click();
  await panel.getByText("One photo of the page must be enough.").waitFor();
  await views("approved");
  // Its question is on the design too. A decision of the owner ends it.
  await recipe(58);
  await openLine("Design");
  await panel.getByText("Needs you", { exact: true }).first().waitFor();
  // Its steps say where it waits.
  await panel
    .getByRole("listitem")
    .filter({ hasText: "Write the design" })
    .getByText("Needs you", { exact: true })
    .waitFor();
  await panel.getByText("Who says how hard a recipe is?").waitFor();
  await views("asks");
  await panel.getByRole("button", { name: "without a design" }).click();
  await now.getByText("Writing the code").waitFor();
  assert.equal(await dialog.getByText("Needs you").count(), 0);
  await openLine("Decisions");
  const history = dialog.getByRole("region", { name: "Blocked agents" });
  await history.getByText("No answer was sent").waitFor();
  await history.getByText("Write the design").waitFor();
  await views("asked-before");
  // Its panel is the same where its project is not on screen.
  await visit("overview");
  await demo.openTask("Import a recipe from a photo");
  await openLine("Design");
  await panel.getByText(/^Design approved/).waitFor();
  console.log(
    "the design is on its task while it works, waits and is approved",
  );

  // The Chief of Staff approves a design. The owner sees when and why, and the builder
  // starts without them.
  await recipe(38, "design-read");
  await openLine("Design");
  await panel.getByText("Chief of Staff reads the design").waitFor();
  const steps = panel.getByRole("list", { name: "Steps until the code" });
  assert.match(
    (await steps.innerText()).replace(/\s+/g, " "),
    /Write the design .*Sage.* Approve the design .*Chief of Staff.* Write the code .*Cook/,
  );
  await panel.getByText("Read the steps for the builder").click();
  await panel.getByRole("heading", { name: "Files" }).waitFor();
  await views("reads");
  await recipe(38, "design-approved");
  await openLine("Design");
  await panel.getByText(/^Design approved/).waitFor();
  await now.getByText("Writing the code").waitFor();
  const events = await openLine("History");
  await events.getByText("The Chief of Staff approved the design").waitFor();
  await events.getByText("It solves the task, and each step").waitFor();
  const done = await openLine("Steps");
  assert.match(
    (await done.innerText()).replace(/\s+/g, " "),
    /Write the design .*Sage.* Approve the design .*Chief of Staff.* Write the code .*Cook/,
  );
  await done.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await views("steps");
  // A task of the same workflow without a design says why.
  await recipe(50);
  const without = await openLine("Steps");
  await without.getByText("Without a design").waitFor();
  await without.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await views("without");
  // The owner has the last question, and can ask for changes.
  await approves("Chief of Staff");
  await map.getByText("Plan the meals of a week").click();
  await openLine("Design");
  await panel.getByText("Should a past week stay for eight").first().waitFor();
  await panel.getByText("The Chief of Staff suggests this.").waitFor();
  await panel.getByText("Ask for changes").click();
  const wish = panel.getByRole("textbox", { name: /^What should Sage change/ });
  assert(await button("Send to Sage").last().isDisabled());
  await wish.fill("Keep a past week for a year.");
  await wish.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await views("ask-changes");
  await button("Send to Sage").last().dblclick();
  await panel.getByText("Changing the design", { exact: true }).waitFor();
  console.log("the Chief of Staff approves a design, or the owner decides");
});
