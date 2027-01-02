import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, said } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// The task with its costs and its results open.
const taskAt = (project, id) =>
  `projects/${project}/tasks/${encodeURIComponent(id)}/costs`;

const parts = ({ page, map, dialog }) => ({
  table: map.getByRole("region", { name: "Results of the reviewers" }),
  work: map.getByRole("region", { name: "How the work goes" }),
  results: dialog.getByRole("region", { name: "Results", exact: true }),
  caused: dialog.getByRole("region", { name: "Caused by" }),
  goTo: (address) =>
    page.evaluate((value) => {
      location.hash = value;
    }, address),
  async close() {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  },
});

// The rows of the reviewers of a project, by the name of the bot.
const rowsOf = (page, table) => ({
  row: (name) =>
    table.locator("tr.reviewer").filter({
      has: page.getByRole("button", { name, exact: true }),
    }),
  // The rows under it, until the next reviewer.
  under: (name) =>
    table.locator("tr.reviewer").evaluateAll((rows, name) => {
      let at = rows.find((r) => r.querySelector("button").innerText === name);
      const found = [];
      while ((at = at.nextElementSibling)?.matches(":not(.reviewer, .few)"))
        found.push(at.querySelector("ul")?.ariaLabel ?? at.innerText);
      return found;
    }, name),
});

// No number is cut, and nothing moves sideways.
const whole = async (page, table) => {
  assert.deepEqual(
    await table.locator("table").evaluate((el) => {
      const inside = (part, area) =>
        part.right <= area.right + 0.5 && part.left >= area.left - 0.5;
      const cells = [...el.querySelectorAll("tbody :is(th, td)")];
      return [document.documentElement, el, ...cells]
        .filter(
          (at) =>
            at.scrollWidth > at.clientWidth ||
            [...at.querySelectorAll("tbody button, small, b, td > div")].some(
              (part) =>
                part.scrollWidth > part.clientWidth + 1 ||
                !inside(
                  part.getBoundingClientRect(),
                  at.getBoundingClientRect(),
                ),
            ),
        )
        .map((at) => at.innerText);
    }),
    [],
    `at ${page.viewportSize().width}`,
  );
};

// What each bot costs and brings: its line, its details and the project say the same.
await proveDemo(async (demo) => {
  const { page, map, dialog, tabs, narrow, wide, fits, shot } = demo;
  const { goTo, close } = parts(demo);
  const views = areaViewsOf(demo);
  const lines = map.locator(".row.bot");
  const line = (name) =>
    lines.filter({ has: page.locator("b").getByText(name, { exact: true }) });
  const costs = lines.locator(".bot-cost");
  const names = () => lines.locator("b").allInnerTexts();
  const amount = (text) => Number(/\$([\d.]+)/.exec(text)?.[1] ?? -1);

  await goTo("projects/plants/team");
  await costs.first().waitFor();
  for (const [name, wanted] of Object.entries({
    Gardener:
      /\d+ merged pull requests · \$[\d.]+ for each\s[^]*At least \$[\d.]+$/,
    Beetle: /\d+ real bugs in \d+ reviewed pull requests · \$[\d.]+ for each\s/,
    Rabbit:
      /No real bug in \d+ reviewed pull requests · \d+ small improvements · 1 missing test\s/,
    "Chief of Staff": /\d+ final checks, \d+ decided alone\s/,
    Assistant: /Worked \d+ times · \$[\d.]+ for each\s/,
    Heron: /Not used$/,
  }))
    assert.match(await line(name).innerText(), wanted);
  assert.doesNotMatch(await line("Rabbit").innerText(), /for each/);
  assert.doesNotMatch(await line("Heron").innerText(), /\$/);
  // It was deleted, so it is only in the results.
  assert.equal(await line("Mole").count(), 0);
  await map.getByText("The cost for each result has only").waitFor();
  const byName = await names();
  assert.deepEqual(
    byName,
    byName.toSorted((a, b) => a.localeCompare(b)),
  );
  await views("team", map, lines);

  // The keyboard sorts by cost. Those that did not work are the last ones.
  const sort = map
    .getByRole("group", { name: "Sort by" })
    .getByRole("button", { name: "Cost" });
  await sort.focus();
  await page.keyboard.press("Enter");
  assert.equal(await sort.getAttribute("aria-pressed"), "true");
  const sorted = (await costs.allInnerTexts()).map(amount);
  assert.deepEqual(
    sorted,
    sorted.toSorted((a, b) => b - a),
  );
  assert.deepEqual((await names()).slice(-1), ["Heron"]);
  await shot("team-by-cost");

  // The details start with the same cost, and lead to the tab with all the results.
  const summary = dialog.getByRole("region", { name: "Last 30 days" });
  const fact = (name) =>
    summary.locator("dl > div").filter({
      has: page.getByText(name, { exact: true }),
    });
  const cost = await line("Beetle").locator(".bot-cost").innerText();
  await line("Beetle").focus();
  await page.keyboard.press("Enter");
  await fact("Cost").waitFor();
  assert((await fact("Cost").innerText()).includes(cost));
  assert.match(
    await fact("Cost for each real bug").innerText(),
    /\$[\d.]+\s+\$[\d.]+ (more|less) than before$/,
  );
  await summary.getByText("An estimate at the price of the API").waitFor();
  await views("bot-summary", dialog, summary);
  await summary.getByRole("button", { name: "See all results" }).focus();
  await page.keyboard.press("Enter");
  const tab = dialog.getByRole("tab", { name: "Results" });
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  assert(await tab.evaluate((el) => el === document.activeElement));
  await dialog.getByText(/^\d+ reviewed pull requests/).waitFor();
  assert((await dialog.innerText()).includes(cost));
  await close();
  for (const [name, text] of [
    ["Heron", "Not used"],
    ["Rabbit", "None yet"],
    ["Turtle", "Not enough data"],
  ]) {
    await line(name).click();
    await summary.getByText(text).first().waitFor();
    await shot("bot-summary-" + name.toLowerCase());
    await close();
  }

  // A conversation has a cost and no result, so both places say the cost.
  await line("Assistant").click();
  const talk = await fact("Cost").locator("dd").first().innerText();
  await summary.getByRole("button", { name: "See all results" }).click();
  await dialog.getByText("Nothing is recorded for this choice.").waitFor();
  const panel = dialog.getByRole("tabpanel", { name: "Results" });
  assert.match(await panel.innerText(), /Cost\s+\$[\d.]+/);
  assert((await panel.innerText()).includes(talk));
  await views("bot-talk", dialog);
  await close();

  // The project has the same cost, and one choice of the days for all of it.
  await tabs.getByRole("button", { name: "Results" }).click();
  const area = (name) => map.getByRole("region", { name, exact: true });
  const own = area("Costs").getByRole("listitem").filter({ hasText: "Beetle" });
  await own.waitFor();
  assert((await own.innerText()).includes(cost));
  // The bot that was deleted stays here.
  await area("Costs").getByText("Mole").first().waitFor();
  await area("What the reviewers bring").getByText("Mole").waitFor();
  const steps = area("Steps of the workflow");
  assert.deepEqual(await steps.getByRole("rowheader").allInnerTexts(), [
    ...["Write the code", "Review it", "Fix the findings", "Final check"],
    "Fix the conflicts",
  ]);
  assert.match(
    await steps.getByRole("row").filter({ hasText: "Review it" }).innerText(),
    /At least \$/,
  );
  const chief = area("The Chief of Staff");
  const text = await chief.innerText();
  const [all, merge, back, asked, ask, open, answered] = [
    ...[/(\d+) final checks/, /Merge\s+(\d+)/, /Send back\s+(\d+)/],
    ...[/Ask a reviewer\s+(\d+)/, /Ask you\s+(\d+)/, /No answer\s+(\d+)/],
    /Decided without you\s+\d+ of (\d+)/,
  ].map((find) => Number(find.exec(text)[1]));
  assert.equal(merge + back + asked + ask + open, all);
  assert.equal(answered, all - open);
  assert.match(text, /You answered \d+ of these with a merge and no change/);
  assert.match(text, /Tasks merged without you\s+\d+/);
  await views("workflow", map, steps);
  await views("chief", map, chief);
  const areas = [
    ...["How the work goes", "The workflow", "The Chief of Staff", "Costs"],
    "What the reviewers bring",
  ];
  const read = () => Promise.all(areas.map((name) => area(name).innerText()));
  const month = await read();
  const week = map.getByRole("button", { name: "Last 7 days" });
  await week.focus();
  await page.keyboard.press("Enter");
  assert.equal(await week.getAttribute("aria-pressed"), "true");
  const seven = await read();
  for (const [i, name] of areas.entries())
    assert.notEqual(seven[i], month[i], name);
  assert.match(seven[0], /Not enough data/);
  assert.doesNotMatch(seven.join(), /NaN|Invalid|undefined/);
  // The last column of the table is there for the arrow keys on a phone.
  await narrow();
  assert.equal(await fits(steps), false);
  await steps.focus();
  await page.keyboard.down("ArrowRight");
  await page.clock.runFor(500);
  await page.keyboard.up("ArrowRight");
  await page.waitForFunction(
    (el) => el.scrollLeft > 0,
    await steps.elementHandle(),
  );
  assert(await fits(map));
  await shot("workflow-moved-phone");
  await wide();
});

// The bots: the table, the file and the panel of one.
await proveDemo(async (demo) => {
  const { page, map, dialog, tabs, narrow, wide, fits, shot } = demo;
  const { table, goTo, close } = parts(demo);
  const views = areaViewsOf(demo);
  const period = (area, name) => area.getByRole("button", { name });

  await goTo("projects/plants");
  await tabs.getByRole("button", { name: "Team" }).click();
  const { row, under } = rowsOf(page, table);
  const names = () => table.locator("tr.reviewer th button").allInnerTexts();
  const cell = (name, at) => row(name).getByRole("cell").nth(at);
  const [finds, alone, cost] = [0, 1, 2];
  const count = (text, name) =>
    table.getByRole("button", { name: `${text}, ${name}`, exact: true });
  await row("Beetle").waitFor();
  await table.getByText("Reading…").first().waitFor({ state: "detached" });

  // The most real bugs first. Those that cannot be compared are after one title.
  assert.deepEqual(await names(), [
    ...["Beetle", "Robin", "Squirrel"],
    ...["Greenhouse panda", "Turtle", "Mole", "Rabbit"],
  ]);
  const title = table.getByRole("rowheader", { name: "Not enough data" });
  assert.equal(await table.getByText("Not enough data").count(), 1);
  assert.equal(
    await title.evaluate(
      (el) =>
        el.closest("tr").nextElementSibling.querySelector("button").innerText,
    ),
    "Greenhouse panda",
  );
  assert.deepEqual(await table.getByRole("columnheader").allInnerTexts(), [
    ...["Reviewer", "What it found", "Only this bot", "Cost"],
  ]);
  assert.deepEqual(
    await table
      .getByRole("list", { name: "Colors of the bars" })
      .getByRole("listitem")
      .allInnerTexts(),
    [
      ...["Real bug", "Missing test", "Small improvement", "No value"],
      "Not judged",
    ],
  );

  // Each part of a row, without what is zero.
  const buttons = (area) =>
    area
      .getByRole("button")
      .evaluateAll((all) => all.map((el) => el.ariaLabel ?? el.innerText));
  assert.match(
    await row("Robin").getByRole("rowheader").innerText(),
    /^Robin\s+26 pull requests$/,
  );
  assert.deepEqual(await buttons(cell("Robin", finds)), [
    ...["4 real bugs, Robin", "7 missing tests, Robin"],
    ...["4 small improvements, Robin", "4 of no value, Robin"],
  ]);
  assert.deepEqual(await buttons(cell("Rabbit", finds)), [
    ...["1 missing test, Rabbit", "2 small improvements, Rabbit"],
    "1 of no value, Rabbit",
  ]);
  assert.deepEqual(await buttons(cell("Robin", alone)), [
    "16 of 19, only this bot, Robin",
  ]);
  // Nobody could read what one of its reviews used.
  assert.match(
    await cell("Robin", cost).innerText(),
    /^At least \$[\d.]+\s+At least \$[\d.]+ for each real bug$/,
  );
  assert.match(
    await cell("Rabbit", cost).innerText(),
    /^\$[\d.]+\s+No real bug$/,
  );
  assert.match(
    await cell("Greenhouse panda", cost).innerText(),
    /^Unknown\s+Unknown for each real bug$/,
  );
  assert.equal(await cell("Squirrel", finds).innerText(), "Nothing found");
  assert.equal(await cell("Squirrel", alone).innerText(), "–");
  assert.equal(await row("Squirrel").locator(".found-bar").count(), 0);
  assert.doesNotMatch(
    await table.innerText(),
    /%|NaN|Invalid|Not known|Unknown bot|(^|\s)0 /,
  );

  // What needs attention, only where there is something.
  const attention = (name) =>
    row(name).locator("xpath=following-sibling::tr[1]").getByRole("cell");
  assert.deepEqual(await buttons(attention("Robin")), [
    ...["2 refused, Robin", "1 left open, Robin"],
    ...["1 closed without an answer, Robin", "5 not judged, Robin"],
  ]);
  assert.match(
    await attention("Squirrel").innerText(),
    /^1 problem found after a merge/,
  );
  for (const [name, lines] of Object.entries({ Robin: 1, Mole: 0, Rabbit: 0 }))
    assert.equal((await under(name)).length, lines, name);

  // One scale for all the bars, which have a part for each number.
  const scales = await table.locator("tr.reviewer").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const parts = [...row.querySelectorAll(".found-bar > *")];
      if (!parts.length) return [];
      const numbers = [
        ...row.querySelectorAll("td:nth-child(2) button"),
        ...(row.nextElementSibling?.matches(".remarks")
          ? row.nextElementSibling.querySelectorAll("button")
          : []),
      ]
        .map((el) => el.innerText)
        .filter((text) => !/refused|open|closed/.test(text))
        .map(parseFloat);
      if (numbers.length !== parts.length) throw new Error(row.innerText);
      const { width } = row.querySelector(".found-bar").getBoundingClientRect();
      return parts.map(
        (el, i) => el.getBoundingClientRect().width / width / numbers[i],
      );
    }),
  );
  // Robin found the most, and its 24 findings fill the bar.
  assert(scales.length > 20);
  for (const scale of scales) assert(Math.abs(scale - 1 / 24) < 0.001, scale);
  await views("table", map, table.getByRole("table"));

  // The whole table is there on each screen. A phone shows the names of the parts once.
  for (const width of [1440, 1024, 800, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await whole(page, table);
    if (width === 1024) {
      await table.evaluate((el) => el.scrollIntoView());
      await shot("table-1024");
    }
  }
  // A finger has the same room for a name as for a number.
  const name = row("Beetle").getByRole("rowheader").getByRole("button");
  assert((await name.boundingBox()).height >= 34);
  await cell("Beetle", cost).getByText("Cost", { exact: true }).waitFor();
  assert.equal(
    await table.getByRole("columnheader", { name: "Cost" }).count(),
    1,
  );
  assert.equal(
    await table.getByRole("cell", { name: /What it found/ }).count(),
    0,
  );
  await wide();

  // A number opens its findings under its row, with the keyboard. One list at a time.
  const lists = table.locator(".finding-list > ul");
  const toggle = async (button) => {
    await button.focus();
    await page.keyboard.press("Enter");
  };
  const opens = async (button, name, kind, size) => {
    await toggle(button);
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await lists.count(), 1);
    assert.equal((await under(name)).at(-1), kind);
    assert.equal(await lists.getByRole("listitem").count(), size);
  };
  await opens(count("7 missing tests", "Robin"), "Robin", "Missing test", 7);
  await whole(page, table);
  await views("table-open", map, table.getByRole("table"), lists);
  await narrow();
  await whole(page, table);
  await wide();
  await opens(
    count("16 of 19, only this bot", "Robin"),
    "Robin",
    "Only this bot",
    16,
  );
  assert.equal(
    await count("7 missing tests", "Robin").getAttribute("aria-expanded"),
    "false",
  );
  await opens(count("5 not judged", "Robin"), "Robin", "Not judged", 5);
  await opens(count("2 refused", "Turtle"), "Turtle", "Refused", 2);
  // One without a line for the attention.
  await opens(count("2 real bugs", "Mole"), "Mole", "Real bug", 2);
  await toggle(count("2 real bugs", "Mole"));
  assert.equal(await lists.count(), 0);

  // A part of the bar does the same as its number.
  const part = row("Beetle").locator(".found-bar .bug");
  await part.click();
  assert.deepEqual((await under("Beetle")).at(-1), "Real bug");
  assert.equal(await lists.getByRole("listitem").count(), 6);
  await part.click();
  assert.equal(await lists.count(), 0);

  // The findings that nobody signed are in a sentence, and open under it.
  const orphans = table.getByRole("button", { name: "4 findings" });
  await table.getByText("4 findings have no known bot.").waitFor();
  await toggle(orphans);
  assert.equal(await orphans.getAttribute("aria-expanded"), "true");
  const list = table.getByRole("list", { name: "No known bot" });
  assert.equal(await list.getByRole("listitem").count(), 4);
  await views("table-findings", map, list);
  await toggle(orphans);
  assert.equal(await list.count(), 0);
  assert.equal(
    await table
      .getByRole("link", { name: "What these numbers mean" })
      .getAttribute("href"),
    "https://github.com/GerardPaligot/ducky-dashboard/blob/HEAD/docs/guide.md#compare-the-reviewers-of-a-project",
  );

  // A bot that was deleted keeps its results, and a longer period has enough of them.
  await period(table, "Last 90 days").focus();
  await page.keyboard.press("Enter");
  await row("Mole").getByText("32 pull requests").waitFor();
  assert.deepEqual((await names()).slice(-2), ["Greenhouse panda", "Rabbit"]);
  await row("Mole").getByRole("button", { name: "Mole", exact: true }).click();
  await dialog.getByText("This bot was deleted. Its results stay.").waitFor();
  await period(dialog, "Everything").click();
  await dialog.getByText("32 reviewed pull requests").waitFor();
  await views("deleted-bot", dialog);
  await close();

  // The file has a line for each record, and no text of a finding.
  const wanted = page.waitForEvent("download");
  await table.getByRole("button", { name: "Export CSV" }).click();
  const file = await wanted;
  assert.equal(file.suggestedFilename(), "results-plants.csv");
  const lines = (await readFile(await file.path(), "utf8")).split("\r\n");
  assert.match(lines[0], /^record,id,bot,/);
  for (const record of ["step", "finding", "pull", "task", "problem"])
    assert(
      lines.some((line) => line.startsWith(record + ",")),
      record,
    );
  assert(lines.some((l) => l.startsWith("finding,") && l.includes(",Mole,")));

  // The panel of a bot, with the keyboard.
  await row("Beetle")
    .getByRole("button", { name: "Beetle", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const tab = (name) => dialog.getByRole("tab", { name });
  const reviewed = dialog.getByText(/^\d+ reviewed pull requests/);
  await reviewed.waitFor();
  assert.equal(await tab("Results").getAttribute("aria-selected"), "true");
  await tab("Results").focus();
  await page.keyboard.press("ArrowLeft");
  await dialog.getByRole("button", { name: "Change" }).waitFor();
  await page.keyboard.press("ArrowRight");
  const month = await reviewed.innerText();
  await views("bot", dialog);
  const bugs = dialog.getByRole("button", { name: /^\d+, Real bug$/ });
  const found = dialog.getByRole("list", { name: "Real bug" });
  await bugs.focus();
  await page.keyboard.press("Enter");
  assert.equal(
    await found.getByRole("listitem").count(),
    Number(await bugs.innerText()),
  );
  const link = found.getByRole("link").first();
  assert.equal(
    await link.getAttribute("href"),
    "https://github.com/example/plants/pull/99#discussion_r9901",
  );
  assert.match(
    await found.getByRole("listitem").first().innerText(),
    /#99\s+Real bug · Fixed\s+.* · 34 lines changed · The same commit fixes 2 other findings/,
  );
  await views("bot-findings", dialog, found);
  await dialog.getByText("Problems found after a merge").waitFor();
  await dialog.getByText("caused the problem of #56").waitFor();
  await period(dialog, "Last 90 days").click();
  assert.notEqual(await reviewed.innerText(), month);
  // The results before and after its instructions changed.
  const versions = dialog.getByRole("combobox", { name: /^Instructions/ });
  assert.equal(await versions.locator("option").count(), 3);
  const numbers = new Set();
  for (const index of [0, 1, 2]) {
    await versions.selectOption({ index });
    numbers.add(await reviewed.innerText());
  }
  assert.equal(numbers.size, 3);
  await close();

  // Below 20, the numbers can still be read. It says why some reviews did not start.
  await period(table, "Last 30 days").click();
  await row("Rabbit")
    .getByRole("button", { name: "Rabbit", exact: true })
    .click();
  await dialog.getByText("Not enough data").waitFor();
  const ends = dialog.locator("section").filter({ hasText: "How its steps" });
  assert.match(
    await ends.innerText(),
    /Finished\s+6\s+Skipped\s+6\s+6 × only 6 lines changed, and it starts at 20\s+Did not start\s+1\s+1 × Choose a Claude account/,
  );
  await views("bot-few", dialog, ends);
  await close();

  // One that only writes code has no findings.
  await page.locator(".row.bot", { hasText: /^Gardener/ }).click();
  await tab("Results").click();
  await dialog.getByText("Median time of work").waitFor();
  assert.doesNotMatch(
    await dialog.getByRole("tabpanel", { name: "Results" }).innerText(),
    /Finding|real bug/i,
  );
  await views("bot-author", dialog);
  await close();

  // A project where nothing is recorded yet.
  await goTo("projects/notes");
  await tabs.getByRole("button", { name: "Team" }).click();
  await table.getByText("No review is recorded yet.").waitFor();
  await views("table-empty", map, table);
  await tabs.getByRole("button", { name: "Results" }).click();
  const { work } = parts(demo);
  await work.getByText("Not enough data").waitFor();
  assert.doesNotMatch(await work.innerText(), /(more|less) than before/);
  await work.getByText("A comparison needs 20 merged pull requests").waitFor();
  await views("work-empty", map, work);
  await goTo(taskAt("notes", "example/notes#12"));
  const { results } = parts(demo);
  await results
    .getByText("Ducky has nothing recorded for this task.")
    .waitFor();
  await views("task-empty", dialog, results);
});

// A task: its rounds, its findings and what the owner says about them. Then the project.
await proveDemo(async (demo) => {
  const { page, map, dialog } = demo;
  const { work, results, caused, goTo, close } = parts(demo);
  const views = areaViewsOf(demo);

  await goTo(taskAt("plants", "example/plants#87"));
  await results.getByText("They waited 38 min.").waitFor();
  assert.match(await results.innerText(), /Commits that failed in CI\s+1/);

  await goTo(taskAt("plants", "example/plants#89"));
  const list = results.getByRole("list", { name: "Problems" });
  const problems = list.locator(":scope > li");
  await problems.first().waitFor();
  assert.equal(await problems.count(), 5);
  const shared = problems.filter({ hasText: "Beetle" }).filter({
    hasText: "Robin",
  });
  assert.equal(await shared.count(), 1);
  assert.match(await problems.first().innerText(), /Unknown bot · Refused/);
  await views("task", dialog, results);
  await views("task-problems", dialog, shared);

  // The keyboard corrects the importance, for both bots.
  const value = shared.getByRole("combobox", { name: /^Importance/ });
  assert.equal(await value.inputValue(), "bug");
  await value.focus();
  await page.keyboard.press("N");
  await said(page, "Your choice is saved");
  assert.equal(await value.inputValue(), "none");
  await shared.getByText("Your choice").waitFor();
  assert(await value.evaluate((el) => el === document.activeElement));

  // One is about another problem, then about the same one again. The focus follows it.
  const twin = shared.getByRole("combobox", { name: /^Group of finding 2/ });
  await twin.selectOption({ label: "A problem of its own" });
  await later(shared, { state: "hidden" });
  assert.equal(await problems.count(), 6);
  const group = list.locator('[data-finding="9902"]');
  await group.focus();
  const target = await group
    .locator("option")
    .filter({ hasText: /Problem 2 · No value/ })
    .getAttribute("value");
  await group.selectOption(target);
  await shared.waitFor();
  assert.equal(await problems.count(), 5);
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.finding),
    "9902",
  );
  await views("task-corrected", dialog, shared);

  // Who caused it. Nothing is recorded before a choice.
  const quiet = caused.getByRole("button", {
    name: "Did a pull request cause this problem?",
  });
  await quiet.focus();
  await page.keyboard.press("Enter");
  const offered = caused.getByRole("list", { name: "Suggested pull requests" });
  await offered.waitFor();
  assert.deepEqual(
    await offered.getByRole("listitem").getByRole("link").allInnerTexts(),
    ["#41", "#33", "#18"],
  );
  const number = caused.getByRole("textbox", { name: "Another pull request" });
  const save = caused.getByRole("button", { name: "Save" });
  await number.fill("some");
  await caused.getByText("Enter the number of a pull request").waitFor();
  assert(await save.isDisabled());
  await number.fill("99");
  await caused.getByText("This is the pull request that repairs").waitFor();
  await views("cause", dialog, caused);
  await caused.getByRole("button", { name: "Choose #33" }).click();
  const change = caused.getByRole("button", { name: "Change" });
  await change.waitFor();
  assert.match(await caused.innerText(), /#33/);
  assert(await change.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await number.fill("#27");
  await page.keyboard.press("Enter");
  await caused.getByRole("link", { name: "#27" }).waitFor();
  await views("cause-chosen", dialog, caused);
  await close();

  // The panel of its pull request shows the same one, and can remove it.
  const tabs = map.locator(".project-tabs");
  await tabs.getByRole("button", { name: "Code" }).click();
  await map.locator(".pull").filter({ hasText: "#99" }).click();
  await caused.getByRole("link", { name: "#27" }).waitFor();
  await caused.getByRole("button", { name: "Remove" }).click();
  await quiet.waitFor();
  await close();

  // The project, in a tab of its own.
  assert.equal(await work.count(), 0);
  await tabs.getByRole("button", { name: "Results" }).focus();
  await page.keyboard.press("Enter");
  const figures = work.locator("dl > div");
  await figures.first().waitFor();
  assert.deepEqual(await figures.locator("dt").allInnerTexts(), [
    ...["Merged tasks", "Median time from the start to the merge"],
    ...["Part that waited for you", "Cost for a merged task"],
    "Merged without a return",
  ]);
  assert.match(
    await figures.last().innerText(),
    /69%\s+18 of 26\s+5 points more than before$/,
  );
  assert.equal(await work.getByText("Not enough data").count(), 0);
  await views("work", map, work);

  // The title of this one says that it repairs something.
  await goTo(taskAt("browser", "1000"));
  await caused.getByText("This seems to repair something.").waitFor();
  assert.equal(await offered.count(), 0);
  await views("cause-repair", dialog, caused);
});

// Outside the demo: what loads, what fails, and what the page sends.
await prove(async (demo) => {
  const { page, map, dialog, base, button, narrow, openLine, shot } = demo;
  const { work, results, caused, goTo, close } = parts(demo);
  const { projectId, synthetic, scoped } = await answerProject(page);
  const [builder, fixer] = synthetic.bots;
  const at = new Date().toISOString();
  const step = crypto.randomUUID();
  const waited = { place: 0, ci: 0, you: 0 };
  const recorded = {
    ...{ since: at, repository: "example/android" },
    steps: [
      {
        ...{ id: step, projectId, taskId: "123", pull: 42, waited, asked: 0 },
        ...{ botId: builder.id, use: "reviewer", startedAt: at, endedAt: at },
        ...{ end: "finished", findings: "known", cost: {}, step: "review" },
      },
    ],
    findings: [
      {
        ...{ id: "7", pull: 42, stepId: step, at, fate: "open" },
        url: "https://github.com/example/android/pull/42#discussion_r7",
      },
    ],
    ...{ pulls: [], works: [], checks: [], causes: [], workCauses: [] },
  };
  scoped.tasks[1].title = "Fix the example";
  let answer, refusal, suggested, held;
  let [asked, reads] = [0, 0];
  const posts = [];
  await page.route(/\/api\/page\/(judge-result|results\?)/, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      posts.push(request.postDataJSON());
      await held?.promise;
      return route.fulfill(
        refusal
          ? { status: 409, json: { error: refusal } }
          : { json: { ok: true } },
      );
    }
    reads++;
    const json = await answer;
    return route.fulfill(
      json ? { json } : { status: 500, json: { error: "It did not work." } },
    );
  });
  let [costs, costReads] = [undefined, 0];
  await page.route("**/api/page/project-costs*", async (route) => {
    costReads++;
    const json = await costs;
    return route.fulfill(
      json
        ? { json }
        : { status: 500, json: { error: "The costs did not answer." } },
    );
  });
  await page.route("**/api/page/suspects*", (route) => {
    asked++;
    assert.match(route.request().url(), /pull=42$/);
    return route.fulfill(
      suggested
        ? { json: suggested }
        : { status: 409, json: { error: "This checkout does not have #42." } },
    );
  });

  // The task loads, and its panel does not wait. Then it fails, then it answers.
  const { promise, resolve } = Promise.withResolvers();
  answer = promise;
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await dialog.getByRole("heading", { name: "Cost and results" }).waitFor();
  assert.equal(reads, 0);
  await openLine("Cost and results");
  await results.getByText("Reading the results…").waitFor();
  await dialog.getByRole("heading", { name: "Pull requests" }).waitFor();
  resolve();
  const alert = results.getByRole("alert");
  await alert.getByText("It did not work.").waitFor();
  await shot("live-failed");
  answer = recorded;
  await alert.getByRole("button", { name: "Retry" }).click();
  const value = results.getByRole("combobox", { name: /^Importance/ });
  await value.waitFor();
  assert.equal(await alert.count(), 0);

  // The choice shows at once. A refusal brings the old one back, and says why.
  refusal = "Refresh the page, then choose again.";
  held = Promise.withResolvers();
  await value.selectOption("bug");
  assert(await value.isEnabled());
  assert.equal(await value.inputValue(), "bug");
  held.resolve();
  await noteIn(results).getByText(refusal).waitFor();
  assert.equal(await value.inputValue(), "");
  refusal = undefined;
  recorded.findings[0].importance = "bug";
  await value.selectOption("bug");
  await noteIn(results).waitFor({ state: "detached" });
  assert.equal(await value.inputValue(), "bug");
  const judged = {
    ...{ type: "judge", projectId, pull: 42, id: "7", importance: "bug" },
  };
  assert.deepEqual(posts.splice(0), [judged, judged]);

  // Ducky looks for the lines only when the owner opens the choice.
  await caused.getByText("This seems to repair something.").waitFor();
  assert.equal(asked, 0);
  await caused.getByRole("button", { name: "Choose the pull request" }).click();
  await caused.getByText("This checkout does not have #42.").waitFor();
  suggested = { pulls: [] };
  await caused.getByRole("button", { name: "Retry" }).click();
  await caused.getByText("Ducky found no pull request").waitFor();
  await shot("live-no-suspect");
  assert.deepEqual(posts, []);
  const item = { taskId: "123" };
  recorded.causes = [{ projectId, item, cause: 8, at }];
  await caused.getByRole("textbox").fill("8");
  const reread = page.waitForResponse((r) =>
    r.url().includes("/api/page/results?"),
  );
  await caused.getByRole("button", { name: "Save" }).click();
  await caused.getByRole("link", { name: "#8" }).waitFor();
  await reread;
  recorded.causes = [];
  await caused.getByRole("button", { name: "Remove" }).click();
  await caused.getByText("This seems to repair something.").waitFor();
  const cause = { type: "cause", projectId, item };
  assert.deepEqual(posts, [{ ...cause, cause: 8 }, cause]);
  await close();

  // An unknown cost is never 0, and a short time gives no comparison.
  await demo.tabs.getByRole("button", { name: "Team" }).click();
  const { table } = parts(demo);
  const { row } = rowsOf(page, table);
  const [found, alone, cost] = [0, 1, 2].map((at) =>
    row("Builder").getByRole("cell").nth(at),
  );
  await table.getByRole("rowheader", { name: "Not enough data" }).waitFor();
  // The costs cannot be read, and the rest of the row is there.
  await cost.getByText("Unknown", { exact: true }).waitFor();
  assert.match(await cost.innerText(), /^Unknown\s+Unknown for each real bug$/);
  assert.equal(await found.innerText(), "1 real bug");
  // Its findings were not compared with others.
  assert.equal(await alone.innerText(), "–");
  await narrow();
  await whole(page, table);
  const showTable = () => table.evaluate((el) => el.scrollIntoView());
  await showTable();
  await shot("live-table-phone");
  // While they are being read, too.
  const { promise: slow, resolve: send } = Promise.withResolvers();
  costs = slow;
  recorded.findings[0].importance = undefined;
  await page.reload();
  await cost.getByText("Reading…").waitFor();
  assert.match(await cost.innerText(), /Reading…\s+No real bug$/);
  assert.match(await found.innerText(), /None judged yet$/);
  assert.equal(await row("Builder").locator(".found-bar .unjudged").count(), 1);
  await table
    .getByRole("button", { name: "1 not judged, Builder", exact: true })
    .waitFor();
  await whole(page, table);
  await showTable();
  await shot("live-table-reading-phone");
  recorded.findings[0].importance = "bug";
  send({ merged: [], periods: [] });
  await cost.getByText("Unknown").waitFor();

  // One whose only review was skipped has no cost for a bug, and nobody signed the finding.
  const [reviewed] = recorded.steps;
  const { stepId: _, ...unsigned } = recorded.findings[0];
  const read = async (more) => {
    answer = { ...recorded, ...more };
    await page.reload();
  };
  await read({
    steps: [{ ...reviewed, end: "skipped", startedAt: undefined, readyAt: at }],
    findings: [unsigned],
  });
  await row("Builder").getByText("No finished review").waitFor();
  assert.equal(await cost.locator("div").innerText(), "Not used");
  assert.equal(await table.getByRole("list").count(), 0);
  // With enough pull requests for all, there is no title.
  const many = Array.from({ length: 20 }, (_, i) => ({
    ...{ ...reviewed, pull: 42 + i, id: i ? crypto.randomUUID() : step },
  }));
  await read({ steps: many });
  await row("Builder").getByText("20 pull requests").waitFor();
  assert.equal(await table.getByText("Not enough data").count(), 0);
  // The scale is also the one of a reviewer below the title.
  const other = { ...reviewed, id: crypto.randomUUID(), botId: fixer.id };
  // All three are about one bug.
  const one = { ...recorded.findings[0], problem: "7" };
  await read({
    steps: [...many, other],
    findings: [
      one,
      ...["8", "9"].map((id) => ({ ...one, id, stepId: other.id })),
    ],
  });
  await row("Fixer").waitFor();
  assert.deepEqual(
    await table
      .locator(".found-bar > *")
      .evaluateAll((all) => all.map((el) => el.style.width)),
    ["50%", "100%"],
  );
  await row("Fixer").getByText("None of 2").waitFor();
  await row("Fixer").getByText("2 findings about 1 bug").waitFor();
  assert.doesNotMatch(await row("Builder").innerText(), /about/);
  // Without a reviewer, there is no empty table.
  await read({ steps: [], findings: [unsigned] });
  await table.getByText("1 finding has no known bot.").waitFor();
  assert.equal(await table.getByRole("table").count(), 0);
  const old = new Date(Date.parse(at) - 40 * 86_400_000).toISOString();
  await read({ steps: [], findings: [{ ...unsigned, at: old }] });
  await table.getByText("Nothing is recorded for this choice.").waitFor();
  answer = recorded;
  costs = undefined;

  // The page of the project asks nothing about it before its tab opens.
  await goTo("projects/" + projectId);
  await page.reload();
  const tab = map.locator(".project-tabs").getByRole("button", {
    name: "Results",
  });
  await tab.waitFor();
  // When the numbers cannot be read, the bots and their buttons still work.
  answer = undefined;
  await map
    .locator(".project-tabs")
    .getByRole("button", { name: "Team" })
    .click();
  const bot = map.locator(".row.bot").filter({ hasText: "Builder" });
  const order = map.locator(".bot-order");
  await page.reload();
  await order.getByRole("alert").getByText("It did not work.").waitFor();
  assert.doesNotMatch(await bot.innerText(), /\$|Not used|Unknown/);
  await shot("live-team-phone");
  await bot.click();
  const summary = dialog.getByRole("region", { name: "Last 30 days" });
  await summary.getByRole("alert").getByText("It did not work.").waitFor();
  await dialog.getByRole("button", { name: "Change" }).waitFor();
  await close();
  answer = recorded;
  await order.getByRole("button", { name: "Retry" }).click();
  // The costs still do not answer, so there is no number.
  await order
    .getByRole("alert")
    .getByText("The costs did not answer.")
    .waitFor();
  assert.equal(await bot.locator(".bot-cost").count(), 0);
  costs = { merged: [], periods: [] };
  await order.getByRole("button", { name: "Retry" }).click();
  await bot.locator(".bot-cost").getByText("Unknown").waitFor();
  // The results are shorter than the 30 days, and the page says it.
  await order.getByText(/But Ducky counts the results only since/).waitFor();
  // The panel uses what the list has just read, and reads again with the next refresh.
  const known = [reads, costReads];
  await bot.click();
  await summary.getByText("Unknown").first().waitFor();
  await summary.getByRole("button", { name: "See all results" }).click();
  await dialog.getByText("How its steps ended").waitFor();
  assert.deepEqual([reads, costReads], known);
  await close();
  const again = page.waitForResponse("**/api/page/project-costs*");
  await button("Refresh").click();
  await again;
  assert.deepEqual([reads, costReads], [known[0] + 1, known[1] + 1]);
  await goTo("projects/" + projectId);
  await page.reload();
  await tab.waitFor();

  answer = undefined;
  reads = 0;
  const refreshed = page.waitForResponse(/\/api\/page\/project\?/);
  await button("Refresh").click();
  await refreshed;
  assert.equal(reads, 0);
  await tab.click();
  await work.getByRole("alert").getByText("It did not work.").waitFor();
  answer = recorded;
  await work.getByRole("button", { name: "Retry" }).click();
  await work.getByText("Not enough data").waitFor();
  await map
    .getByRole("region", { name: "The workflow", exact: true })
    .getByText(/Ducky counts them since .* are missing here/)
    .waitFor();
  await shot("live-work-phone");
});
