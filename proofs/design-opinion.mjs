import assert from "node:assert/strict";
import { opinionMessage } from "../shared/designs.ts";
import { proveDemo } from "./lib/demo.mjs";
import { said } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { viewsOf } from "./lib/views.mjs";
import { designTools } from "./lib/designs.mjs";
import { seePrompts } from "./lib/bots.mjs";

// The opinion of a teammate about a design.
await proveDemo(async (demo) => {
  const { page, dialog, button, mate, map, adjust, openLine } = demo;
  const { approves, focused, marks, panel, recipe } = designTools(demo);
  const views = viewsOf(demo);

  // The opinion of a teammate is below its design, and the owner can send it.
  const opinion = panel.getByRole("region", { name: "Second opinion" });
  const askFor = panel.getByRole("button", {
    name: "Ask for a second opinion",
  });
  const approve = button("Approve and start Cook");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // Here the owner chose to approve the designs.
  await approves("You");
  await map.getByText("Plan the meals of a week").click();
  await openLine("Design");
  await opinion.getByText("Critic", { exact: true }).waitFor();
  await opinion.getByText("Two readers can lose a meal.").waitFor();
  // One is enough for this version.
  assert.equal(await askFor.count(), 0);
  await approve.click({ trial: true });
  await opinion.getByRole("button", { name: "Copy the opinion" }).click();
  await page.getByText("Opinion copied").waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /^1\. \*\*Two readers can lose a meal\.\*\*/,
  );
  await later(page.locator(".toast"), { state: "hidden" });
  const inView = (at) =>
    at.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await inView(opinion);
  await views("opinion");
  // The owner sees the whole message first, and can still say no.
  const sending = opinion.getByRole("button", { name: "Send to Sage" });
  const confirm = opinion.getByRole("alertdialog", { name: "Send to Sage" });
  await sending.focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await confirm.locator("pre").innerText(),
    opinionMessage(
      "specs/plan-the-meals-of-a-week.md",
      "specs/plan-the-meals-of-a-week-opinion.md",
    ),
  );
  assert(await focused(confirm.getByRole("button", { name: "Cancel" })));
  await inView(confirm);
  await views("opinion-send");
  await page.keyboard.press("Enter");
  await confirm.waitFor({ state: "detached" });
  assert(await focused(sending));
  await sending.click();
  await confirm.getByRole("button", { name: "Send", exact: true }).dblclick();
  await opinion.getByText(/^Sent to Sage · /).waitFor();
  assert.equal(await sending.count(), 0);
  await panel.getByText("Changing the design", { exact: true }).waitFor();
  assert.equal(await approve.count(), 0);
  await recipe(38, "design-changed");
  await openLine("Design");
  await panel.getByText("Design to review", { exact: true }).waitFor();
  await panel.getByRole("heading", { name: "After the second" }).waitFor();
  await opinion
    .getByText("It is about an earlier version of the design.")
    .waitFor();
  await inView(opinion);
  await views("opinion-earlier");

  // The new version can get one too. Nothing starts before the click in the form.
  await askFor.click();
  await dialog.getByRole("heading", { name: "Plan the meals" }).waitFor();
  await dialog
    .getByText("recipes · example/recipes#38 · Second opinion about its design")
    .waitFor();
  await dialog.getByRole("group", { name: "Who challenges the" }).waitFor();
  assert(await mate("Critic").isChecked());
  assert.equal(await dialog.locator(".cards .mate").count(), 1);
  assert.equal(await dialog.getByRole("switch").count(), 0);
  await adjust();
  await dialog.getByText("It works in the worktree of the design.").waitFor();
  await dialog
    .getByText("A second opinion cannot be planned for later.")
    .waitFor();
  assert.equal(await dialog.getByText(/isolated worktree/).count(), 0);
  assert.equal(await dialog.getByLabel("Start later").count(), 0);
  await dialog.getByText("do not message the other agents of this").waitFor();
  await views("ask");
  await seePrompts(dialog);
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), ["Start"]);
  assert.deepEqual(
    [...new Set(await marks.allInnerTexts())],
    ["<file of the design>", "<file of the opinion>"],
  );
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design and the name of the file of the opinion.",
    )
    .waitFor();
  await views("ask-prompt");
  await button("Back").click();
  await button("Cancel").click();
  await opinion.getByText("earlier version of the design").waitFor();

  // From the overview too, the form returns to the design.
  await page.keyboard.press("Escape");
  await demo.openTask("Plan the meals of a week");
  await openLine("Design");
  await askFor.click();
  await button("Start Critic").dblclick();
  await panel.getByText("Getting a second opinion", { exact: true }).waitFor();
  await said(page, "Second opinion started");
  const wait =
    "You cannot approve the design while Critic works in its worktree.";
  await opinion.getByText(wait).waitFor();
  assert.equal(await approve.count(), 0);
  assert.equal(await askFor.count(), 0);
  await panel.getByRole("button", { name: "Stop here" }).waitFor();
  // The owner has nothing to do meanwhile.
  await page.keyboard.press("Escape");
  await demo.attention("recipes");
  const cardOf = (lane) =>
    demo.board
      .locator(":scope > div")
      .filter({ has: page.getByRole("heading", { name: lane }) })
      .getByText("Plan the meals of a week");
  await demo.board.getByText("#38 · Critic").waitFor();
  assert.equal(await cardOf(/^Needs you/).count(), 0);
  await demo.openTask("Plan the meals of a week");
  await openLine("Design");
  await opinion.getByRole("button", { name: "Stop Critic" }).click();
  await button("Confirm stop").click();
  await opinion.getByText("The teammate ended without an opinion.").waitFor();
  await approve.click({ trial: true });
  await askFor.click({ trial: true });
  await later(page.locator(".toast"), { state: "hidden" });
  await inView(opinion);
  await views("opinion-missing");
  // Without the opinion, the design starts its builder as before.
  await approve.click();
  await panel.getByText(/^Design approved/).waitFor();
  assert.equal(await opinion.count(), 0);
  console.log("a teammate challenges a design, and the owner still decides");
});
