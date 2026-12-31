import assert from "node:assert/strict";
import { assistant, chatPrompt, chatRules } from "../shared/chat.ts";
import { nameLimit } from "../shared/schema/bots.ts";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { missed, sends, toast, tryAgain } from "./lib/clicks.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { useTheme } from "./lib/views.mjs";

// The parts of the page that every step below uses.
function chatTools({ page, map, dialog, button, narrow, wide, fits, shot }) {
  const row = map.getByRole("group", { name: "Conversations" });
  const groups = row.locator(".project-chat");
  const focus = page.locator(":focus");
  // One conversation, by its teammate. Without one, it is the project chat.
  function talk(name) {
    const group = groups.filter({ hasText: name ?? "Project chat" });
    const more = group.getByRole("button", {
      name: name
        ? "Change the conversation with " + name
        : "Change the project chat",
      exact: true,
    });
    const face = group.locator("a, button").first();
    return {
      group,
      more,
      face,
      open: () => face.click(),
      async choose(step) {
        await more.click();
        await group.locator(".menu").getByText(step).click();
        await dialog.waitFor();
      },
    };
  }
  return {
    row,
    groups,
    talk,
    // Where the keyboard goes on from.
    focusOn: (target) => target.and(focus).waitFor(),
    // The same view in both themes, and on a phone.
    async views(title, area = dialog) {
      await shot(title + "-dark");
      await useTheme(page, "light");
      await shot(title + "-light");
      await useTheme(page, "dark");
      await narrow();
      assert(await fits(area), title);
      await shot(title + "-phone");
      await wide();
    },
    says: (text) => dialog.getByText(text).first().waitFor(),
    toast: (text) => toast(page, text),
    start: button("Start conversation"),
    link: button("Link conversation"),
  };
}

// The demo has a project with two conversations, one without, and one whose
// conversation was deleted.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, field, mate, tabs, shot } =
    demo;
  const { narrow, wide, fits, preview, working } = demo;
  const { row, groups, talk, focusOn, views, says, toast, start, link } =
    chatTools(demo);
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

// What the page sends, and what it says when the answer is another one.
await prove(async (tools) => {
  const { page, base, map, dialog, button, mate, tabs, shot } = tools;
  const { narrow, fits } = tools;
  const { row, groups, talk, focusOn, views, says, start, link } =
    chatTools(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const teammate = bot("p1", "Guide", {
    kind: "assistant",
    picture: "duck",
    instructions: "Only answer questions.",
  });
  synthetic.bots.push(teammate);
  const { group, more, face, open, choose } = talk("Guide");
  const free = {
    ...synthetic.agents[0],
    id: "free",
    title: "Older conversation",
    status: "idle",
    url: undefined,
    taskLinks: undefined,
    workspace: { id: "p1", name: "Main checkout" },
  };
  const taken = { ...free, id: "taken", title: "Taken", chat: "another" };
  const talkTo = {
    ...free,
    id: "talk",
    title: "Current conversation",
    chat: projectId,
    url: "paseo://h/local/agent/talk",
  };
  const conversation = (state, more) => ({
    ...{ id: crypto.randomUUID(), projectId, orchestrator: "paseo", state },
    ...more,
  });
  // What the project has. The first agent is the one of the conversation.
  const now = (state, agents = [], botId = teammate.id) => {
    synthetic.chats = [conversation(state, { botId, agentId: agents[0]?.id })];
    synthetic.agents = scoped.agents = [free, taken, ...agents];
  };
  const requests = [];
  // Each answers one request, at once or later.
  const answers = [];
  await page.route("**/api/chats", async (route) => {
    requests.push(chatRequest.parse(route.request().postDataJSON()));
    const answer = await answers.shift();
    return answer ? route.fulfill(answer) : route.abort();
  });
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId);
    await row.waitFor();
  };

  // Paseo opens the exact conversation, also from a paired device.
  now({ kind: "open" }, [talkTo]);
  await visit();
  const address = () =>
    group.getByRole("link", { name: "Guide" }).getAttribute("href");
  assert.equal(await address(), talkTo.url);
  const device = await pairedDevice(page, base);
  await page.goto(device + "/#projects/" + projectId);
  assert.equal(await address(), talkTo.url);

  // Orca opens nothing there, so Ducky says which title to look for.
  const inOrca = { ...talkTo, orchestrator: "orca", url: undefined };
  now({ kind: "open" }, [{ ...inOrca, canOpen: true }]);
  synthetic.chats[0].orchestrator = "orca";
  await page.goto("about:blank");
  await page.goto(device + "/#projects/" + projectId);
  await open();
  await says("Orca can open this conversation only on your Mac.");
  await says("look for “Current conversation”");
  await button("Close").first().click();

  // On the Mac it opens, and the keyboard goes on from there after the answer.
  let opened;
  await page.route("**/api/action", async (route) => {
    await new Promise((resolve) => (opened = resolve));
    return route.fulfill({ json: { ok: true } });
  });
  await visit();
  await face.focus();
  await page.keyboard.press("Enter");
  await group.locator("[aria-disabled=true]").waitFor();
  opened();
  await page.getByText("Look for “Current conversation”.").waitFor();
  await focusOn(face);

  // A permission shows on the button, in words, and nowhere else.
  now({ kind: "open" }, [{ ...talkTo, status: "waiting" }]);
  await visit();
  await group.getByRole("link", { name: "Guide Waits for you" }).waitFor();
  await map.getByRole("button", { name: /^Board/ }).click();
  assert.equal(await map.getByText("Current conversation").count(), 0);
  await views("permission", map);

  // Its tool does not answer. Ducky keeps the link.
  now({ kind: "unchecked", reason: "Paseo did not answer." });
  await visit();
  await open();
  await says(
    "Ducky cannot check this conversation now, and keeps the link. Paseo did not answer.",
  );
  assert.equal(await button("Start a conversation").count(), 0);
  await shot("unchecked");
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await more.waitFor();

  // A start without an answer. A retry repeats the same request.
  synthetic.chats = [];
  await visit();
  await open();
  await button("Start a conversation").click();
  // The only teammate is chosen.
  await dialog.getByText("Paseo · Codex · Default model").waitFor();
  await start.dblclick();
  await dialog.waitFor({ state: "hidden" });
  const note = map.locator(".conversations + .click-note");
  await note.getByText("Ducky gave no answer about Guide").waitFor();
  await tryAgain(note);
  await says("Try again here. This does not start a second one.");
  await views("no-answer");
  assert.equal(requests.length, 1);
  const unknown = {
    assignment: { status: "uncertain", orchestrator: "paseo" },
  };
  let reply;
  answers.push(new Promise((resolve) => (reply = resolve)));
  assert(await dialog.getByLabel("First question (optional)").isDisabled());
  await button("Try again").click();
  // Its row says it at once, and a refresh changes nothing.
  await dialog.waitFor({ state: "hidden" });
  await groups.getByText("Starting…").waitFor();
  const read = page.waitForResponse((r) => r.url().includes("/api/snapshot"));
  await page.clock.runFor(16000);
  await read;
  await groups.getByText("Starting…").waitFor();
  now({ kind: "unconfirmed" });
  const first = synthetic.chats[0].id;
  reply({ json: unknown });
  await note
    .getByText("Not confirmed. Look in Paseo before you start another one.")
    .waitFor();
  assert.deepEqual(requests[0], requests[1]);
  const { id, prompt, ...sent } = requests[0];
  assert.deepEqual(sent, {
    type: "start",
    projectId,
    orchestrator: "paseo",
    provider: "codex",
    account: "one",
    bot: { id: teammate.id, instructions: teammate.instructions },
    instructions: "",
  });
  assert.equal(
    prompt,
    chatPrompt(project, { bot: teammate, instructions: "" }, false),
  );
  assert(prompt.includes(chatRules(project)));
  await group.getByRole("button", { name: "Guide Not confirmed" }).waitFor();
  await open();
  await says("Ducky does not know if this conversation started.");
  await views("unconfirmed");

  // Another device was faster. The link names the conversation that this page showed.
  await button("Link an existing one").click();
  await says("The earlier conversation stays in Paseo, if it started.");
  assert(await dialog.getByRole("radio", { name: /^Taken/ }).isDisabled());
  await dialog.getByRole("radio", { name: /^Older conversation/ }).check();
  answers.push({
    status: 409,
    json: { error: "This project has another conversation now." },
  });
  await link.dblclick();
  await note.getByText("This project has another conversation now.").waitFor();
  const { id: linkId, ...linked } = requests[2];
  assert.deepEqual(linked, {
    type: "link",
    projectId,
    replaces: first,
    agentId: "free",
    botId: teammate.id,
  });
  assert.notEqual(linkId, id);
  // The same choice is there again.
  await tryAgain(note);
  assert(
    await dialog
      .getByRole("radio", { name: /^Older conversation/ })
      .isChecked(),
  );
  await button("Cancel").click();

  await choose("Unlink");
  answers.push({ json: { ok: true } });
  await sends(page, "/api/chats", () => button("Unlink").dblclick());
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(requests.slice(3), [
    { type: "unlink", id: first, projectId },
  ]);

  // One without a teammate keeps its name until the owner gives it one, which links the
  // same agent again.
  const plain = talk();
  now({ kind: "open" }, [talkTo], null);
  delete synthetic.chats[0].botId;
  const [{ id: old }] = synthetic.chats;
  await visit();
  assert.deepEqual(await groups.allInnerTexts(), [
    "Project chat",
    "Guide\nNo conversation",
  ]);
  await views("without-teammate", map);
  // Nothing names the teammate that started this agent before.
  synthetic.assignments = [
    {
      ...{ requestId: crypto.randomUUID(), projectId, agentId: "talk" },
      ...{ botId: teammate.id, profile: "project-chat", status: "started" },
      ...{ orchestrator: "paseo", provider: "codex" },
      createdAt: new Date().toISOString(),
    },
  ];
  await visit();
  await tabs.getByText("Team").click();
  const talked = map.locator(".session", { hasText: talkTo.title });
  await talked.waitFor();
  assert.equal(await talked.getByText("Guide").count(), 0);
  await talked.locator(".row").click();
  await says("This conversation is about Example project, not about a task.");
  assert.equal(await dialog.getByText("Guide").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await plain.choose("Give it a teammate");
  assert(await mate("Guide").isChecked());
  const rules = chatRules(project) + "\nOnly answer questions.";
  assert.equal(await dialog.locator("pre").textContent(), rules);
  await button("Give teammate").dblclick();
  await note.getByText("Ducky gave no answer about Guide").waitFor();
  await tryAgain(note);
  answers.push({ json: { ok: true } });
  await sends(page, "/api/chats", () => button("Give teammate").click());
  await dialog.waitFor({ state: "hidden" });
  const [gave, again] = requests.slice(4);
  assert.deepEqual(gave, again);
  const { id: givenId, ...given } = gave;
  assert.deepEqual(given, {
    type: "link",
    projectId,
    replaces: old,
    agentId: "talk",
    botId: teammate.id,
  });
  // A new one with a teammate takes its place too.
  await plain.choose("Start a new one");
  answers.push({ json: unknown });
  await sends(page, "/api/chats", () => start.click());
  await dialog.waitFor({ state: "hidden" });
  assert.equal(requests.at(-1).replaces, old);
  assert.equal(requests.at(-1).bot.id, teammate.id);
  // The teammate of the list is that of the agent, as the project knows it.
  await groups.nth(1).getByRole("button", { name: "Guide" }).click();
  await button("Link an existing one").click();
  await says("Project chat. Its menu can give it a teammate");
  await button("Cancel").click();

  // Four teammates, one that was deleted and one of another kind. Each sign is on its
  // own conversation.
  const long = "Helper who compares the releases of the last fourteen months";
  const names = [long, "Planner", "Scout"];
  const [compares, plans, scouts] = names.map((name) =>
    bot("p1", name, { kind: "assistant", picture: "cat" }),
  );
  const gone = bot("p1", "Old hand", { kind: "assistant", deleted: true });
  const moved = bot("p1", "Mover");
  synthetic.bots.push(compares, plans, scouts, gone, moved);
  const waiting = { ...talkTo, status: "waiting" };
  const last = { ...talkTo, id: "last" };
  synthetic.agents = scoped.agents = [free, waiting, last];
  synthetic.chats = [
    conversation({ kind: "gone" }, { botId: teammate.id, agentId: "lost" }),
    conversation({ kind: "open" }, { botId: compares.id, agentId: "talk" }),
    conversation({ kind: "unconfirmed" }, { botId: plans.id }),
    conversation({ kind: "open" }, { botId: gone.id, agentId: "last" }),
    conversation({ kind: "gone" }, { botId: moved.id, agentId: "away" }),
  ];
  await visit();
  assert.deepEqual(await groups.allInnerTexts(), [
    "Guide\nGone",
    long + "\nWaits for you",
    "Planner\nNot confirmed",
    "Scout\nNo conversation",
    "Old hand\nDeleted",
    "Mover\nAnother kind\nGone",
  ]);
  // A form keeps its teammate, also when another device deletes it.
  await talk("Scout").open();
  await button("Link an existing one").click();
  await dialog.getByRole("radio", { name: /^Older conversation/ }).check();
  scouts.deleted = true;
  await later(page.locator(".project-chat", { hasText: "Scout" }), {
    state: "hidden",
    within: 40000,
  });
  answers.push({ status: 409, json: { error: "This teammate left." } });
  await link.click();
  // Its row is gone, so a notice says it.
  await missed(page).getByText("This teammate left.").waitFor();
  assert.equal(requests.at(-1).botId, scouts.id);
  scouts.deleted = false;
  await visit();
  // Nobody can start another one for a teammate that left.
  await talk("Mover").open();
  await says("This bot is of another kind now, so you can only unlink");
  assert.equal(await button("Start a conversation").count(), 0);
  await views("left");
  await button("Unlink").click();
  await says("This conversation is not in Paseo any more.");
  await button("Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  await views("four", map);
  await narrow();
  assert.equal(long.length, nameLimit);
  for (const el of await groups.all()) {
    const { x, width } = await el.boundingBox();
    assert(x >= 0 && x + width <= 390);
  }
  await useTheme(page, "light");
  assert(await fits(map));
  await shot("four-phone-light");
  await talk(long).more.click();
  await views("four-menu", map);
});
