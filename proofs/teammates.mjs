import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme, viewsOf } from "./lib/views.mjs";

const recipe = "projects/recipes/tasks/example%2Frecipes%2331";

// Who takes a task.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, narrow, wide } = demo;
  const { mate, pickBot, field, adjust, addBot, tabs, map } = demo;
  const views = viewsOf(demo);
  const open = async (task) => {
    await page.goto(base + "/?demo#" + task);
    await dialog.getByRole("button", { name: "New agent" }).click();
  };
  const details = dialog.locator(".launch-details");
  const line = details.locator("summary");
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const team = dialog.getByRole("switch", { name: "Then the team continues" });
  const known = dialog.getByRole("textbox", { name: /should know\?/ });

  await open(recipe);
  await dialog
    .getByRole("heading", { name: "Scale a recipe for more people" })
    .waitFor();
  await dialog.getByText("recipes · example/recipes#31").waitFor();
  assert.equal(await field("Task").count(), 0);
  assert.equal(await dialog.getByLabel(/^Pull request/).count(), 0);
  // Only the bots that can do it are there, and the owner chooses between them.
  const who = dialog.getByRole("group", { name: "Who takes this task?" });
  assert.equal(await who.getByRole("radio").count(), 2);
  assert.equal(await who.getByRole("radio", { checked: true }).count(), 0);
  assert(await button("Start agent").isDisabled());
  await dialog.getByText("Choose a teammate.", { exact: true }).waitFor();
  await views("nobody");

  // One key selects a teammate, and the arrows go to the next one.
  await mate("Cook").focus();
  await page.keyboard.press("Space");
  assert(await mate("Cook").isChecked());
  await page.keyboard.press("ArrowRight");
  assert(await mate("Swift").isChecked());
  await dialog.getByText("was signed out in Paseo").waitFor();
  await page.keyboard.press("ArrowLeft");
  assert(await mate("Cook").isChecked());
  await button("Start Cook").click({ trial: true });

  // Details opened for the account of Swift, and stays open until the owner closes it.
  await line.click();
  // The whole dialog fits, with Details closed.
  assert.equal(await details.evaluate((el) => el.open), false);
  const { height } = await dialog.boundingBox();
  assert(height <= 720, height + " pixels");
  assert.match(
    await line.innerText(),
    /Paseo · Codex · Default model · Starts now/,
  );
  assert.deepEqual(await steps.locator("li > small").allTextContents(), [
    "opens the pull request",
    "review",
    "fixes the findings",
    "merge",
  ]);
  await dialog.getByText("Untangler helps if there are conflicts.").waitFor();
  await dialog
    .getByText(
      "Reviews are posted as sample-owner, and everyone can read them.",
    )
    .waitFor();
  await views("cook");

  // On a phone, only the dialog scrolls to the button.
  await narrow();
  await button("Start Cook").scrollIntoViewIfNeeded();
  await button("Start Cook").click({ trial: true });
  assert.equal(await page.evaluate(() => scrollY), 0);
  await wide();

  // What differs from the bot is marked, also when Details is closed.
  assert.equal(await line.locator(".changed").count(), 0);
  await adjust();
  await dialog.getByText("These changes are for this time only.").waitFor();
  await field("Model").selectOption("demo-codex");
  await line.click();
  assert.equal(await details.evaluate((el) => el.open), false);
  assert.match(await line.locator(".changed").innerText(), /Codex demo/);
  await views("changed");

  // An account that is signed out opens Details by itself.
  await pickBot("Swift");
  await dialog.getByText("was signed out in Paseo").waitFor();
  assert(await details.evaluate((el) => el.open));
  assert(await button("Start Swift").isDisabled());
  await dialog.getByText("It has no account to use.").waitFor();
  await views("signed-out");
  await field("Account").selectOption("claude");
  await button("Start Swift").click({ trial: true });
  assert(await details.evaluate((el) => el.open));

  // A later start without its condition says why it waits.
  await pickBot("Cook");
  await dialog.getByLabel("Start later").check();
  assert(await button("Plan Cook").isDisabled());
  await dialog.getByText("Choose what the start waits for.").waitFor();
  await dialog.getByLabel("Start now").check();

  const colors = (area) =>
    area
      .locator(".bot-picture")
      .evaluateAll((all) => all.map((el) => getComputedStyle(el).color));
  await button("Cancel").click();
  await page.keyboard.press("Escape");

  // Each of the pictures has a color of its own.
  await page.goto(base + "/?demo#projects/notes");
  await tabs.getByText("Bots").click();
  await map.getByRole("button", { name: "New bot" }).click();
  for (const value of ["dark", "light"]) {
    await useTheme(page, value);
    const all = await colors(dialog.locator(".bot-pictures"));
    assert.equal(all.length, 14);
    assert.equal(new Set(all).size, 14);
    for (const picture of await dialog
      .locator(".bot-pictures .bot-picture")
      .all())
      assert((await contrast(picture)) >= 3);
  }
  await page.keyboard.press("Escape");

  // Without a bot, one card creates it. The form keeps what the owner wrote.
  await open("projects/notes/tasks/example%2Fnotes%2321");
  assert.equal(await dialog.getByRole("radio").count(), 0);
  await dialog.getByText("Create a bot first.").waitFor();
  await known.fill("Keep the links.");
  await views("no-bot");
  await addBot();
  assert(await mate("Implementer").isChecked());
  assert.equal(await known.inputValue(), "Keep the links.");
  assert.equal(await team.count(), 0);
  await button("Start Implementer").click({ trial: true });
  await button("Cancel").click();
  await page.keyboard.press("Escape");
});

// Many bots with long names, and one that has nothing to follow.
await prove(async (live) => {
  const { page, base, dialog, button, shot, narrow, fits } = live;
  const { synthetic, projectId } = await answerProject(page);
  const long = "A teammate whose name has as many letters as it can have, ";
  synthetic.bots = [
    ...Array.from({ length: 13 }, (_, i) => bot("p1", long + (i + 10))),
    bot("p1", "Helper", { job: "custom" }),
  ];
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await dialog.getByRole("button", { name: "New agent" }).click();
  const cards = dialog.locator(".cards .mate");
  assert.equal(await cards.count(), 14);
  const rows = async () =>
    new Set(
      await cards.evaluateAll((all) =>
        all.map((el) => el.getBoundingClientRect().top),
      ),
    ).size;
  assert.equal(await rows(), 5);
  await shot("many");
  await cards.first().click();
  await narrow();
  assert.equal(await rows(), 7);
  assert(await fits(dialog));
  for (const card of await cards.all()) assert(await fits(card));
  await button("Start " + long + "10").scrollIntoViewIfNeeded();
  await shot("many-mobile");
  // It needs the instructions that it does not have.
  await live.pickBot("Helper");
  const known = dialog.getByRole("textbox", {
    name: "Something Helper should know? Required",
  });
  assert(await button("Start Helper").isDisabled());
  await dialog.getByText("Write what it must do.").waitFor();
  await known.fill("Update the sample.");
  await button("Start Helper").click({ trial: true });
});
