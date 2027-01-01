import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { missed, tryAgain } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, readable, useTheme, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const parts = (demo) => {
  const { page, map } = demo;
  const { area, board, enter, focused, named } = partsOf(demo);
  const title = "Rules from the reviews";
  const card = page.getByRole("dialog", { name: title, exact: true });
  const opened = async () => {
    await card.waitFor();
    await page.waitForFunction(
      (el) => el.contains(document.activeElement),
      await card.elementHandle(),
    );
  };
  // What needs the owner, in the first tab.
  const asked = area("Needs you")
    .locator(".attention")
    .filter({ hasText: title });
  const cross = card.getByRole("button", { name: "Close", exact: true });
  const rule = (number) =>
    card.locator("ol > li").filter({
      has: page.getByLabel("Text of rule " + number),
    });
  return {
    brought: area("What the reviewers bring"),
    learning: area(title),
    // Its line in the workflow.
    line: workflowIn(page).line(title),
    learn: area(title).getByRole("button", {
      name: "Learn from the reviews",
    }),
    card,
    rule,
    text: (number) =>
      card.getByLabel("Text of rule " + number, { exact: true }),
    choose: (answer, number) =>
      card.getByRole("button", { name: `${answer} rule ${number}` }),
    inCard: (name) => card.getByRole("button", { name, exact: true }),
    tab: (name) => named(name).click(),
    enter,
    focused,
    asked,
    opened,
    // The panel, from the first tab. Its cross leads back to what opened it.
    async openCard() {
      await enter(asked);
      await opened();
    },
    async leaveCard() {
      await enter(cross);
      await card.waitFor({ state: "detached" });
      await focused(asked);
    },
    dropped: "Close the proposals",
    board,
    needs: map.getByRole("heading", { name: /^(Needs you|Nothing needs you)/ }),
  };
};

const texts = "p, h2, h3, small, code, .status, button:enabled";

await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, tabs } = demo;
  const { narrow, wide, fits, shot } = demo;
  const { brought, learning, learn, card, rule, text, choose } = parts(demo);
  const { inCard, tab, enter, focused, line } = parts(demo);
  const workflow = async () => {
    await tab("Workflow");
    await line.open();
  };
  const { asked, opened, openCard, leaveCard, board } = parts(demo);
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

const sizesOf = ({ wide, narrow }) => [
  ["wide", wide],
  ["phone", narrow],
];

// The whole way with the keyboard, on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, fits, shot } = demo;
  const { card, rule, text, choose, inCard, enter, focused } = parts(demo);
  const { asked, openCard, leaveCard, dropped, board, needs } = parts(demo);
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

// Outside the demo: what the page sends, and what it keeps when an answer is bad.
await prove(async (demo) => {
  const { page, base, map, nav, dialog, button, shot } = demo;
  const { brought, learning, learn, card, rule, text, choose } = parts(demo);
  const { inCard, tab, enter, focused, line } = parts(demo);
  const { asked, opened, openCard, leaveCard, dropped } = parts(demo);
  const { board, needs } = parts(demo);
  const { projectId, synthetic } = await answerProject(page);
  const assistant = bot("p1", "Helper", { kind: "assistant" });
  synthetic.bots = [bot("p1", "Builder"), assistant];
  synthetic.errors = {};
  const now = Date.now();
  const ago = (days) => new Date(now - days * 24 * 3600000).toISOString();
  const [one, two, three] = [1, 2, 3].map(() => crypto.randomUUID());
  const lesson = (state, more) => ({
    ...{ id: crypto.randomUUID(), projectId, createdAt: ago(1) },
    ...{ pulls: [], rules: [], state: { at: ago(1), ...state }, ...more },
  });
  const proposed = lesson(
    { kind: "proposed" },
    {
      pulls: [7, 8, 9].map((number) => ({ number, mergedAt: ago(2) })),
      rules: [
        {
          ...{ id: one, type: "add", how: "check", file: "lint.config.js" },
          text: "First rule.",
          comments: [7, 8, 9].map((pull) => ({ id: pull * 10, pull })),
        },
        ...[two, three].map((id) => ({
          ...{ id, type: "remove", file: "AGENTS.md", text: "Another rule." },
          reason: "Nobody needs it.",
        })),
      ],
    },
  );
  const say = (...list) => {
    synthetic.lessons = { list, weekly: [] };
  };
  const refresh = () => page.clock.runFor(16000);
  const sent = [];
  const answers = [];
  const accept = (route) => route.fulfill({ json: { ok: true } });
  const refuse = (error) => (route) =>
    route.fulfill({ status: 409, json: { error } });
  for (const path of ["lessons", "launch"])
    await page.route("**/api/" + path, (route) => {
      sent.push(route.request().postDataJSON());
      return answers.shift()(route);
    });
  const reviewer = crypto.randomUUID();
  const review = {
    ...{ id: reviewer, projectId, pull: 7, botId: synthetic.bots[0].id },
    ...{ waited: { place: 0, ci: 0, you: 0 }, asked: 0, use: "reviewer" },
    ...{ startedAt: ago(1), endedAt: ago(1), end: "finished", cost: {} },
  };
  await page.route("**/api/results*", (route) =>
    route.fulfill({
      json: {
        ...{ since: ago(6), repository: "example/android", steps: [review] },
        findings: [],
        ...{ pulls: [], works: [], checks: [], causes: [], workCauses: [] },
      },
    }),
  );
  const link = "#open/" + encodeURIComponent("Lessons:" + projectId);

  // A notification leads to the panel.
  say(proposed);
  await page.goto(base + "/" + link);
  await opened();
  assert.equal(new URL(page.url()).hash, "#projects/" + projectId);

  // What the owner wrote stays through a refresh, a reload and a refusal.
  const mine = "My own words.";
  await text(1).fill(mine);
  await refresh();
  assert.equal(await text(1).inputValue(), mine);
  await page.reload();
  await openCard();
  assert.equal(await text(1).inputValue(), mine);
  answers.push(refuse("Something else is wrong."));
  await enter(choose("Accept", 1));
  const alert = rule(1).getByRole("alert");
  await alert.getByText("Something else is wrong.").waitFor();
  await rule(1).getByText("To decide", { exact: true }).waitFor();
  assert.equal(await text(1).inputValue(), mine);
  // Nobody knows what became of this one.
  answers.push((route) => route.abort());
  await enter(choose("Accept", 1));
  await alert.getByText("Ducky gave no answer about").waitFor();
  assert.equal(await text(1).inputValue(), mine);
  await shot("no-answer");
  await page.reload();
  await openCard();
  assert.equal(await text(1).inputValue(), mine);
  const decide = (id, answer, words) => ({
    ...{ type: "decide", id: proposed.id, rule: id, answer },
    ...(words && { text: words }),
  });
  assert.deepEqual(
    sent.splice(0),
    [1, 2].map(() => decide(one, "accepted", mine)),
  );

  // Two quick decisions show at once, and go one after the other.
  const held = Promise.withResolvers();
  answers.push(async (route) => {
    await held.promise;
    return accept(route);
  }, accept);
  await enter(choose("Accept", 1));
  await enter(choose("Refuse", 2));
  await card.getByText("1 to decide").waitFor();
  assert.equal(sent.length, 1);
  // Meanwhile the owner goes on writing, and that is not lost either.
  await text(1).fill(mine + " And more.");
  const ready = structuredClone(proposed);
  Object.assign(ready.rules[0], { answer: "accepted", text: mine });
  Object.assign(ready.rules[1], { answer: "refused" });
  say(ready);
  held.resolve();
  await later(page.locator(".toast").getByText("Rule refused"));
  assert.deepEqual(sent.splice(0), [
    decide(one, "accepted", mine),
    // Without new words, the text on this page can be older than that of Ducky.
    decide(two, "refused"),
  ]);
  await refresh();
  assert.equal(await text(1).inputValue(), mine + " And more.");
  answers.push(accept);
  ready.rules[2].answer = "refused";
  await enter(choose("Refuse", 3));
  await card.getByText("Save your text of rule 1 first.").waitFor();
  assert(await inCard("Apply").isDisabled());
  await button("Undo the text of rule 1").click();
  assert.equal(await text(1).inputValue(), mine);
  sent.length = 0;

  // The launch names the proposals and no task. A refusal says why.
  await enter(inCard("Apply"));
  await demo.pickBot("Builder");
  answers.push(refuse("The rules changed."));
  await button("Start Builder").click();
  await missed(page).getByText("The rules changed.").waitFor();
  await tryAgain(page);
  const [{ lessons, taskId, plan, prompt }] = sent.splice(0);
  assert.deepEqual(
    [lessons, taskId, plan],
    [proposed.id, undefined, undefined],
  );
  assert(prompt.includes(mine) && !prompt.includes("Another rule."));
  // Another page took an answer back, so nothing can start.
  ready.rules[2].answer = undefined;
  await refresh();
  await dialog.getByText("Accept or refuse each rule first.").waitFor();
  assert(await button("Start Builder").isDisabled());
  await shot("form-refused");
  // The panel behind it has the same news.
  await page.keyboard.press("Escape");
  await card.getByText("1 to decide").waitFor();
  await leaveCard();

  // A stopped one needs the owner too, and closing it takes it away everywhere.
  const reason = "The agent ended without an answer that Ducky can read.";
  const countOf = async () => Number(await board.locator("code").innerText());
  for (const [size, resize] of sizesOf(demo)) {
    await resize();
    await page.reload();
    await board.waitFor();
    const stopped = lesson({ kind: "stopped", reason });
    say(stopped);
    await refresh();
    await asked.getByText("Learning stopped").waitFor();
    await asked.getByText(reason).waitFor();
    const before = await countOf();
    await openCard();
    await card.getByText(reason).waitFor();
    assert(await demo.fits(card));
    await shot("stopped-" + size);
    answers.push((route) => {
      say();
      return accept(route);
    });
    await enter(inCard(dropped));
    await card.waitFor({ state: "detached" });
    await asked.waitFor({ state: "detached" });
    // The next key goes on from here, and not from the top of the page.
    await focused(needs);
    assert.equal(await countOf(), before - 1);
    assert.deepEqual(sent.splice(0), [{ type: "close", id: stopped.id }]);

    // Another device closed the proposals while the panel was open here.
    say(proposed);
    await refresh();
    await openCard();
    await text(1).focus();
    // They applied it, or closed it.
    const launch = crypto.randomUUID();
    if (size === "phone") say();
    else say({ ...proposed, state: { kind: "applied", at: ago(1), launch } });
    await refresh();
    await card.getByText("Nothing to decide any more.").waitFor();
    assert.equal(await card.getByRole("textbox").count(), 0);
    assert.equal(await inCard(dropped).count(), 0);
    // The keyboard is still in the panel.
    await opened();
    assert(await demo.fits(card));
    await shot("gone-" + size);
    await enter(inCard("Close"));
    await card.waitFor({ state: "detached" });
    assert.equal(await asked.count(), 0);
    await focused(needs);
    assert.deepEqual(sent, []);

    // A late answer does not close what the owner opened meanwhile.
    say(lesson({ kind: "stopped", reason }));
    await refresh();
    await openCard();
    const late = new Promise((resolve) =>
      answers.push((route) => resolve(() => accept(route))),
    );
    await enter(inCard(dropped));
    const answerNow = await late;
    await leaveCard();
    await page.keyboard.press("Control+k");
    const search = dialog.getByLabel("Search");
    await search.waitFor();
    const answered = page.waitForResponse("**/api/lessons");
    await answerNow();
    await answered;
    await page.clock.runFor(1000);
    assert(await search.isVisible());
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "detached" });
    sent.length = 0;

    // A stopped one also says where to start again.
    say(lesson({ kind: "stopped", reason }));
    await refresh();
    await openCard();
    await enter(inCard("Open Workflow"));
    await card.waitFor({ state: "detached" });
    await line.stateIs("Stopped");
    await tab("Overview");
  }
  await demo.wide();

  // The weekly one waits with its reason. A choice that Ducky refused goes back.
  say(
    lesson(
      { kind: "waiting", note: "Codex is over its limit." },
      { weekly: true },
    ),
  );
  await refresh();
  // A notification says that it waits for its account, and leads to its state.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await page.evaluate((value) => {
    location.hash = value;
  }, link);
  await line.stateIs("Waits to start");
  await line.open();
  await learning.getByText("Codex is over its limit.").waitFor();
  assert.equal(new URL(page.url()).hash, `#projects/${projectId}/workflow`);
  assert.equal(await dialog.count(), 0);
  assert(await learn.isEnabled());
  await shot("waiting");
  await tab("Results");
  await brought.getByText(/Ducky counts since /).waitFor();
  await brought.getByRole("row").filter({ hasText: "Builder" }).waitFor();
  await tab("Workflow");
  await line.open();
  const weekly = line.choice("When does it learn?");
  answers.push(refuse("This project is not in Ducky any more."));
  await weekly.value("Every week").click();
  await learning
    .getByRole("alert")
    .getByText("This project is not in Ducky any more.")
    .waitFor();
  await weekly.is("When I ask");

  // The rules that nobody wrote. GitHub does not answer, then a pull request has them.
  const launchId = crypto.randomUUID();
  const written = lesson(
    { kind: "applied", launch: launchId },
    { rules: ready.rules },
  );
  synthetic.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: launchId, projectId, lessons: written.id, title: "Rules" },
        ...{ createdAt: ago(1), steps: [] },
        state: { kind: "stopped", step: "code", at: ago(1), reason: "Sample" },
      },
    ],
  };
  say(written);
  await refresh();
  const last = learning.getByRole("group", { name: "The last time" });
  await learning.getByText("No pull request has the last rules.").waitFor();
  assert(await learn.isDisabled());
  for (const error of [
    "Ducky could not check if a pull request has these rules.",
    "#7 has these rules already.",
  ]) {
    answers.push(refuse(error));
    await last.getByRole("button", { name: /^Show the proposals/ }).click();
    await last.getByRole("alert").getByText(error).waitFor();
  }
  await shot("reopen-refused");
  synthetic.workflows = undefined;

  // Only an agent that Ducky cannot see can be closed at work.
  const seen = {
    ...synthetic.agents[0],
    ...{ id: "learner", title: "Project rules", status: "running" },
  };
  const working = lesson({ kind: "working" }, { pulls: proposed.pulls });
  synthetic.assignments = [
    {
      ...{ requestId: working.id, projectId, profile: "lesson-finder" },
      ...{ orchestrator: "paseo", provider: "codex", status: "started" },
      ...{ agentId: seen.id, createdAt: ago(0) },
    },
  ];
  synthetic.agents.push(seen);
  say(working);
  await refresh();
  await last.getByRole("button", { name: "Open its agent" }).waitFor();
  const close = last.getByRole("button", { name: "Close" });
  assert.equal(await close.count(), 0);
  synthetic.errors = { paseo: "Paseo does not answer." };
  await refresh();
  answers.push(refuse("Its agent still works. Stop that agent first."));
  await close.click();
  await last.getByRole("alert").getByText("Its agent still works.").waitFor();
  await shot("unseen");
  synthetic.errors = {};
  say();
  await refresh();

  // Two clicks start one agent.
  sent.length = 0;
  const slow = Promise.withResolvers();
  answers.push(async (route) => {
    await slow.promise;
    return accept(route);
  });
  await learn.evaluate((el) => {
    el.click();
    el.click();
  });
  say(lesson({ kind: "working" }, { pulls: proposed.pulls }));
  slow.resolve();
  await learning.getByText("An agent reads 3 merged pull requests").waitFor();
  assert.deepEqual(sent, [{ type: "learn", projectId }]);

  // A project that has results but no bots any more still shows them.
  synthetic.bots = [];
  say();
  await refresh();
  await learning.getByText("This project has no Assistant.").waitFor();
  assert(await weekly.value("Every week").isDisabled());
  assert(await learn.isDisabled());
  await tab("Results");
  await brought.getByText("1", { exact: true }).first().waitFor();
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
});
