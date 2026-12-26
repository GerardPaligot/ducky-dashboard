import assert from "node:assert/strict";
import { chatPrompt, chatRules } from "../shared/chat.ts";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";

const theme = (page, name) =>
  page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, name);

// The parts of the page that every step below uses.
function chatTools({ page, map, dialog, button, narrow, wide, fits, shot }) {
  const group = map.locator(".project-chat");
  const more = group.getByRole("button", { name: "Change the project chat" });
  return {
    group,
    more,
    open: () => group.locator("a, button").first().click(),
    async choose(step) {
      await more.click();
      await page.getByRole("menuitem", { name: step }).click();
      await dialog.waitFor();
    },
    // The same view in both themes, and on a phone.
    async views(title, area = dialog) {
      await shot(title + "-dark");
      await theme(page, "light");
      await shot(title + "-light");
      await theme(page, "dark");
      await narrow();
      assert(await fits(area), title);
      await shot(title + "-phone");
      await wide();
    },
    says: (text) => dialog.getByText(text).first().waitFor(),
    toast: async (text) => {
      const notice = page.locator(".toast").getByText(text);
      await notice.waitFor();
      await later(notice, { state: "hidden", within: 15000 });
    },
    start: button("Start conversation"),
    link: button("Link conversation"),
  };
}

// The demo has a project with a conversation, one without, and one whose conversation
// was deleted.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, field, tabs, shot } = demo;
  const { narrow, wide, fits, preview, working } = demo;
  const { group, more, open, choose, views, says, toast, start, link } =
    chatTools(demo);
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id);
    await group.waitFor();
  };
  const session = (title) => map.locator(".session").filter({ hasText: title });
  const teammate = field("Teammate");
  const question = dialog.getByLabel("First question (optional)");
  const running = map
    .locator(".summaries button")
    .filter({ hasText: "Running" });
  const overview = () => nav.getByRole("button", { name: /^Overview/ }).click();

  // One click opens it, from every tab.
  await project("browser");
  await views("open", map);
  for (const tab of ["Agents", "Bots", "Worktrees", "Activity"]) {
    await tabs.getByText(tab).click();
    assert(await group.isVisible(), tab);
  }
  await open();
  await toast(
    "Orca shows the folder of this project. Look for “Plan the next release”.",
  );
  assert.equal(await dialog.count(), 0);
  // It is quiet, except in the list of the agents of its project.
  assert.equal(await map.getByText("Plan the next release").count(), 0);
  await tabs.getByText("Agents").click();
  const marked = session("Plan the next release");
  await marked.getByText("Project chat", { exact: true }).waitFor();
  await marked.getByText("About the project").waitFor();
  await shot("agents-dark");
  await marked.locator(".row").click();
  await says("This conversation is about Browser, not about a task.");
  for (const name of ["Mark as finished", "New agent", "Reuse agent"])
    assert.equal(await button(name).count(), 0, name);
  for (const name of ["Last message", /^Changes/])
    assert.equal(await dialog.getByRole("heading", { name }).count(), 0);
  await shot("details-dark");
  await page.keyboard.press("Escape");

  // The keyboard reaches the menu, and the focus comes back to it.
  await more.focus();
  await page.keyboard.press("Enter");
  const items = page.getByRole("menuitem");
  await items.first().waitFor();
  assert.deepEqual(await items.allInnerTexts(), [
    "Start a new one",
    "Link another one",
    "Unlink",
  ]);
  await views("menu", map);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await dialog.getByRole("heading", { name: "Unlink this" }).waitFor();
  await says("This conversation stays in Orca. Ducky does not stop");
  await views("unlink");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement.ariaLabel),
    "Change the project chat",
  );
  await choose("Unlink");
  await button("Unlink").click();
  await toast("Conversation unlinked");
  assert.equal(await more.count(), 0);
  // Now it is an agent like the others, outside the workspace of this project.
  await tabs.getByText("Agents").click();
  assert.equal(await session("Plan the next release").count(), 0);
  await overview();
  await page.keyboard.press("Control+k");
  await dialog.getByLabel("Search").fill("Plan the next release");
  await page.keyboard.press("Enter");
  await button("Mark as finished").or(dialog.getByText("Finished")).waitFor();
  await page.keyboard.press("Escape");

  // One that its tool does not have any more.
  await project("recipes");
  await group.getByRole("button", { name: "Project chat Gone" }).waitFor();
  await narrow();
  assert(await fits(map));
  await shot("gone-button-phone");
  await wide();
  await open();
  await says("Paseo does not have this conversation any more.");
  await views("gone");
  await button("Start a conversation").click();
  await says("The earlier conversation is not in Paseo any more.");
  await button("Cancel").click();

  // A project without one, and without a bot for it.
  await project("notes");
  assert.equal(await more.count(), 0);
  await overview();
  const count = await running.innerText();
  await button("Projects").click();
  await map.getByText("notes", { exact: true }).click();
  await open();
  await says("One conversation with an AI teammate");
  await views("choice");
  await button("Start a conversation").click();
  await says("without a new worktree or branch");
  await question.fill("Which part of the search is slow?");
  await says("No bot of this project has the job “Talk about the project”.");
  assert(await start.isDisabled());
  await views("no-bot");
  await button("Create a bot").click();
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Teammate");
  assert(await dialog.getByRole("radio", { name: "duck" }).isChecked());
  const creates = dialog.getByLabel("Can create issues");
  assert.equal(await creates.isChecked(), false);
  await says("It gives you the text of an issue, and creates nothing.");
  await dialog.getByLabel(/^Instructions of this bot/).fill("Prepare issues.");
  await views("bot");
  await creates.check();
  await button("Create bot").click();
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
  await more.waitFor();
  // It works, and only its own tab says so.
  await tabs.getByText("Attention").click();
  await working.waitFor();
  const slow = "Which part of the search is slow?";
  assert.equal(await map.getByText(slow).count(), 0);
  assert.equal(await page.locator("article").getByText(slow).count(), 0);
  await tabs.getByText("Activity").click();
  assert.equal(await map.getByText(slow).count(), 0);
  await tabs.getByText("Agents").click();
  await session(slow).getByText("Project chat", { exact: true }).waitFor();
  await session(slow).getByText("Teammate").waitFor();
  assert.equal(await session(slow).count(), 1);
  await overview();
  assert.equal(await running.innerText(), count);
  await button("Projects").click();
  await map.getByText("notes", { exact: true }).click();
  await tabs.getByText("Agents").click();

  // Another one replaces it. The earlier one stays, as an agent like the others.
  await choose("Link another one");
  await says("The earlier conversation stays in Paseo. Ducky does not stop");
  await says("The rules below were not given to it.");
  const current = dialog.getByRole("radio", { name: /^Which part/ });
  assert(await current.isDisabled());
  assert(await link.isDisabled());
  await button("Copy the rules").click();
  await page.locator(".toast").getByText("Rules copied").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^This conversation is about the project notes/);
  assert.match(copied, /Never create or edit an issue or a task\./);
  await dialog.getByRole("radio", { name: /^Ideas for shared notes/ }).check();
  await views("link");
  await link.click();
  await toast("Conversation linked");
  await session("Ideas for shared notes")
    .getByText("Project chat", { exact: true })
    .waitFor();
  await session(slow).getByText("Working", { exact: true }).waitFor();
  await shot("replaced-dark");

  // No other form offers the job.
  await tabs.getByText("Tasks").click();
  await map.getByText("Paste text without its style").click();
  await button("New agent").click();
  await says("No bot of this project can do this.");
  await button("Create a bot").click();
  assert.equal(
    await field("Job")
      .locator("option", { hasText: "Talk about the project" })
      .count(),
    0,
  );
  await button("Cancel").first().click();
  // The form closes first, then the panel of the task.
  await page.keyboard.press("Escape");
  await dialog.getByRole("heading", { name: "Paste text" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await tabs.getByText("Bots").click();
  await map.locator(".row.bot").click();
  await says("It can create an issue on GitHub, each after you say yes");
  await page.keyboard.press("Escape");

  // The same on a phone, with a finger's worth of room.
  await narrow();
  await project("notes");
  await open();
  await button("Link an existing one").click();
  await dialog.getByRole("radio", { name: /^Compare file formats/ }).check();
  await link.click();
  await toast("Conversation linked");
  await choose("Start a new one");
  await says("The earlier conversation stays in Paseo.");
  await button("Create a bot").click();
  await button("Create bot").click();
  assert.equal(
    await teammate.locator("option:checked").innerText(),
    "Teammate · Talk about the project",
  );
  assert(await fits(dialog));
  await shot("replace-phone");
  await start.click();
  await toast("Conversation started");
  await tabs.getByText("Agents").click();
  await session("Talk about the project").waitFor();
  assert(await fits(map));
  await shot("agents-phone");
});

// What the page sends, and what it says when the answer is another one.
await prove(async (tools) => {
  const { page, base, map, dialog, button, tabs, shot } = tools;
  const { group, more, open, choose, views, says, start, link } =
    chatTools(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const teammate = bot("p1", "Guide", {
    job: "project-chat",
    picture: "duck",
    instructions: "Only answer questions.",
  });
  synthetic.bots.push(teammate);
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
  const talk = {
    ...free,
    id: "talk",
    title: "Current conversation",
    chat: projectId,
    url: "paseo://h/local/agent/talk",
  };
  const now = (state, agents = []) => {
    synthetic.chats = [
      { id: crypto.randomUUID(), projectId, orchestrator: "paseo", state },
    ];
    synthetic.agents = scoped.agents = [free, taken, ...agents];
  };
  const requests = [];
  // Each answers one request.
  const answers = [];
  await page.route("**/api/chats", async (route) => {
    requests.push(chatRequest.parse(route.request().postDataJSON()));
    const answer = answers.shift();
    return answer ? route.fulfill(answer) : route.abort();
  });
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId);
    await group.waitFor();
  };

  // Paseo opens the exact conversation, also from a paired device.
  now({ kind: "open" }, [talk]);
  await visit();
  const address = () =>
    group.getByRole("link", { name: "Project chat" }).getAttribute("href");
  assert.equal(await address(), talk.url);
  const device = await pairedDevice(page, base);
  await page.goto(device + "/#projects/" + projectId);
  assert.equal(await address(), talk.url);

  // Orca opens nothing there, so Ducky says which title to look for.
  const inOrca = { ...talk, orchestrator: "orca", url: undefined };
  now({ kind: "open" }, [{ ...inOrca, canOpen: true }]);
  synthetic.chats[0].orchestrator = "orca";
  await page.goto("about:blank");
  await page.goto(device + "/#projects/" + projectId);
  await open();
  await says("Orca can open this conversation only on your Mac.");
  await says("look for “Current conversation”");
  await button("Close").first().click();

  // A permission shows on the button, in words, and nowhere else.
  now({ kind: "open" }, [{ ...talk, status: "waiting" }]);
  await visit();
  await group
    .getByRole("link", { name: "Project chat Waits for you" })
    .waitFor();
  await tabs.getByText("Attention").click();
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
  await dialog.getByText(/Paseo · Codex · One/).waitFor();
  await start.dblclick();
  await says("Ducky gave no answer, so the conversation may have started.");
  await views("no-answer");
  assert.equal(requests.length, 1);
  const unknown = {
    assignment: { status: "uncertain", orchestrator: "paseo" },
  };
  answers.push({ json: unknown });
  now({ kind: "unconfirmed" });
  const first = synthetic.chats[0].id;
  assert(await dialog.getByLabel("First question (optional)").isDisabled());
  await button("Try again").click();
  await dialog.waitFor({ state: "hidden" });
  await page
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
  await group
    .getByRole("button", { name: "Project chat Not confirmed" })
    .waitFor();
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
  await says("This project has another conversation now.");
  const { id: linkId, ...linked } = requests[2];
  assert.deepEqual(linked, {
    type: "link",
    projectId,
    replaces: first,
    agentId: "free",
  });
  assert.notEqual(linkId, id);
  await button("Cancel").click();

  await choose("Unlink");
  answers.push({ json: { ok: true } });
  await button("Unlink").dblclick();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(requests.slice(3), [
    { type: "unlink", id: first, projectId },
  ]);
});
