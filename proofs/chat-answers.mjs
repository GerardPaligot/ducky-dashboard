import assert from "node:assert/strict";
import { chatPrompt, chatRules } from "../shared/chat.ts";
import { nameLimit } from "../shared/schema/bots.ts";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { missed, sends, tryAgain } from "./lib/clicks.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { useTheme } from "./lib/views.mjs";
import { chatTools } from "./lib/chat.mjs";

// What the page sends, and what it says when the answer is another one.
await prove(async (tools) => {
  const { page, base, map, dialog, button, mate, tabs, shot, narrow } = tools;
  const { fits } = tools;
  const { row, groups, talk, focusOn, views, says, start } = chatTools(tools);
  const { link } = chatTools(tools);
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
  await page.route("**/api/page/chat", async (route) => {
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
  await page.route("**/api/page/act", async (route) => {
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
  const read = page.waitForResponse((r) =>
    r.url().includes("/api/page/overview"),
  );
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
  await sends(page, "/api/page/chat", () => button("Unlink").dblclick());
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
  // The button waits for the text.
  await dialog.locator("button.primary:enabled").waitFor();
  assert.equal(await dialog.locator("pre").textContent(), rules);
  await button("Give teammate").dblclick();
  await note.getByText("Ducky gave no answer about Guide").waitFor();
  await tryAgain(note);
  answers.push({ json: { ok: true } });
  await sends(page, "/api/page/chat", () => button("Give teammate").click());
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
  await sends(page, "/api/page/chat", () => start.click());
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
