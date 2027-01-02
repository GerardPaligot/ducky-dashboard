import assert from "node:assert/strict";
import { chatMessage, chatPrompt } from "../shared/chat.ts";
import { askIdea } from "../shared/ideas.ts";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { answerProject } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";

const parts = ({ page, map, dialog, button }) => ({
  opens: map.getByRole("button", { name: "New task from an idea" }),
  field: dialog.getByLabel("Your idea"),
  send: button("Send idea"),
  start: button("Start conversation"),
  key: (name) => page.keyboard.press(name),
  says: (text) => dialog.getByText(text).first().waitFor(),
  toast: (text) => page.locator(".toast").getByText(text).waitFor(),
});

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, mate, narrow, wide, fits, shot } =
    demo;
  const { opens, field, send, start, key, says, toast } = parts(demo);
  const views = viewsOf(demo);
  const tasks = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id + "/tasks");
    await opens.waitFor();
  };

  // Browser has two assistants, each with a conversation. The keyboard does all of it.
  await tasks("browser");
  await shot("tab-dark");
  await opens.focus();
  await key("Enter");
  await field.and(page.locator(":focus")).waitFor();
  assert(await send.isDisabled());
  assert(await mate("Assistant").isChecked());
  await dialog.getByText("Prompt preview").click();
  await says("Write your idea to preview the prompt.");
  await field.focus();
  await page.keyboard.type("Remember the last search");
  await says("It goes to the open conversation in Orca.");
  await views("open");
  // The words stay when the form closes, also after a reload.
  await key("Escape");
  await dialog.waitFor({ state: "hidden" });
  await opens.and(page.locator(":focus")).waitFor();
  await page.reload();
  await opens.click();
  assert.equal(await field.inputValue(), "Remember the last search");
  await send.focus();
  await key("Enter");
  await toast("Sent. Open the conversation to answer");
  await dialog.waitFor({ state: "hidden" });
  // It works now, so the next idea waits, and the other teammate can get it.
  await opens.click();
  assert.equal(await field.inputValue(), "");
  await field.fill("Another idea");
  await says("This teammate works now. Wait until it finishes in Orca");
  assert(await send.isDisabled());
  await views("busy");
  // The keyboard stays on the choice, although each teammate has a form of its own.
  await mate("Assistant").focus();
  await key("ArrowRight");
  await mate("Release planner").and(page.locator(":focus")).waitFor();
  await key("ArrowLeft");
  await mate("Assistant").and(page.locator(":focus")).waitFor();
  await key("ArrowRight");
  await mate("Release planner").and(page.locator(":checked")).waitFor();
  assert.equal(await field.inputValue(), "Another idea");
  await send.and(page.locator(":enabled")).waitFor();
  await key("Escape");

  // Notes has no assistant. The form offers one, and keeps the words.
  await narrow();
  await tasks("notes");
  assert(await fits(map));
  await shot("tab-phone");
  await opens.click();
  await field.fill("Sort the notes by date");
  await says("This needs an Assistant, and this project has none.");
  assert(await start.isDisabled());
  await wide();
  await views("no-assistant");
  await narrow();
  await button("Create a bot").click();
  await button("Create bot").click();
  // The form of the bot leaves once the bot is saved.
  await start.waitFor();
  assert.equal(await field.inputValue(), "Sort the notes by date");
  await wide();
  await views("start");
  await start.dblclick();
  await toast("Conversation started");
  await opens.click();
  assert.equal(await field.inputValue(), "");
  await says("This teammate works now.");
});

await prove(async (tools) => {
  const { page, base, map, dialog, button } = tools;
  const { opens, field, send, start, key, says, toast } = parts(tools);
  const views = viewsOf(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const guide = bot("p1", "Guide", {
    kind: "assistant",
    instructions: "Only answer questions.",
  });
  synthetic.bots.push(guide);
  const agent = {
    ...synthetic.agents[0],
    ...{ id: "talk", title: "Guide", status: "idle", chat: projectId },
    taskLinks: undefined,
    workspace: { id: "p1", name: "Main checkout" },
  };
  // The conversation of the project, in this state.
  const now = (state, agents = []) => {
    synthetic.chats = [
      {
        ...{ id: crypto.randomUUID(), projectId, orchestrator: "paseo" },
        ...{ botId: guide.id, agentId: "talk", state },
      },
    ];
    synthetic.agents = scoped.agents = agents;
    return synthetic.chats[0].id;
  };
  const requests = [];
  const answers = [];
  await page.route("**/api/page/chat", async (route) => {
    requests.push(chatRequest.parse(route.request().postDataJSON()));
    const answer = await answers.shift();
    return answer ? route.fulfill(answer) : route.abort();
  });
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId + "/tasks");
    await opens.click();
    await field.waitFor();
  };
  const close = async () => {
    await key("Escape");
    await dialog.waitFor({ state: "hidden" });
  };

  // A lost answer. The same request goes again, and the words stay until it arrived.
  const chat = now({ kind: "open" }, [agent]);
  await visit();
  await field.fill("  Show the price  ");
  await send.dblclick();
  // The form closes at the click, and the note below the conversations says what failed.
  await dialog.waitFor({ state: "hidden" });
  const note = noteIn(map);
  await note.getByText("Ducky gave no answer about Guide").waitFor();
  await tryAgain(page);
  await says("Try again here. This does not send it twice.");
  assert.equal(await field.inputValue(), "  Show the price  ");
  assert(await field.isDisabled());
  assert.equal(requests.length, 1);
  await views("no-answer");
  const sent = (status) => ({
    json: { assignment: { status, orchestrator: "paseo" } },
  });
  // Ducky knows the ID of a message that it could not confirm, so the next one gets another.
  synthetic.assignments = [
    {
      ...{ requestId: requests[0].id, projectId, botId: guide.id },
      ...{ profile: "project-chat", orchestrator: "paseo", provider: "codex" },
      ...{ status: "uncertain", createdAt: new Date().toISOString() },
    },
  ];
  answers.push(sent("uncertain"));
  await button("Try again").click();
  await note
    .getByText("Not confirmed. Look in Paseo before you send it again.")
    .waitFor();
  assert.deepEqual(requests[0], requests[1]);
  const instructions = askIdea("Show the price");
  const { id, ...asked } = requests[0];
  assert.deepEqual(asked, {
    ...{ type: "ask", projectId, chat, instructions },
    prompt: chatMessage(project, { bot: guide, instructions }, false),
  });

  // Once the owner looked, another message can go. A refusal says why, and keeps the words.
  await note.getByRole("button", { name: /^Close/ }).click();
  await opens.click();
  assert.equal(await field.inputValue(), "  Show the price  ");
  answers.push({ status: 409, json: { error: "These words are there." } });
  await send.click();
  await note.getByText("These words are there.").waitFor();
  await tryAgain(page);
  assert.equal(await field.inputValue(), "  Show the price  ");
  assert.notEqual(requests[2].id, id);
  assert(await field.isEnabled());
  answers.push(sent("started"));
  await send.click();
  await toast("Sent. Open the conversation to answer");
  await opens.click();
  assert.equal(await field.inputValue(), "");
  await close();

  // Nothing can go to these, and the page says why.
  for (const [state, agents, words] of [
    [{ kind: "open" }, [{ ...agent, status: "waiting" }], "waits for you in"],
    [{ kind: "starting" }, [], "does not list it yet"],
    [{ kind: "unconfirmed" }, [], "does not know if this conversation"],
    [{ kind: "unchecked", reason: "Paseo is silent." }, [], "Paseo is silent."],
  ]) {
    now(state, agents);
    await visit();
    await field.fill("Kept");
    await says(words);
    assert(await send.isDisabled());
  }

  // One that is gone leaves its place to a new one.
  const gone = now({ kind: "gone" });
  await visit();
  assert.equal(await field.inputValue(), "Kept");
  await says("The earlier conversation is not in Paseo any more.");
  answers.push(sent("started"));
  await start.click();
  await toast("Conversation started");
  const last = requests.at(-1);
  assert.deepEqual([last.type, last.replaces], ["start", gone]);
  assert.equal(last.instructions, askIdea("Kept"));
  assert.equal(last.prompt, chatPrompt(project, last, false));
  assert.equal(await map.getByRole("dialog").count(), 0);

  // With a second one, the form chooses the conversation that is still there. The choice
  // comes before the idea in both forms.
  const other = bot("p1", "Mentor", {
    kind: "assistant",
    instructions: "Only answer questions.",
  });
  synthetic.bots.push(other);
  now({ kind: "gone" }, [agent]);
  synthetic.chats.push({
    ...{ ...synthetic.chats[0], id: crypto.randomUUID(), botId: other.id },
    state: { kind: "open" },
  });
  const mate = (name) => dialog.getByRole("radio", { name });
  const choiceFirst = async () =>
    assert(
      (await mate("Guide").boundingBox()).y < (await field.boundingBox()).y,
    );
  await visit();
  assert(await mate("Mentor").isChecked());
  await send.waitFor();
  await choiceFirst();
  await mate("Mentor").focus();
  await key("ArrowLeft");
  await mate("Guide").and(page.locator(":focus")).waitFor();
  await start.waitFor();
  await choiceFirst();
});
