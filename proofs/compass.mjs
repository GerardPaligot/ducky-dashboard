import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { contrast, useTheme } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The principles and the goals of a project, from the first click to the pull request, then
// the test. Everything is done with the keyboard.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, narrow, wide, fits, shot } = demo;
  const { area, enter, focused, named } = partsOf(demo);
  const title = "Principles and goals";
  const card = page.getByRole("dialog", { name: title, exact: true });
  const line = workflowIn(page).line(title);
  const inCard = (name) => card.getByRole("button", { name, exact: true });
  const item = (name) =>
    card.getByRole("region", { name: "Proposals" }).getByRole("listitem", {
      name,
      exact: true,
    });

  const readable = async (what) => {
    for (const target of await what
      .locator("p, h2, h3, h4, small, dt, dd, code, .status, button:enabled")
      .all())
      if (
        (await target.isVisible()) &&
        (await target.getAttribute("aria-disabled")) !== "true"
      )
        assert((await contrast(target)) >= 4.5, await target.innerText());
  };
  // Saves the dialog on a computer and a phone, where what a finger uses is large enough.
  const views = async (name) => {
    for (const theme of ["dark", "light"]) {
      await useTheme(page, theme);
      await readable(card);
      await shot(`${name}-${theme}`);
      await narrow();
      assert(await fits(card), name);
      for (const target of await card
        .locator(".compass button:visible:not(.explain, .inline-action)")
        .all()) {
        const { height } = await target.boundingBox();
        assert(height >= 40, `${await target.innerText()} ${height}`);
      }
      await shot(`${name}-mobile-${theme}`);
      await wide();
    }
    await useTheme(page, "dark");
  };
  const openCard = async () => {
    await line.open();
    await enter(line.area.getByRole("button", { name: /^Open the princ/ }));
    await card.waitFor();
  };

  // The two files, and the last test.
  await page.goto(base + "/?demo#projects/plants/workflow");
  await line.stateIs("When you ask");
  await openCard();
  await card
    .getByText("Named in 7 works, and you decided otherwise in 1.")
    .waitFor();
  await card.getByText("3 choices of the bots had no principle.").waitFor();
  await card.getByText("6 decisions are kept aside for a test.").waitFor();
  const result = card.getByRole("region", { name: "Test" });
  await result
    .getByText("4 like you, 1 different, 1 without a principle")
    .waitFor();
  await views("files");

  // One judgement.
  await enter(result.getByRole("button", { name: "The principle is wrong" }));
  await result.getByText("The next proposals correct it.").waitFor();

  // An agent proposes.
  await enter(inCard("Propose"));
  await card.getByText("An agent reads the project").waitFor();
  await later(card.getByText("3 to decide"));
  assert(await inCard("Apply").isDisabled());
  await card.getByText("Only one decision shows this.").waitFor();
  await enter(
    item("Ask less of the reader").getByText(/^From 2 decisions or comments/),
  );
  await card.getByText("Let the reader choose the hour. A garden").waitFor();
  await enter(item("Keep the app small").getByText("What the command printed"));
  await views("proposed");

  // Needs you leads to the same dialog.
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await line.stateIs("4 for you");
  await named("Overview").click();
  const asked = area("Needs you")
    .locator(".attention")
    .filter({ hasText: title });
  await asked.getByText("Principles to decide").waitFor();
  await enter(asked);
  await card.waitFor();

  // A goal with a number needs a target of the owner.
  const goal = item("Keep the app small");
  assert(await inCard("Accept Keep the app small").isDisabled());
  await goal.getByText("Write a target first").waitFor();
  const target = goal.getByLabel("Target");
  await target.focus();
  await page.keyboard.type("30 MB");
  // What is not saved stays, also after a closed dialog.
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await focused(asked);
  await enter(asked);
  assert.equal(await target.inputValue(), "30 MB");
  await enter(inCard("Accept Keep the app small"));
  await goal.getByText("Accepted", { exact: true }).waitFor();
  await goal.getByText("30 MB").waitFor();
  await focused(inCard("Accept Keep the app small"));

  // The owner changes the words of a principle. A private path is refused.
  const mine = item("Ask less of the reader");
  await enter(inCard("Change Ask less of the reader"));
  await mine.getByLabel("Cost").fill("See ~/notes/plants.md");
  await enter(inCard("Accept Ask less of the reader"));
  await mine.getByRole("alert").getByText("a path of this computer").waitFor();
  await mine.getByLabel("Cost").fill("Some readers want more choices");
  await shot("changed");
  await enter(inCard("Accept Ask less of the reader"));
  await mine.getByText("Some readers want more choices").waitFor();
  await enter(inCard("Refuse Never lose what the reader made"));
  await card.getByText("All decided").waitFor();

  // The order counts, and the focus stays on the line that moved.
  await enter(inCard("Move Ask less of the reader up"));
  const names = item(/./).locator("h4");
  await page.waitForFunction(
    () =>
      document
        .querySelector(".compass-proposal li h4")
        ?.textContent.startsWith("Ask less"),
    undefined,
  );
  assert.equal(await names.first().innerText(), "Ask less of the reader");
  await focused(inCard("Move Ask less of the reader up"));

  // A question, in the words of the owner or with one of the options.
  await enter(inCard("The plant that is late the longest"));
  await enter(inCard("Save the answer to question 1"));
  await card.getByText("You said").waitFor();
  await views("decided");

  // The test before the pull request, with two agents.
  await enter(inCard("Test what you accepted"));
  await card.getByText("An agent writes the situations").waitFor();
  await later(card.getByText("Another agent answers them"));
  await later(card.getByText("5 like you, 0 different, 1 without a principle"));
  await card.getByText("before the pull request").waitFor();

  // One agent writes the accepted lines, and only the owner merges.
  await enter(inCard("Apply"));
  await demo.pickBot("Gardener");
  await dialog
    .getByRole("group", { name: "Who writes the principles and goals?" })
    .waitFor();
  await dialog
    .getByText("only the principles and goals that you accepted")
    .waitFor();
  await dialog.getByText("Only you merge the principles and goals").waitFor();
  await shot("form");
  await enter(button("Start Gardener"));
  await dialog.waitFor({ state: "hidden" });
  await named("Workflow").click();
  await line.stateIs("An agent writes them");
  await openCard();
  await later(card.getByText(/^#96 has/));
  // Until the merge, the accepted lines can still be tested.
  await inCard("Test what you accepted").waitFor();
  await shot("written");
});
