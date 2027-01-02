import assert from "node:assert/strict";
import { assistant } from "../shared/chat.ts";
import { proveDemo } from "./lib/demo.mjs";
import { chatTools } from "./lib/chat.mjs";

// The demo has a project with two conversations, one without, and one whose
// conversation was deleted.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, field, mate, tabs } = demo;
  const { shot, narrow, wide, fits, preview, working } = demo;
  const { row, groups, talk, focusOn, views, says, toast } = chatTools(demo);
  const { start, link } = chatTools(demo);
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id);
    await row.waitFor();
  };
  const session = (title) => map.locator(".session").filter({ hasText: title });
  const question = dialog.getByLabel("First question (optional)");
  const running = map
    .locator(".summaries button")
    .filter({ hasText: "Running" });
  const overview = () => nav.getByRole("button", { name: /^Overview/ }).click();
  const name = dialog.getByLabel("Name");
  const words = dialog.getByLabel(/^Instructions of this bot/);
  const [helper, planner] = [talk("Assistant"), talk("Release planner")];
  const key = (name) => page.keyboard.press(name);
  // A dialog whose focused button goes away takes the focus again in the next frame.
  const focus = async (target) => {
    await target.click({ trial: true });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await target.focus();
  };
  // Only with the keyboard, once the page can take it.
  const enter = async (target) => {
    await focus(target);
    await key("Enter");
  };

  // One click opens each, from every tab.
  await project("browser");
  assert.deepEqual(await groups.allInnerTexts(), [
    "Assistant",
    "Release planner",
    "Chief of Staff",
  ]);
  await views("open", map);
  for (const tab of [
    "Team",
    "Tasks",
    "Workflow",
    "Results",
    "Code",
    "Overview",
  ]) {
    await tabs.getByText(tab).click();
    assert(await row.isVisible(), tab);
  }
  const looks = (title) =>
    toast(`Orca shows the folder of this project. Look for “${title}”.`);
  await planner.open();
  await looks("Plan the next release");
  await enter(helper.face);
  await looks("Assistant");
  await focusOn(helper.face);
  assert.equal(await dialog.count(), 0);
  // They are quiet, except in the list of the agents of their project, which names
  // the teammate.
  assert.equal(await map.getByText("Plan the next release").count(), 0);
  await tabs.getByText("Team").click();
  const marked = session("Plan the next release");
  await marked.getByText("Project chat", { exact: true }).waitFor();
  await marked.getByText("Release planner").waitFor();
  await marked.getByText("About the project").waitFor();
  await session("Assistant").locator(".bot-tag").waitFor();
  await shot("agents-dark");
  await marked.locator(".row").click();
  await says(
    "This conversation with Release planner is about Browser, not about a task.",
  );
  for (const name of ["Mark as finished", "New agent", "Reuse agent"])
    assert.equal(await button(name).count(), 0, name);
  for (const name of ["Last message", /^Changes/])
    assert.equal(await dialog.getByRole("heading", { name }).count(), 0);
  await shot("details-dark");
  await key("Escape");

  // The keyboard reaches each menu, and the focus comes back to it.
  await enter(planner.more);
  const items = planner.group.locator(".menu button");
  await items.first().waitFor();
  assert.deepEqual(await items.allInnerTexts(), [
    "Use the name of the teammate",
    "Start a new one",
    "Link another one",
    "Unlink",
  ]);
  await views("menu", map);
  for (let n = 1; n < 4; n++) await key("Tab");
  await key("Enter");
  await dialog.getByRole("heading", { name: "Unlink this" }).waitFor();
  await says("Release planner");
  await says("This conversation stays in Orca. Ducky does not stop");
  await views("unlink");
  await key("Escape");
  await dialog.waitFor({ state: "hidden" });
  await focusOn(planner.more);
  await key("Enter");
  await enter(items.last());
  await enter(button("Unlink"));
  await toast("Conversation unlinked");
  // Its menu is gone, so the focus goes to its teammate. The other one is the same.
  await focusOn(planner.face);
  assert.deepEqual(await groups.allInnerTexts(), [
    "Assistant",
    "Release planner\nNo conversation",
    "Chief of Staff",
  ]);
  assert.equal(await planner.more.count(), 0);
  await helper.more.waitFor();
  await views("one-without", map);
  // Now it is an agent like the others, outside the workspace of this project.
  await tabs.getByText("Team").click();
  assert.equal(await session("Plan the next release").count(), 0);
  await session("Assistant").waitFor();
  await overview();
  await key("Control+k");
  await dialog.getByLabel("Search").fill("Plan the next release");
  await key("Enter");
  await button("Mark as finished").or(dialog.getByText("Finished")).waitFor();
  await key("Escape");

  // The keyboard links it again, for the same teammate.
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await enter(planner.face);
  await says("This teammate has no conversation in this project.");
  await views("teammate-choice");
  await enter(button("Link an existing one"));
  const ideas = dialog.getByRole("radio", { name: /^Assistant/ });
  assert(await ideas.isDisabled());
  await says("Conversation of Assistant");
  await focus(dialog.getByRole("radio", { name: /^Plan the next/ }));
  await key("Space");
  await button("Copy the rules").click();
  await page.locator(".toast").getByText("Rules copied").waitFor();
  const pasted = () => page.evaluate(() => navigator.clipboard.readText());
  // Its instructions come after the rules.
  assert.match(await pasted(), /^This conversation is about the project Brow/);
  assert.match(await pasted(), /\nSay what is ready for the next release, and/);
  await views("teammate-link");
  await enter(link);
  await toast("Conversation linked");
  await planner.more.waitFor();
  await focusOn(planner.face);

  // A new one of one teammate leaves the other. The form shows only this teammate.
  await helper.choose("Start a new one");
  await says("The earlier conversation stays in Orca.");
  assert.equal(await dialog.locator(".cards .mate").count(), 1);
  assert(await mate("Assistant").isChecked());
  await question.fill("Which ideas fit this month?");
  await enter(start);
  await toast("Conversation started");
  await focusOn(helper.more);
  await tabs.getByText("Team").click();
  await session("Assistant")
    .getByText("Project chat", { exact: true })
    .waitFor();
  await marked.getByText("Project chat", { exact: true }).waitFor();
  assert.equal(await session("Assistant").count(), 1);
  // Both have the same name, so the panel tells that it is the new one.
  await session("Assistant").locator(".row").click();
  await says("This conversation with Assistant is about Browser");
  assert.equal(await dialog.getByText("demo-assistant").count(), 0);
  await key("Escape");

  // The delete of a teammate says what stays.
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Release planner" }).click();
  await button("Delete").click();
  await says(
    "Its conversation stays in Orca. Ducky does not stop, archive or delete it. It stays on the page of Browser until you unlink it there.",
  );
  await views("delete-teammate");
  await button("Delete bot").click();
  await toast("Bot deleted");
  assert.deepEqual(await groups.allInnerTexts(), [
    "Assistant",
    "Chief of Staff",
    "Release planner\nDeleted",
  ]);
  await views("deleted", map);
  await planner.open();
  await looks("Plan the next release");
  await marked.getByText("Release planner").waitFor();
  await enter(planner.more);
  await focusOn(items.first());
  assert.deepEqual(await items.allInnerTexts(), ["Unlink"]);
  await key("Enter");
  await enter(button("Unlink"));
  await toast("Conversation unlinked");
  assert.deepEqual(await groups.allInnerTexts(), [
    "Assistant",
    "Chief of Staff",
  ]);
  await focusOn(helper.face);

  // One without a teammate, which its tool does not have any more.
  await project("recipes");
  const plain = talk();
  await plain.group
    .getByRole("button", { name: "Project chat Gone" })
    .waitFor();
  await narrow();
  assert(await fits(map));
  await shot("gone-button-phone");
  await wide();
  await plain.more.click();
  // Nobody can get what is gone.
  assert.deepEqual(await plain.group.locator(".menu button").allInnerTexts(), [
    "Start a new one",
    "Link another one",
    "Unlink",
  ]);
  await key("Escape");
  await plain.open();
  await says("Paseo does not have this conversation any more.");
  await views("gone");
  await button("Start a conversation").click();
  await says("The earlier conversation is not in Paseo any more.");
  await button("Cancel").click();
  await focusOn(plain.face);

  // A project without one, and without a bot for it.
  await project("notes");
  assert.deepEqual(await groups.allInnerTexts(), [
    "Project chat\nNo conversation",
  ]);
  assert.equal(await plain.more.count(), 0);
  await overview();
  const count = await running.innerText();
  await button("Projects").click();
  await map.getByText("notes", { exact: true }).click();
  await plain.open();
  await says("One conversation with an AI teammate");
  await views("choice");
  await button("Start a conversation").click();
  await says("without a new worktree or branch");
  await question.fill("Which part of the search is slow?");
  await says("This needs an Assistant, and this project has none.");
  assert(await start.isDisabled());
  await views("no-bot");
  // The first teammate is an assistant, which the owner can change before saving.
  await button("Create a bot").click();
  assert.equal(await name.inputValue(), "Researcher");
  assert.equal(await words.inputValue(), assistant.instructions);
  assert(await dialog.getByRole("radio", { name: "duck" }).isChecked());
  const creates = dialog.getByLabel("Can create issues");
  assert.equal(await creates.isChecked(), false);
  await says("It gives you the text of an issue, and creates nothing.");
  await views("bot");
  await name.fill("Scout");
  await words.fill("Prepare issues.");
  await dialog.getByRole("radio", { name: "fish" }).check();
  await creates.check();
  await button("Create bot").click();
  assert(await mate("Scout").isChecked());
  // The form kept the question, and its prompt can be read whole.
  assert.equal(
    await question.inputValue(),
    "Which part of the search is slow?",
  );
  await dialog.getByText(/Prompt preview/).click();
  await preview.getByText(/Which part of the search is slow\?$/).waitFor();
  const prompt = await preview.innerText();
  assert.match(prompt, /Never switch branch, commit, stash/);
  assert.match(prompt, /only after the owner said yes to it/);
  assert.match(prompt, /Prepare issues\.\nWhich part of the search is slow\?$/);
  await views("start");
  await start.dblclick();
  await toast("Conversation started");
  const scout = talk("Scout");
  await scout.more.waitFor();
  assert.deepEqual(await groups.allInnerTexts(), ["Scout"]);
  // It works, and only its own tab says so.
  await map.getByRole("button", { name: /^Board/ }).click();
  await working.waitFor();
  // The one in Conversations.
  assert.equal(await map.getByText("Scout").count(), 1);
  assert.equal(await page.locator(".rail").getByText("Scout").count(), 0);
  await tabs.getByText("Overview").click();
  await map.getByRole("heading", { name: /^Ready to start/ }).waitFor();
  assert.equal(await map.getByText("Scout").count(), 1);
  await tabs.getByText("Team").click();
  await session("Scout").getByText("Project chat", { exact: true }).waitFor();
  await session("Scout").locator(".bot-tag").waitFor();
  assert.equal(await session("Scout").count(), 1);
  await overview();
  assert.equal(await running.innerText(), count);
  await button("Projects").click();
  await map.getByText("notes", { exact: true }).click();
  await tabs.getByText("Team").click();

  // Another one replaces it. The earlier one stays, as an agent like the others.
  await scout.choose("Link another one");
  await says("The earlier conversation stays in Paseo. Ducky does not stop");
  await says("The rules below were not given to it.");
  const current = dialog.getByRole("radio", { name: /^Scout/ });
  assert(await current.isDisabled());
  assert(await link.isDisabled());
  await button("Copy the rules").click();
  await page.locator(".toast").getByText("Rules copied").waitFor();
  // They are those of its teammate, which can create issues.
  assert.match(await pasted(), /^This conversation is about the project notes/);
  assert.match(await pasted(), /only after the owner said yes to it/);
  assert.match(await pasted(), /\nPrepare issues\.$/);
  await dialog.getByRole("radio", { name: /^Ideas for shared notes/ }).check();
  await views("link");
  await link.click();
  await toast("Conversation linked");
  await session("Ideas for shared notes")
    .getByText("Project chat", { exact: true })
    .waitFor();
  await session("Ideas for shared notes").getByText("Scout").waitFor();
  await session("Scout")
    .filter({ hasNotText: "Ideas for shared notes" })
    .getByText("Working", { exact: true })
    .waitFor();
  await shot("replaced-dark");

  // No other form offers the kind.
  await tabs.getByText("Tasks").click();
  await map.getByText("Paste text without its style").click();
  await demo.newAgent.click();
  await says("No bot of this project can do this.");
  await button("Create a bot").click();
  assert.equal(
    await field("Kind").locator("option", { hasText: "Assistant" }).count(),
    0,
  );
  await button("Cancel").first().click();
  // The form closes first, then the panel of the task.
  await key("Escape");
  await dialog.getByRole("heading", { name: "Paste text" }).waitFor();
  await key("Escape");
  await dialog.waitFor({ state: "hidden" });
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").click();
  await says("It can create an issue on GitHub, each after you say yes");
  await key("Escape");
  // Only the first assistant gets instructions.
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Assistant" });
  assert.equal(await name.inputValue(), "Researcher");
  assert.equal(await words.inputValue(), "");
  await button("Cancel").click();

  // The same on a phone, with a finger's worth of room.
  await narrow();
  await project("notes");
  await plain.open();
  await button("Link an existing one").click();
  await dialog.getByRole("radio", { name: /^Compare file formats/ }).check();
  await link.click();
  await toast("Conversation linked");
  // It has no teammate until the owner gives it one, here with the keyboard.
  await enter(plain.more);
  await focusOn(plain.group.locator(".menu button").first());
  assert.deepEqual(await plain.group.locator(".menu button").allInnerTexts(), [
    "Give it a teammate",
    "Start a new one",
    "Link another one",
    "Unlink",
  ]);
  await shot("give-menu-phone");
  await key("Enter");
  await says("Compare file formats");
  assert(await button("Give teammate").isDisabled());
  await wide();
  await views("give-no-bot");
  await narrow();
  // The form of a new bot proposes the assistant here too, and its words follow its kind.
  await enter(button("Create a bot"));
  assert.equal(await words.inputValue(), assistant.instructions);
  await enter(button("Create bot"));
  assert(await mate("Researcher").isChecked());
  await wide();
  await views("give");
  await narrow();
  // On a busy machine, the new conversations take the place of the button that opened
  // the dialog just before the dialog returns the focus to it. React plans its work with
  // these messages, so late ones give that order.
  await page.evaluate(() => {
    const { prototype } = MessagePort;
    const { postMessage } = prototype;
    prototype.postMessage = function (...message) {
      // The clock of the page does not hold this delay.
      scheduler.postTask(() => postMessage.apply(this, message), { delay: 20 });
    };
    window.onTime = () => {
      prototype.postMessage = postMessage;
    };
  });
  await enter(button("Give teammate"));
  await dialog.waitFor({ state: "detached" });
  await page.evaluate(() => window.onTime());
  await toast("Conversation linked");
  assert.deepEqual(await groups.allInnerTexts(), ["Researcher"]);
  await focusOn(talk("Researcher").face);
  await tabs.getByText("Team").click();
  await session("Compare file formats").getByText("Researcher").waitFor();
  await talk("Researcher").choose("Start a new one");
  await says("The earlier conversation stays in Paseo.");
  assert(await mate("Researcher").isChecked());
  assert(await fits(dialog));
  await shot("replace-phone");
  await start.click();
  await toast("Conversation started");
  await tabs.getByText("Team").click();
  await session("Researcher").waitFor();
  assert(await fits(map));
  await session("Researcher").scrollIntoViewIfNeeded();
  await shot("agents-phone");

  // The words that the owner did not write follow the kind.
  await wide();
  await project("notes");
  await tabs.getByText("Team").click();
  await button("New bot").click();
  assert.equal(await words.inputValue(), "");
  await field("Kind").selectOption({ label: "Assistant" });
  assert.equal(await name.inputValue(), "Researcher");
  assert.equal(await words.inputValue(), assistant.instructions);
  await field("Kind").selectOption({ label: "Implementer" });
  assert.equal(await words.inputValue(), "");
  await words.fill("Mine.");
  await field("Kind").selectOption({ label: "Assistant" });
  assert.equal(await words.inputValue(), "Mine.");
});
