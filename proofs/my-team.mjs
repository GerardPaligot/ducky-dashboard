import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { isFocused, press, teamOf, touchable } from "./lib/team.mjs";
import { areaViewsOf, useTheme, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const sentence = /the projects that follow My team change too/;

// The page of My team. Each change of it names the projects that change.
const everywhere = proveDemo(async (demo) => {
  const { page, map, dialog, button, field, shot, narrow, wide, fits } = demo;
  const parts = teamOf(demo);
  const { answer, bot, bots, effect, followers, all, question, closed } = parts;
  const { openTab, openTeam, toast } = parts;
  const areas = areaViewsOf(demo);
  const views = viewsOf({ ...demo, dialog: question });
  await button("Teams").click();
  await all.getByText("Android (Browser, Improve the layout").waitFor();
  await openTeam();
  assert.equal(new URL(page.url()).hash, "#teams/my-team");
  await map.getByText(sentence).waitFor();
  assert.deepEqual(await bots.locator("b").allInnerTexts(), [
    ...["Builder", "Reader", "Keeper", "Judge", "Sage", "Helper"],
  ]);
  await areas("page", map, map.getByText(sentence));
  // What belongs to a project is not there, and nothing says that it is a copy.
  for (const text of [
    ...["Who merges?", "Agents at the same time", "Use as a team"],
    ...["Ducky suggests these three", /\bcop(y|ies|ied)\b/i],
  ])
    assert.equal(await map.getByText(text).count(), 0, text);

  // Each project, with what it has of its own and what it waits for.
  assert.equal(await followers.count(), 2);
  const [songs, poems] = ["Songs", "Poems"].map((name) =>
    followers.filter({ hasText: name }),
  );
  for (const text of [
    "Its own: Builder, Reader, Keeper, and workflow",
    "Left out: Judge",
    "More instructions: Sage",
    /^Helper uses Orca, which does not have this project/,
  ])
    await songs.getByText(text).waitFor();
  await poems.getByText("The same bots and the same workflow").waitFor();
  await areas("projects", map, songs);
  await narrow();
  await touchable(map.locator(".team-projects :is(button, label)"));
  await wide();

  // A bot has the same form, without what needs a repository.
  await bot("Reader").click();
  await dialog.getByText("Say what breaks first").waitFor();
  assert.equal(await dialog.getByText(/will post|^Agents/).count(), 0);
  await shot("bot-panel");
  await button("Change").click();
  await field("Kind").selectOption("chief");
  await dialog.getByText("Say what matters most in a project.").waitFor();
  await field("Kind").selectOption("reviewer");
  assert.equal(
    await dialog
      .getByText(/this project|project default|will post|merged pull/i)
      .count(),
    0,
  );
  await dialog.getByLabel("Name").fill("Builder");
  await dialog.getByText("Another bot of this team is called").waitFor();
  assert(await button("Save bot").isDisabled());

  // The question names what changes and what stays. A cancel loses no word.
  await dialog.getByLabel("Name").fill("First reader");
  const words = dialog.getByLabel("Instructions of this bot");
  await words.fill("Read the tests first.");
  await button("Save bot").click();
  await question
    .getByText("Change Reader in all the projects of My team?")
    .waitFor();
  const change = effect("Poems");
  await change.getByText("Name: Reader → First reader").waitFor();
  await change.getByText("Instructions", { exact: true }).waitFor();
  await question.getByText("Songs keeps its own First reader.").waitFor();
  await views("change");
  await narrow();
  await touchable(question.getByRole("button"));
  await wide();
  await answer("Cancel").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(await words.inputValue(), "Read the tests first.");
  await button("Save bot").click();
  await answer("Update 1 project").click();
  await closed();
  await bot("First reader").waitFor();
  await openTab("poems");
  await bot("First reader").click();
  await dialog.getByText("Read the tests first.").waitFor();
  await page.keyboard.press("Escape");
  await openTab("songs");
  await bot("Listener").waitFor();

  // A bot that goes away also leaves the steps of the projects.
  await openTeam();
  await bot("Judge").click();
  await button("Delete").click();
  await effect("Poems").getByText("Judge goes away.").waitFor();
  await effect("Poems").getByText("Final check: Judge → Nobody").waitFor();
  await question.getByText("Songs keeps its own workflow.").waitFor();
  await question.getByText("Songs goes without Judge.").waitFor();
  await views("delete");
  await answer("Update 1 project").click();
  await closed();
  assert.equal(await bot("Judge").count(), 0);

  // A new one arrives in each project that can use it.
  await button("New bot").click();
  await field("Kind").selectOption("tester");
  await dialog.getByLabel("Name").fill("Night tester");
  await button("Create bot").click();
  await question
    .getByText("Add Night tester to all the projects of My team?")
    .waitFor();
  await effect("Poems and Songs").getByText("Night tester is added.").waitFor();
  await answer("Update 2 projects").click();
  await bot("Night tester").waitFor();

  // The workflow, a rule, the number of reviewers and the switch ask too.
  const rule = map.getByRole("region", { name: "When Keeper reviews" });
  const { choice, line, onOff, reviewing: most, toggle } = workflowIn(page);
  const review = line("Review");
  await review.open();
  await review.rule("Keeper").click();
  assert.equal(await rule.locator("textarea").inputValue(), "server/\n*.sql");
  await areas("rule", map, rule);
  await rule.locator("textarea").fill("migrations/");
  await rule.getByRole("button", { name: "Save", exact: true }).click();
  await effect("Poems").getByText("When Keeper reviews").waitFor();
  await answer("Update 1 project").click();
  await toast.getByText("Choice saved").waitFor();
  await most.selectOption("3");
  await effect("Poems").getByText("Reviewers for one task: 4 → 3").waitFor();
  await answer("Cancel").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(await most.inputValue(), "4");
  await most.selectOption("3");
  await answer("Update 1 project").click();
  await toast.getByText("Limit saved").waitFor();
  await choice("Where do the bots review?").value("In Ducky first").click();
  await effect("Poems").getByText("On GitHub → In Ducky first").waitFor();
  await answer("Update 1 project").click();
  await question.waitFor({ state: "hidden" });
  await toggle.click();
  await effect("Poems").getByText("Workflow: On → Off").waitFor();
  await answer("Update 1 project").click();
  await onOff("Off");
  await narrow();
  assert(await fits(map));
  await wide();
  await openTab("poems", "workflow");
  await onOff("Off");
  await review.open();
  assert.equal(await most.inputValue(), "3");
  await openTab("songs", "workflow");
  await review.open();
  assert.equal(await most.inputValue(), "6");

  // Its bots are only here: no search and no form to start an agent has them.
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill("First reader");
  await dialog.getByText(/^No /).first().waitFor();
  assert.equal(await dialog.locator(".row").count(), 0);
});

// Who answers a blocked agent, for the projects that do as My team. Only a choice of the
// Chief of Staff asks, and names them.
const answers = proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  const { openTab, openTeam, toast } = teamOf(demo);
  const areas = areaViewsOf(demo);
  const views = viewsOf(demo);
  const blocked = workflowIn(page).line("Blocked agent");
  const setting = blocked.choice("Who answers a blocked agent?");
  const box = blocked.at;
  const said = (text) => toast.getByText(text).waitFor();
  await openTeam();
  await blocked.stateIs("You");
  await blocked.open();
  await setting.is("You");
  assert.deepEqual(await setting.group.getByRole("button").allInnerTexts(), [
    ...["You", "You, then the Chief of Staff", "Chief of Staff"],
  ]);
  await areas("answers-you", box);
  await setting.value("Chief of Staff").click();
  await dialog
    .getByRole("heading", {
      name: "Let the Chief of Staff answer for My team?",
    })
    .waitFor();
  const reach = dialog.locator(".reach");
  const texts = (await reach.innerText()).split("\n").filter(Boolean);
  const under = (title, next) =>
    texts.slice(texts.indexOf(title) + 1, next && texts.indexOf(next));
  const [changed, bare] = [
    "The Chief of Staff then answers in",
    "No change without a Chief of Staff",
  ];
  // Only its own projects are there, and not those without a team.
  assert.deepEqual(under(changed, bare), ["Poems"]);
  assert.deepEqual(under(bare), ["Songs"]);
  await views("answers-confirm");
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await setting.is("You");
  await setting.value("Chief of Staff").click();
  await button("Let it answer").click();
  await dialog.waitFor({ state: "detached" });
  await said("The Chief of Staff answers from now on");
  await setting.is("Chief of Staff");
  await areas("answers-lead", box);

  // It is at once in a project that follows, and one without a Chief of Staff says why not.
  await openTab("poems", "workflow");
  await blocked.open();
  await setting.is("Same as My team");
  await box.getByText("My team says Chief of Staff.").waitFor();
  await blocked.stateIs("Chief of Staff");
  await areas("answers-follows", box);
  await openTab("songs", "workflow");
  await blocked.open();
  await setting.is("Same as My team");
  await blocked.stateIs("You");
  await box.getByText("This project has no Chief of Staff.").waitFor();
  await areas("answers-bare", box);
  await openTab("invoices", "workflow");
  await blocked.open();
  await setting.is("Same as Client work");
  await blocked.stateIs("You");

  // You in a project stops it there at once. The way back to My team asks.
  await openTab("poems", "workflow");
  await blocked.open();
  await setting.value("You").click();
  await said("You answer from now on");
  assert.equal(await dialog.count(), 0);
  await setting.value("Same as My team").click();
  await dialog.getByText("A later change there also changes poems.").waitFor();
  await views("answers-team");
  await button("Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await setting.is("You");

  // A project with its own choice keeps it, and You in My team asks nothing.
  await openTab("plants", "workflow");
  await blocked.open();
  await setting.is("Chief of Staff");
  await openTeam();
  await blocked.open();
  await setting.value("You").click();
  await said("You answer from now on");
  assert.equal(await dialog.count(), 0);
  await openTab("plants", "workflow");
  await blocked.open();
  await setting.is("Chief of Staff");
  await openTab("recipes", "workflow");
  await blocked.open();
  // Without a team, there is nothing to do the same as.
  await setting.is("You");
  assert.deepEqual(await setting.group.getByRole("button").allInnerTexts(), [
    ...["You", "You, then the Chief of Staff", "Chief of Staff"],
  ]);
  await openTab("poems", "workflow");
  await blocked.open();
  await setting.value("Same as My team").click();
  await box.getByText("My team says You.").waitFor();
});

// A project that follows: what it adds, what is its own, and the way back.
const exceptions = proveDemo(async (demo) => {
  const { page, map, dialog, button, narrow, wide } = demo;
  const parts = teamOf(demo);
  const { answer, bot, bots, effect, following, openTab, question, closed } =
    parts;
  const { toast } = parts;
  const areas = areaViewsOf(demo);
  const views = viewsOf({ ...demo, dialog: question });
  const text = dialog.getByLabel(/^Instructions of My team/);
  const more = dialog.getByLabel(/^More instructions for this project/);
  const change = async (name) => {
    await bot(name).click();
    await button("Change").click();
  };
  await openTab("songs");
  await following.getByText("This project follows").waitFor();
  const missing = following.getByRole("listitem");
  await missing
    .filter({ hasText: "Judge" })
    .getByText("Left out of this project")
    .waitFor();
  await bot("Listener")
    .getByText("Its own version. Different from My team: Name and Inst")
    .waitFor();
  await bot("Sage").getByText("With more instructions").waitFor();
  await areas("project", map, following);
  await narrow();
  await touchable(following.getByRole("button"));
  await wide();

  // What only this project adds asks nothing.
  await change("Sage");
  assert.equal(await text.inputValue(), "Write short sentences.");
  assert.match(await more.inputValue(), /^The words of a song/);
  await viewsOf(demo)("more");
  const { length } = await text.inputValue();
  await more.fill("a".repeat(4096 - length - 1));
  await dialog.getByText("1 character too long together").waitFor();
  assert(await button("Save bot").isDisabled());
  await more.fill("Songs rhyme.");
  await button("Save bot").click();
  await closed();
  assert.equal(await question.count(), 0);
  await bot("Sage").click();
  await dialog.getByText("Songs rhyme.").waitFor();
  await page.keyboard.press("Escape");

  // Another change asks where it goes, and a cancel loses no word.
  await change("Sage");
  await text.fill("Write long sentences.");
  await button("Save bot").click();
  await question
    .getByText("Change Sage in all the projects of My team?")
    .waitFor();
  await effect("Poems and Songs").getByText("Sage changes.").waitFor();
  await question.getByText("Only here.").waitFor();
  await views("where");
  await answer("Cancel").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(await text.inputValue(), "Write long sentences.");
  assert.equal(await more.inputValue(), "Songs rhyme.");
  await more.fill("Songs are short.");
  await button("Save bot").click();
  await answer("In all the projects of My team").click();
  await closed();
  await bot("Sage").click();
  assert.equal(
    await dialog.locator("pre").innerText(),
    "Write long sentences.\n\nSongs are short.",
  );
  await page.keyboard.press("Escape");
  // The others get only the instructions of My team.
  await openTab("poems");
  await bot("Sage").click();
  assert.equal(
    await dialog.locator("pre").innerText(),
    "Write long sentences.",
  );
  await page.keyboard.press("Escape");

  // Only here: the bot is its own, with all of its words in one text.
  await openTab("songs");
  await change("Sage");
  await dialog.getByLabel("Name").fill("Poet");
  await button("Save bot").click();
  await answer("Only here").click();
  await closed();
  await bot("Poet").getByText("Its own version.").waitFor();
  await change("Poet");
  assert.equal(await more.count(), 0);
  const own = dialog.getByLabel("Instructions of this bot");
  assert.equal(
    await own.inputValue(),
    "Write long sentences.\n\nSongs are short.",
  );
  await own.fill("Write songs.");
  await button("Save bot").click();
  await closed();
  assert.equal(await question.count(), 0);

  // It follows again, after the page showed what that changes.
  await bot("Poet").click();
  await dialog.getByText("Name: Sage → Poet").waitFor();
  await areas("own-bot", dialog, dialog.getByText("Name: Sage → Poet"));
  await button("Use My team again for Sage").click();
  await effect("Songs").getByText("Name: Poet → Sage").waitFor();
  await views("again");
  await answer("Use My team again").click();
  await toast.getByText("Sage follows My team").waitFor();
  await dialog.getByText("Write long sentences.").waitFor();
  assert.equal(await dialog.getByText("Its own version").count(), 0);

  // A bot that only this project leaves out, and that comes back.
  await button("Delete").click();
  await question.getByText("this one goes without it").waitFor();
  await views("leave-out");
  await answer("Leave it out here").click();
  await closed();
  assert.equal(await bot("Sage").count(), 0);
  await button("Use My team again for Sage").click();
  await effect("Songs").getByText("Sage is added.").waitFor();
  await answer("Use My team again").click();
  await bot("Sage").waitFor();
  await openTab("poems");
  await bot("Sage").waitFor();

  // The workflow of a project becomes its own in the same way.
  await openTab("poems", "workflow");
  const { line } = workflowIn(page);
  const pull = line("Pull request");
  const opening = pull.choice("How does it open?");
  const standing = map.getByRole("region", { name: "My team", exact: true });
  await standing.getByText("Follows My team").waitFor();
  await standing.getByRole("link", { name: "Open My team" }).waitFor();
  await pull.open();
  await opening.value("You open it").click();
  await question
    .getByText("Change the workflow in all the projects of My team?")
    .waitFor();
  await answer("Only here").click();
  const work = standing.getByText("Changed here");
  await work.waitFor();
  await pull.stateIs("You");
  // The differences are behind one button, also with the keyboard.
  await standing.getByRole("button", { name: "1 difference" }).focus();
  await page.keyboard.press("Enter");
  const difference = page.getByText("opens by itself: Yes → No");
  await difference.waitFor();
  await areas("own-workflow", map, work);
  await page.keyboard.press("Escape");
  await difference.waitFor({ state: "detached" });
  await opening.value("By itself").click();
  await standing.getByText("The same for now").waitFor();
  assert.equal(await question.count(), 0);
  await later(toast, { state: "hidden" });
  await opening.value("You open it").click();
  await standing.getByRole("button", { name: "1 difference" }).waitFor();
  await button("Use My team again for the workflow").click();
  await effect("Poems").getByText("opens by itself: No → Yes").waitFor();
  await answer("Use My team again").click();
  await standing.getByText("Follows My team").waitFor();
  await opening.is("By itself");

  // A new bot is only in this project, and My team cannot have its step.
  await openTab("poems");
  await button("New bot").click();
  await dialog.getByText("This bot is only in this project.").waitFor();
  await demo.field("Kind").selectOption("tester");
  await dialog.getByLabel("Name").fill("Rhymer");
  await button("Create bot").click();
  await bot("Rhymer").getByText("Only in this project").waitFor();
  await openTab("poems", "workflow");
  await line("Review").open();
  await line("Review").bot("Rhymer").click();
  await question.getByText("so My team cannot have this change").waitFor();
  assert.equal(await answer("In all the projects of My team").count(), 0);
  await views("refused");
  await answer("Only here").click();
  await work.waitFor();

  // It stops once, with everything that it has.
  await openTab("poems");
  const count = await bots.count();
  await button("Stop following").click();
  await question.getByText("Poems keeps the bots and the workflow").waitFor();
  await answer("Stop following").click();
  await toast.getByText("does not follow My team any more").waitFor();
  await following.waitFor({ state: "hidden" });
  assert.equal(await bots.count(), count);
  await button("Choose a team").waitFor();
});

// A bot whose tool a project does not have waits, and arrives when the owner tries again.
const waiting = proveDemo(async (demo) => {
  const { dialog, button } = demo;
  const { answer, bot, effect, following, openTab, question, toast, closed } =
    teamOf(demo);
  await openTab("songs");
  const helper = following.getByRole("listitem", { name: "Helper" });
  await helper.getByText("Not here yet. Helper uses Orca").waitFor();
  // The project can also go without it, and changes its mind.
  await helper.getByRole("button", { name: "Leave Helper out here" }).click();
  await helper.getByText("Left out of this project").waitFor();
  await helper
    .getByRole("button", { name: "Use My team again for Helper" })
    .click();
  await answer("Use My team again").click();
  await question.waitFor({ state: "hidden" });
  await helper.getByText("Not here yet. Helper uses Orca").waitFor();
  // Nothing is better yet, so nothing is asked and nothing changes.
  await button("Try again").click();
  await toast.getByText("up to date where they can be").waitFor();
  assert.equal(await question.count(), 0);
  await helper.waitFor();
  await button("Projects").click();
  await button("Actions for songs").click();
  await button("Services").click();
  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).check();
  await button("Save").click();
  await closed();
  await openTab("songs");
  await button("Try again").click();
  await effect("Songs").getByText("Helper is added.").waitFor();
  await answer("Update 1 project").click();
  await bot("Helper").waitFor();
  assert.equal(await helper.count(), 0);
  assert.equal(await button("Try again").count(), 0);
});

// The empty page, and the team of a project.
const fromProject = proveDemo(async (demo) => {
  const { page, map, dialog, button, narrow, wide } = demo;
  const parts = teamOf(demo);
  const { answer, bot, bots, effect, followers, openTab, question, closed } =
    parts;
  const { openTeam, toast } = parts;
  const views = viewsOf(demo);
  const says = (text) => dialog.getByText(text).first().waitFor();
  const never = (text) =>
    dialog.getByText(text).first().waitFor({ state: "hidden" });
  const picked = (name) => dialog.getByRole("listitem", { name, exact: true });

  // The bots of a project replace those of My team, also where the projects follow.
  await openTab("recipes");
  await button("Use as a team").click();
  // Its project follows no team and each team has bots, so the first choice is a new one.
  await dialog.getByLabel("Name of the team").waitFor();
  await demo.field("Team").selectOption("My team");
  await says("Recipes does not change, and does not follow My team before");
  await says("My team already has bots. These ones replace them: Builder,");
  const text = picked("Stopwatch").getByLabel("Instructions");
  assert.equal(await text.inputValue(), "Look only at what makes a page slow.");
  await says("Stopwatch reviews only when more than documentation changed.");
  await says("starts 2 reviews");
  await views("as-team");
  await narrow();
  await touchable(dialog.locator(".picked-bot, .team-buttons button"));
  await wide();
  // A bot of a step that stays, then an empty step.
  await picked("Taster").getByRole("checkbox").uncheck();
  await says("“Review” loses Taster and keeps its other bots.");
  await never(/Stopwatch reviews only when/);
  await picked("Untangler").getByRole("checkbox").uncheck();
  await says(/“Conflicts” loses Untangler, becomes empty/);
  await text.fill("Look at the slow pages.");
  await button("Replace My team").click();
  await question
    .getByText("Replace the bots in all the projects of My team?")
    .waitFor();
  // A bot takes the place of one of its kind, and the others go away.
  await effect("Poems").getByText("Name: Keeper → Stopwatch").waitFor();
  await effect("Poems").getByText("Helper goes away.").waitFor();
  await effect("Poems").getByText("Cook changes.").waitFor();
  await viewsOf({ ...demo, dialog: question })("replace");
  await answer("Cancel").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(await text.inputValue(), "Look at the slow pages.");
  await button("Replace My team").click();
  const update = question.getByRole("button", { name: /^Update/ });
  await update.click();
  // Only Ducky knows that the account of one is signed out, so it asks again.
  await question.getByText("This is different from what you saw").waitFor();
  await effect("Poems").getByText("account of Swift is signed out").waitFor();
  assert.equal(await question.evaluate((el) => el.scrollTop), 0);
  await update.click();
  await toast.getByText("My team saved").waitFor();
  await closed();
  await openTab("poems");
  await bot("Stopwatch").click();
  await says("Look at the slow pages.");
  await page.keyboard.press("Escape");
  // The project itself is as it was.
  await openTab("recipes");
  await bot("Stopwatch").click();
  await says("Look only at what makes a page slow.");
  await page.keyboard.press("Escape");

  // Without a bot, the page says how to start, and still lists its projects.
  await openTeam();
  while (await bots.count()) {
    const count = await bots.count();
    await bots.first().click();
    await button("Delete").click();
    await question.getByRole("button", { name: /^(Update|Save)/ }).click();
    await closed();
    assert.equal(await bots.count(), count - 1);
  }
  await map
    .getByText("Set up the bots and the workflow of this team")
    .waitFor();
  assert.equal(await followers.count(), 2);
  assert.equal(await map.getByRole("checkbox").count(), 0);
  await areaViewsOf(demo)("empty", map);
  await openTab("notes");
  await map.getByText("Ducky suggests these three").waitFor();
  // The other team is the only one that is left to follow.
  await button("Follow Client work").first().waitFor();
  assert.equal(await button("Follow My team").count(), 0);
});

// The keyboard is enough to change a bot everywhere, to keep one here and to come back.
const keyboard = proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  const { answer, bot, card, openTab, question, closed } = teamOf(demo);
  await button("Teams").focus();
  await page.keyboard.press("Enter");
  await press(card("My team"));
  await press(bot("Reader"));
  await press(button("Change"));
  const name = dialog.getByLabel("Name");
  await name.fill("Early reader");
  await press(button("Save bot"));
  await question.waitFor();
  // Escape closes only the question, and the form has the focus again.
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "Early reader");
  assert(await isFocused(button("Save bot")));
  await page.keyboard.press("Enter");
  await press(answer("Update 1 project"));
  await closed();

  await openTab("poems");
  await map.getByRole("button", { name: "New bot" }).focus();
  await press(bot("Early reader"));
  await press(button("Change"));
  await name.fill("My reader");
  await press(button("Save bot"));
  await press(answer("Only here"));
  await closed();
  await map.getByRole("button", { name: "New bot" }).focus();
  await press(bot("My reader"));
  await press(button("Use My team again for Early reader"));
  await press(answer("Use My team again"));
  await dialog.getByRole("heading", { name: "Early reader" }).waitFor();
  await page.keyboard.press("Escape");
  await press(button("Stop following"), { go: "Shift+Tab" });
  await press(answer("Stop following"));
  await map.getByRole("button", { name: "Choose a team" }).waitFor();
});

await Promise.all([
  everywhere,
  answers,
  exceptions,
  waiting,
  fromProject,
  keyboard,
]);
console.log(
  "a change of My team reaches the projects, except what is their own",
);
