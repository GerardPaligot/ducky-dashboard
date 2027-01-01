import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf, readable, useTheme, viewsOf } from "./lib/views.mjs";
import { lessonTools, sizesOf } from "./lib/lessons.mjs";

const texts = "p, h2, h3, small, code, .status, button:enabled";

await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, tabs, narrow, wide } = demo;
  const { fits, shot } = demo;
  const { brought, learning, learn, card, rule, text } = lessonTools(demo);
  const { choose, inCard, tab, enter, focused, line } = lessonTools(demo);
  const workflow = async () => {
    await tab("Workflow");
    await line.open();
  };
  const { asked, opened, openCard, leaveCard, board } = lessonTools(demo);
  const area = areaViewsOf(demo);
  const goTo = (address) =>
    page.evaluate((value) => {
      location.hash = value;
    }, address);

  const begin = async (scene) => {
    await page.goto("about:blank");
    await page.goto(`${base}/?demo=${scene}#projects/plants`);
    await workflow();
  };

  // What each reviewer brought, in columns that add up, before the three of who was left out.
  await goTo("projects/plants");
  await tab("Results");
  const table = brought.getByRole("region", {
    name: "Comments of each reviewer",
  });
  await table.waitFor();
  const cells = await table
    .locator("tbody tr:not(.part-row)")
    .evaluateAll((rows) =>
      rows.map((row) => [...row.cells].map((cell) => cell.innerText.trim())),
    );
  assert.deepEqual(cells.map(([name]) => name.split("\n")[0]).sort(), [
    "Beetle",
    "Greenhouse panda",
    "Mole",
    "Rabbit",
    "Robin",
    "Squirrel",
    "Turtle",
    "Unknown bot",
  ]);
  for (const [name, , ...counts] of cells) {
    const [comments, ...fates] = counts.map(Number).slice(0, -3);
    assert(comments > 0 || name === "Squirrel", name);
    assert.equal(
      fates.reduce((sum, count) => sum + count, 0),
      comments,
      name,
    );
  }
  await brought.getByText("is not always useless").waitFor();
  await readable(brought, texts);
  await area("numbers", map, brought);
  // A phone moves the table in its own box, with the keyboard.
  await narrow();
  assert.equal(await fits(table), false);
  await table.focus();
  await page.keyboard.down("ArrowRight");
  await page.clock.runFor(500);
  await page.keyboard.up("ArrowRight");
  await page.waitForFunction(
    (el) => el.scrollLeft > 0,
    await table.elementHandle(),
  );
  await wide();
  const fixed = table
    .getByRole("row")
    .filter({ hasText: "Beetle" })
    .getByRole("button", { name: /Fixed/ });
  await enter(fixed);
  assert.equal(
    await brought
      .getByRole("list", { name: "Fixed" })
      .getByRole("listitem")
      .count(),
    Number(await fixed.innerText()),
  );
  await area("numbers-comments", map, brought);

  // One reads at a time, and the proposals wait first.
  await workflow();
  await learning.getByText("Decide about the proposals first").waitFor();
  assert(await learn.isDisabled());
  await learning.getByText("3 proposals for you").waitFor();
  await line.stateIs("3 proposals for you");
  const weekly = line.choice("When does it learn?");
  await weekly.is("When I ask");
  await weekly.value("Every week").focus();
  await page.keyboard.press("Space");
  await page.getByText("Demo · It learns every week").waitFor();
  await weekly.is("Every week");
  await readable(learning, texts);
  await area("learning", map, learning);

  // The board counts it once, and shows it over itself.
  await enter(board);
  const onBoard = map
    .locator(".board button")
    .filter({ hasText: "Rules from the reviews" });
  await onBoard.getByText("Rules to decide", { exact: true }).waitFor();
  assert.equal(await onBoard.count(), 1);
  await shot("board");
  await enter(onBoard);
  await opened();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await focused(onBoard);
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await page.keyboard.press("Control+k");
  await dialog.getByLabel("Search").fill("Rules from the reviews");
  await page.keyboard.press("Enter");
  await opened();

  // The panel has all that a decision needs.
  for (const part of [
    "3 to decide",
    "Add a test",
    "tests/dates.test.ts",
    /It would have avoided \d+ comments in \d+ pull requests\./,
    "You refused it before, and there is more about it now.",
    "Remove this rule",
    "It contradicts",
    "Accept or refuse each rule first.",
    "The rules that you refused stay refused.",
  ])
    await card.getByText(part).first().waitFor();
  const links = rule(1).getByRole("list", { name: "Comments" });
  assert.match(
    await links.getByRole("link").first().getAttribute("href"),
    /^https:\/\/github\.com\/example\/plants\/pull\/(\d+)#discussion_r\1\d+$/,
  );
  const few = await links.getByRole("link").count();
  await enter(rule(1).getByRole("button", { name: /^Show \d+ more$/ }));
  assert((await links.getByRole("link").count()) > few);
  assert(await inCard("Apply").isDisabled());
  await readable(card, texts);
  await area("card", card);
  await useTheme(page, "light");
  await readable(card, texts);
  await useTheme(page, "dark");

  // A text that is not saved stays, also on another tab.
  const mine = "Give each date in a test the zone UTC.";
  await text(1).fill(mine);
  await rule(1).getByText("Your text is saved when you accept").waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await tab("Tasks");
  await tab("Overview");
  await openCard();
  assert.equal(await text(1).inputValue(), mine);
  await text(1).fill("Read ~/notes/dates.md first.");
  await enter(choose("Accept", 1));
  await rule(1)
    .getByRole("alert")
    .getByText("a path of this computer")
    .waitFor();
  assert.equal(await text(1).inputValue(), "Read ~/notes/dates.md first.");
  await rule(1).getByText("To decide", { exact: true }).waitFor();
  await shot("leak");
  await text(1).fill(mine);
  await enter(choose("Accept", 1));
  await rule(1).getByText("Accepted", { exact: true }).waitFor();
  await focused(choose("Accept", 1));
  assert.equal(await rule(1).getByRole("alert").count(), 0);
  assert.equal(await text(1).inputValue(), mine);
  await card.getByText("2 to decide").waitFor();

  // Each decision can change, or be taken back.
  await enter(choose("Refuse", 2));
  await rule(2).getByText("Refused", { exact: true }).waitFor();
  await enter(choose("Accept", 3));
  await enter(choose("Accept", 3));
  await rule(3).getByText("To decide", { exact: true }).waitFor();
  await enter(choose("Accept", 3));
  await card.getByText("Ready to apply").waitFor();
  await enter(choose("Refuse", 1));
  await enter(choose("Refuse", 3));
  await card.getByText("All refused").waitFor();
  assert(await inCard("Apply").isDisabled());
  await enter(choose("Accept", 1));
  await enter(choose("Accept", 3));
  await card.getByText("Ready to apply").waitFor();
  await leaveCard();
  await asked.getByText("Rules to apply").waitFor();
  await openCard();

  // What is written later must be saved before.
  const better = mine + " A check finds the others.";
  await text(1).fill(better);
  await card.getByText("Save your text of rule 1 first.").waitFor();
  assert(await inCard("Apply").isDisabled());
  await shot("unsaved");
  await enter(card.getByRole("button", { name: "Save the text of rule 1" }));
  await card.getByText("Save your text of rule 1 first.").waitFor({
    state: "detached",
  });
  await area("decided", card);

  // The form says what starts, with the accepted rules only.
  await enter(inCard("Apply"));
  await dialog
    .getByRole("heading", { name: "Write the accepted rules" })
    .waitFor();
  await dialog.getByText("2 accepted rules").waitFor();
  const who = dialog.getByRole("group", { name: "Who writes the rules?" });
  await who.getByRole("radio", { name: /^Gardener/ }).check();
  const prompt = await demo.readPrompt();
  for (const part of [better, "liters", "tests/dates.test.ts", "never merge"])
    assert(prompt.includes(part), part);
  assert(!prompt.includes("Give each photo a text"));
  // Ducky merges the other work of this project, but never the rules.
  await dialog.getByText("Only you merge the rules").waitFor();
  assert.equal(await dialog.getByText("I merge this one myself").count(), 0);
  const steps = dialog.getByRole("list", { name: "Next steps" });
  assert.match(await steps.innerText(), /You\s+merge$/);
  await demo.adjust();
  await dialog.getByText("The rules cannot be planned for later.").waitFor();
  await dialog.locator(".launch-details > summary").click();
  await viewsOf(demo)("form");
  await button("Start Gardener").click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByText("Demo · An agent writes the rules").waitFor();
  // The panel does not come back, and nothing waits for the owner.
  await page.clock.runFor(1000);
  assert.equal(await dialog.count(), 0);
  assert.equal(await asked.count(), 0);
  await workflow();
  await learning.getByText("An agent writes the 2 accepted rules").waitFor();

  // Its agent stopped, so the rules wait for the owner before the next lesson.
  await learning.getByRole("button", { name: "Open its agent" }).click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await dialog.waitFor({ state: "hidden" });
  await begin("rules-left");
  await learning
    .getByText("The agent that wrote the 2 accepted rules ended")
    .waitFor();
  await learning.getByText("No pull request has the last rules.").waitFor();
  assert(await learn.isDisabled());
  await learning.getByRole("button", { name: "Close" }).waitFor();
  await area("left", map, learning);
  await enter(learning.getByRole("button", { name: /^Show the proposals/ }));
  await learning.getByText("3 proposals for you").waitFor();
  await focused(line.summary);
  await tab("Overview");
  await openCard();
  await card.getByText("Ready to apply").waitFor();
  assert.equal(await text(1).inputValue(), better);
  await enter(inCard("Apply"));
  await demo.pickBot("Gardener");
  await button("Start Gardener").click();
  await dialog.waitFor({ state: "hidden" });
  await workflow();
  await learning.getByText("An agent writes the 2 accepted rules").waitFor();
  await area("writing", map, learning);
  await begin("rules-written");
  await learning.getByText("#95 has the 2 accepted rules").waitFor();
  await area("written", map, learning);
  await learning.getByRole("button", { name: "Open #95" }).click();
  await dialog
    .getByRole("heading", { name: "Add the rules from the reviews" })
    .waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // The next one reads only what was merged since, and finds nothing.
  await enter(learn);
  await learning.getByText(/An agent reads \d merged pull requests/).waitFor();
  await focused(line.summary);
  await area("reading", map, learning);
  await begin("rules-none");
  await learning.getByText("Nothing was worth a rule").waitFor();
  await area("nothing", map, learning);
  await enter(learning.getByRole("button", { pressed: true }).last());
  await enter(learn);
  await learning
    .getByRole("alert")
    .getByText("No pull requests were merged since the last time.")
    .waitFor();
  await focused(learn);
  await area("refused", map, learning);

  // Without an Assistant nothing can start, and the page says what is missing.
  await goTo("projects/recipes");
  await workflow();
  await learning.getByText("This project has no Assistant.").waitFor();
  assert(await learn.isDisabled());
  assert(await weekly.value("Every week").isDisabled());
  await area("no-assistant", map, learning);
  await button("Create an Assistant").click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await tabs.count(), 1);
});

// The whole way with the keyboard, on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, fits, shot } = demo;
  const { card, rule, text, choose, inCard, enter } = lessonTools(demo);
  const { focused, asked, openCard, leaveCard, dropped } = lessonTools(demo);
  const { board, needs } = lessonTools(demo);
  const count = () => board.locator("code").innerText();
  for (const [size, resize] of sizesOf(demo)) {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/plants");
    await resize();
    await asked.getByText("3 rules to decide", { exact: true }).waitFor();
    assert(await fits(map));
    await shot("asked-" + size);
    const before = Number(await count());
    await openCard();
    assert(await fits(card));
    await shot("panel-" + size);

    // The cross only closes the panel, so the text is there the next time.
    const mine = "Give each date in a test the zone UTC.";
    await text(1).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(mine);
    await rule(1).getByText("Your text is saved when you accept").waitFor();
    await leaveCard();
    await asked.getByText("3 rules to decide", { exact: true }).waitFor();
    await openCard();
    assert.equal(await text(1).inputValue(), mine);
    await enter(choose("Accept", 1));
    await rule(1).getByText("Accepted", { exact: true }).waitFor();
    await leaveCard();
    await asked.getByText("2 of 3 rules to decide", { exact: true }).waitFor();

    // A form that starts nothing leads back to the panel.
    await openCard();
    await enter(choose("Refuse", 2));
    await enter(choose("Refuse", 3));
    await card.getByText("Ready to apply").waitFor();
    for (const cancel of [
      () => enter(button("Cancel")),
      () => page.keyboard.press("Escape"),
    ]) {
      await enter(inCard("Apply"));
      await dialog
        .getByRole("heading", { name: "Write the accepted rules" })
        .waitFor();
      assert.equal(await card.count(), 0);
      await cancel();
      await card.getByText("Ready to apply").waitFor();
      assert.equal(await dialog.count(), 1);
      assert.equal(await text(1).inputValue(), mine);
    }
    await shot("cancelled-" + size);

    // This one drops the proposals, so nothing asks the owner any more.
    await enter(inCard(dropped));
    await dialog.waitFor({ state: "detached" });
    await asked.waitFor({ state: "detached" });
    // The next key goes on from here, and not from the top of the page.
    await focused(needs);
    assert.equal(Number(await count()), before - 1);
    assert(await fits(map));
    await shot("dropped-" + size);
  }
});
