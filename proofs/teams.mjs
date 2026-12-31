import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { press, teamOf, touchable } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

const client = "Client work";

// A project goes to another team. The other projects of its earlier team stay as they are.
const changes = proveDemo(async (demo) => {
  const { page, map, dialog, button, field, narrow, wide } = demo;
  const parts = teamOf(demo);
  const { bot, bots, card, closed, followers, line, openTab } = parts;
  const { openTeam, start, toast } = parts;
  await button("Teams").click();
  // What tells a team from another one is on its card.
  await card("My team").getByText("6 bots · 2 projects").waitFor();
  await card(client).getByText("5 bots · 1 project").waitFor();
  await card(client)
    .getByText(/^Claude in Paseo: /)
    .waitFor();
  await areaViewsOf(demo)("teams", map.locator(".team-cards"));
  await openTab("poems");
  const poems = async () => {
    await bot("Builder").getByText("Not used").waitFor();
    // The accounts and what each bot did come after the names, each in its own time.
    for (let last; ;) {
      const rows = await bots.allInnerTexts();
      if (rows.join() === last) return rows;
      last = rows.join();
      await page.waitForTimeout(300);
    }
  };
  const before = await poems();

  await openTab("songs");
  await button("Choose another team").click();
  assert.equal(await field("Team").inputValue(), await teamIn(field, client));
  await dialog.getByRole("group", { name: client }).waitFor();
  const songs = start("Songs");
  await songs
    .getByText("It has changes of its own since it follows My team")
    .waitFor();
  // Its own versions stay first, and the new account is in the others.
  assert(await songs.getByLabel("Keep them", { exact: true }).isChecked());
  const mason = line(songs, "Mason");
  assert(await mason.getByLabel("Keep for this project").isChecked());
  await line(songs, "Lens").getByText("Account", { exact: true }).waitFor();
  await line(songs, "Desk").getByText("New in this project").waitFor();
  assert(await line(songs, "Arbiter").getByLabel("Leave it out").isChecked());
  await viewsOf(demo)("keep");
  await narrow();
  await touchable(dialog.locator(".follow-choice label, .team-buttons button"));
  await wide();
  await songs.getByLabel("Use the team as it is", { exact: true }).check();
  assert(await mason.getByLabel("Use " + client).isChecked());
  await mason.getByText("Account", { exact: true }).waitFor();
  // Those that came with My team, and that nobody replaces.
  await songs.getByText("Tuner goes away.").waitFor();
  await viewsOf(demo)("as-it-is");
  await button("Follow " + client).click();
  await toast.getByText("Songs follows " + client).waitFor();
  await closed();
  await map.getByRole("region", { name: client, exact: true }).waitFor();
  for (const name of ["Mason", "Lens", "Arbiter", "Scribe"])
    await bot(name).waitFor();
  assert.equal(await bot("Tuner").count(), 0);
  await bot("Mason")
    .getByText(/Claude \(Personal\)/)
    .waitFor();

  await openTab("poems");
  assert.deepEqual(await poems(), before);
  await openTeam();
  assert.equal(await followers.count(), 1);
  await openTeam(client);
  assert.equal(await followers.count(), 2);
  await page.goBack();
});

// The ID of a team in a select.
const teamIn = (field, name) =>
  field("Team").locator("option", { hasText: name }).getAttribute("value");

// The form of a new project offers each team, and none.
const added = proveDemo(async (demo) => {
  const { map, dialog, button, pickFolder, tabs } = demo;
  const { bot, card, closed } = teamOf(demo);
  const group = dialog.getByRole("group", { name: "Bots", exact: true });
  await button("Projects").click();
  await button("Add project").click();
  await pickFolder("pantry");
  await group.getByText("You chose My team last").waitFor();
  await button("Change bots").click();
  const names = ["Follow My team", "Follow " + client, "No team"];
  for (const name of names)
    assert.equal(
      await group.getByLabel(name, { exact: true }).isChecked(),
      name === names[0],
    );
  // The reason is about the proposed team, so another choice has none.
  const reason = group.getByText("You chose My team last");
  for (const name of [names[2], names[1]]) {
    await group.getByLabel(name, { exact: true }).check();
    assert.equal(await reason.count(), 0);
  }
  await group.getByText("Claude in Paseo:").waitFor();
  await group.getByText("Each later change of Client work").waitFor();
  await viewsOf(demo)("add");
  await button("Add").click();
  await closed();
  await tabs.getByText("Team").click();
  await bot("Mason").waitFor();
  await map.getByRole("region", { name: client, exact: true }).waitFor();
  // The next project of this owner starts with it.
  await button("Projects").click();
  await button("Add project").click();
  await pickFolder("bakery");
  await group
    .getByText("You chose Client work last for a repository of sample-owner.")
    .waitFor();
  await button("Cancel").click();
  await closed();
  await button("Teams").click();
  await card(client).getByText("5 bots · 2 projects").waitFor();
});

// Two projects of one folder have one team, and the form says why.
const shared = proveDemo(async (demo) => {
  const { map, dialog, button } = demo;
  await button("Teams").click();
  await map.getByLabel(/^Android/).check();
  await map.getByRole("button", { name: "Choose a team" }).click();
  await dialog
    .getByText("These projects share their bots, so they get the same team.")
    .waitFor();
});

// A bot goes to another team, in the place of one or as a new one.
const copied = proveDemo(async (demo) => {
  const { dialog, button, field } = demo;
  const parts = teamOf(demo);
  const { answer, bot, bots, closed, effect, openTab, openTeam } = parts;
  await openTeam();
  // With the keyboard, from the bot to the answer.
  await press(bot("Reader"));
  await press(button("Copy to another team"));
  await dialog
    .getByRole("heading", { name: "Copy Reader to another team" })
    .waitFor();
  assert.equal(await field("Bot to replace").locator("option").count(), 2);
  await dialog.getByRole("region", { name: "What changes" }).waitFor();
  // The bot of the other team keeps its account, until the owner asks for the whole bot.
  const account = dialog.getByText("Account", { exact: true });
  assert.equal(await account.count(), 0);
  await dialog.getByLabel(/^Also copy the tool/).check();
  await account.waitFor();
  await viewsOf(demo)("copy");
  await press(dialog.getByLabel(/^Also copy the tool/), { use: "Space" });
  await field("Bot to replace").selectOption({ label: "A new bot" });
  await dialog.getByLabel("Name", { exact: true }).fill("Second Reader");
  await viewsOf(demo)("copy-new");
  await press(button("Copy to " + client));
  await effect("Invoices")
    .getByText(/Second Reader/)
    .first()
    .waitFor();
  await press(answer("Update 1 project"));
  await closed();
  await openTeam(client);
  await bot("Second Reader").waitFor();
  assert.equal(await bots.count(), 6);
  await openTab("invoices");
  await bot("Second Reader").waitFor();
  await openTeam();
  assert.equal(await bots.count(), 6);
});

// A team from its start to its end, with the keyboard only.
const whole = proveDemo(async (demo) => {
  const { page, map, dialog, button, field, narrow, wide, fits } = demo;
  const parts = teamOf(demo);
  const { all, bots, card, closed, followers, question, toast } = parts;
  const { openTab, openTeam } = parts;
  const { keyboard } = page;
  const views = viewsOf(demo);
  await button("Teams").click();
  await press(button("New team"));
  const name = dialog.getByLabel("Name of the team");
  await press(name, { use: "End" });
  await keyboard.type("client WORK");
  await dialog
    .getByText("Another team is called Client work. Choose another name.")
    .waitFor();
  assert(await button("Create team").isDisabled());
  await keyboard.press("ControlOrMeta+a");
  await keyboard.type("Tools");
  await press(dialog.getByLabel("Nothing", { exact: true }), {
    use: "ArrowDown",
  });
  assert(await dialog.getByLabel("A copy of a team").isChecked());
  await field("Team to copy").selectOption({ label: client });
  await views("new");
  await press(button("Create team"));
  await closed();
  await toast.getByText("Tools created").waitFor();
  await map.getByRole("heading", { level: 1, name: "Tools" }).waitFor();
  assert.equal(await bots.count(), 5);
  await map.getByText("the projects that follow Tools change too").waitFor();
  // Without a project, it says what its bots find on every other computer.
  const others = map.getByRole("region", { name: "Other computers" });
  const allowed = others
    .getByRole("listitem")
    .filter({ hasText: "Studio: Claude (Shared), which you allowed" });
  await allowed.first().waitFor();
  await allowed.getByText("Old laptop: does not answer").first().waitFor();
  await areaViewsOf(demo)("other-computers", others);

  await press(button("Rename"));
  await press(name, { use: "End" });
  await keyboard.press("ControlOrMeta+a");
  await keyboard.type("Open source");
  await views("rename");
  await keyboard.press("Enter");
  await closed();
  await map.getByRole("heading", { level: 1, name: "Open source" }).waitFor();

  // A project follows it, so it cannot go away yet.
  await openTab("invoices");
  await press(button("Choose another team"));
  await field("Team").selectOption({ label: "Open source" });
  await press(button("Follow Open source"));
  await closed();
  await openTeam("Open source");
  assert.equal(await followers.count(), 1);
  // Its only project runs on this Mac.
  assert.equal(await others.count(), 0);
  await narrow();
  assert(await fits(map));
  await touchable(map.locator(".team-actions > *"));
  await wide();
  await press(button("Delete"));
  await dialog.getByText("This project follows Open source.").waitFor();
  assert.equal(await button("Delete team").count(), 0);
  await views("delete-followed");
  await press(button("Stop following"));
  await dialog.getByText("No project follows it.").waitFor();
  await views("delete");
  await press(button("Delete team"));
  await toast.getByText("Open source deleted").waitFor();
  await closed();
  assert.equal(new URL(page.url()).hash, "#teams");
  assert.equal(await card("Open source").count(), 0);
  assert.equal(await question.count(), 0);
  // The project keeps its bots.
  await all.filter({ hasText: "Invoices" }).waitFor();
  await openTab("invoices");
  assert.equal(await bots.count(), 5);
  await button("Choose a team").waitFor();
});

// The other way to delete a team: its projects get another one first.
const moved = proveDemo(async (demo) => {
  const { map, dialog, button, field } = demo;
  const { card, closed, followers, line, openTeam, start } = teamOf(demo);
  await openTeam(client);
  await button("Delete").click();
  await button("Give it another team").click();
  assert.equal(
    await field("Team").inputValue(),
    await teamIn(field, "My team"),
  );
  // One bot cannot work there, so nothing changes until the owner decides about it.
  const invoices = start("Invoices");
  await invoices
    .getByRole("alert")
    .getByText(/^Helper uses Orca, .* Nothing was changed\.$/)
    .waitFor();
  assert(await button("Follow My team").isDisabled());
  await line(invoices, "Helper").getByLabel("Keep for this project").check();
  await button("Follow My team").click();
  await closed();
  await openTeam();
  await followers.filter({ hasText: "Invoices" }).waitFor();
  await openTeam(client);
  await button("Delete").click();
  await dialog.getByText("No project follows it.").waitFor();
  await button("Delete team").click();
  await closed();
  await map.getByRole("button", { name: "New team" }).waitFor();
  assert.equal(await card(client).count(), 0);
  assert.equal(await card("My team").count(), 1);
});

// A team without bots says what to do first, and what goes away with it.
const empty = proveDemo(async (demo) => {
  const { map, dialog, button } = demo;
  const { closed, openTeam } = teamOf(demo);
  await button("Teams").click();
  await areaViewsOf(demo)("list", map);
  await button("New team").click();
  await dialog.getByLabel("Name of the team").fill("Tools");
  await button("Create team").click();
  await closed();
  await map
    .getByText("Add a bot first. Then choose them on the page")
    .waitFor();
  await button("Delete").click();
  await dialog.getByText("Its workflow goes away.").waitFor();
  assert.equal(await dialog.getByText("0 bots").count(), 0);
  await viewsOf(demo)("delete-empty");
  await button("Delete team").click();
  await closed();
  await openTeam();
  const other = map.getByText("Add a bot first");
  assert.equal(await other.count(), 0);
});

// A project can still run on a computer that is turned off. Nothing starts there, so the page of
// its team does not say what its bots would find.
const turnedOff = proveDemo(async (demo) => {
  const { page, map, dialog, button, field } = demo;
  const { closed, followers, openTab, openTeam } = teamOf(demo);
  await openTab("lighthouse", "workflow");
  await map.getByLabel("Runs on").selectOption("Old laptop");
  await openTab("lighthouse");
  await button("Choose a team").click();
  await field("Team").selectOption({ label: client });
  await button("Follow " + client).click();
  await closed();
  await openTeam(client);
  const lighthouse = followers.filter({ hasText: "Lighthouse" });
  await lighthouse.waitFor();
  const others = map.getByRole("region", { name: "Other computers" });
  await others.getByText("Old laptop: does not answer").first().waitFor();
  assert.equal(await others.getByText(/^Studio/).count(), 0);

  // It has no more work, so it can be turned off.
  await openTab("lighthouse", "overview");
  await map
    .getByRole("button", { name: /Sound the horn/ })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Cancel plan" }).click();
  await dialog
    .getByRole("button", { name: "Cancel plan" })
    .waitFor({ state: "detached" });
  await page.evaluate(() => (location.hash = "settings"));
  const isOn = map.getByRole("switch", { name: "Use Old laptop" });
  await isOn.click();
  await map
    .locator(".computer", { hasText: "Old laptop" })
    .getByText("Off", { exact: true })
    .waitFor();
  assert(!(await isOn.isChecked()));
  await openTeam(client);
  await lighthouse.waitFor();
  assert.equal(await others.count(), 0);
});

// A project leaves its team with a bot of its own, and gives it back when it returns.
const returned = proveDemo(async (demo) => {
  const { button, dialog } = demo;
  const { answer, bot, closed, line, openTab, openTeam, start } = teamOf(demo);
  const invoices = start("Invoices");
  // My team then has no bot of the kind of Scribe.
  await openTeam();
  await bot("Sage").click();
  await button("Delete").click();
  await answer("Update 2 projects").click();
  await closed();
  await openTab("invoices");
  await bot("Scribe").click();
  await button("Change").click();
  await dialog.getByLabel(/^Instructions of Client work/).fill("Write less.");
  await button("Save bot").click();
  await answer("Only here").click();
  await closed();
  await button("Choose another team").click();
  await line(invoices, "Helper").getByLabel("Keep for this project").check();
  await button("Follow My team").click();
  await closed();
  await bot("Scribe").waitFor();

  await button("Choose another team").click();
  const twice = invoices.getByText(
    "Invoices has two bots with the name Scribe",
  );
  await twice.waitFor();
  const scribe = line(invoices, "Scribe");
  await scribe.getByText("New in this project").waitFor();
  await scribe.getByLabel("Which bot is it here?").selectOption({ index: 0 });
  await scribe.getByText("Takes the place of Scribe").waitFor();
  await scribe.getByLabel("Keep for this project").check();
  await twice.waitFor({ state: "hidden" });
  await viewsOf(demo)("returned");
  await button("Follow " + client).click();
  await closed();
  assert.equal(await bot("Scribe").count(), 1);
});

await Promise.all([changes, added, shared, copied]);
await Promise.all([whole, moved, empty, returned, turnedOff]);
